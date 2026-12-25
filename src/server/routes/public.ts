/**
 * Rotas públicas — a agenda que o cliente vê, sem conta e sem login.
 *
 * GET  /api/public/servicos        serviços ativos do tenant
 * GET  /api/public/profissionais   profissionais ativos do tenant
 * GET  /api/public/disponibilidade?data=&profissional_id=&servico_ids=
 *      Horários do dia segundo as configurações da loja (expediente,
 *      dia fechado, intervalo, antecedência mínima) e as folgas do
 *      profissional. profissional_id=0 (ou ausente) = "Qualquer
 *      profissional": o horário vale se ALGUM profissional livre existir.
 * POST /api/public/agendamentos    cria cliente (nome + telefone) +
 *      agendamento com 1 ou mais serviços; profissional_id null/0 aloca
 *      quem estiver livre no horário.
 * POST /api/public/meus-agendamentos  { telefone, codigo } -> o agendamento
 *      do cliente (buscar pelo WhatsApp + código APT-N-XXXXXX)
 * POST /api/public/agendamentos/{codigo}/cancelar   { telefone }
 * POST /api/public/agendamentos/{codigo}/remarcar   { telefone, data,
 *      horario, profissional_id? }
 *
 * Segurança das rotas abertas:
 *  - Barbearia que não existe (sem linha em `tenants`, fora o piloto
 *    `default`) responde 404 antes de ler plano, chamar o thelinkpays ou
 *    criar qualquer linha.
 *  - Agendar: no máximo 30 por hora por IP e barbearia (LIMITE_PUBLICO),
 *    contados só depois de o pedido passar na validação (erro de formulário
 *    ou horário ocupado não gastam). Buscar, cancelar e remarcar pedem
 *    código E telefone, com 20 tentativas por IP e barbearia em 15 min
 *    (LIMITE_CONSULTA).
 *  - O código tem sufixo aleatório de 30 bits (`APT-123-K7Q2MX`): saber o
 *    próprio código não leva ao do vizinho. Código antigo sem sufixo
 *    (`APT-123`) não vale nas rotas abertas: o cliente fala com a barbearia,
 *    e o dono continua vendo e mexendo nele no painel.
 *  - Dois pedidos ao mesmo tempo para o mesmo horário: a gravação é
 *    condicional (INSERT/UPDATE ... WHERE NOT EXISTS), numa instrução só,
 *    então só um leva o horário; o outro recebe 409.
 *  - Horário ocupado (409) nunca diz de quem é: o rótulo é fixo.
 *  - Agendar com o telefone de um assinante do clube NÃO usa a cortesia:
 *    quem confere a pessoa e aplica a cortesia é o dono, no painel.
 *
 * Preço nunca é inventado: vem do cadastro do serviço feito pelo dono.
 * Pix e WhatsApp vêm das configurações da própria barbearia. As variáveis
 * FACIN_PIX_* e FACIN_WHATSAPP do Worker só valem para o tenant piloto.
 */
import { createRoute, z } from "@clawnify/app";
import { query, get, run } from "../db.js";
import { findConflicts, toMinutes, type Busy } from "../scheduling.js";
import { tenantId, DEFAULT_TENANT } from "../lib/tenancy.js";
import { nextAppointmentIdentifier, codigoPublicoValido } from "../lib/identifiers.js";
import { buildPixPayload } from "../core/pix.js";
import { buildWhatsAppLink, confirmMessage } from "../lib/whatsapp.js";
import { digitsOnly, isValidPhoneBR, formatPhoneBR } from "../../shared/format.ts";
import { todayBusiness, partsInBusinessTz } from "../../shared/business-time.ts";
import {
  getSettings, horarioDoDia, isFolga, folgasDoProfissional, pixDaLoja, type Settings,
} from "../lib/settings.js";
import { calcularSinal } from "../lib/retencao.js";
import { estadoDoPlano, MENSAGENS_PLANO } from "../lib/plano.js";
import {
  LIMITE_PUBLICO, LIMITE_CONSULTA, ipDoPedido, tentar, mensagemBloqueio,
} from "../core/limite.js";
import {
  gerarFilaParaAgendamento, carregarAgendamentoFila,
  limparFilaPendente, cancelarFilaPendente,
} from "../lib/lembretes.js";

// Normaliza um telefone guardado no banco para só dígitos, dentro do SQL
// (o seed guarda "(11) 99999-0001"; o agendamento público guarda dígitos).
const PHONE_NORM = "REPLACE(REPLACE(REPLACE(REPLACE(phone, ' ', ''), '(', ''), ')', ''), '-', '')";

const ErrorSchema = z.object({ error: z.string() }).openapi("PublicError");

const ServicoResumoSchema = z.object({
  id: z.number().int(), name: z.string(), duration: z.number().int(), price: z.number(),
});

// Nome e WhatsApp do Worker (FACIN_SHOP_NAME/FACIN_WHATSAPP) só valem para o
// tenant piloto: uma barbearia cadastrada nunca mostra o contato de outra.
function shopName(c: any, settings: Settings): string {
  const piloto = tenantId(c) === DEFAULT_TENANT;
  return settings.nome || (piloto ? (c.env?.FACIN_SHOP_NAME as string) : "") || "Barbearia";
}

function shopWhatsApp(c: any, settings: Settings): string {
  const piloto = tenantId(c) === DEFAULT_TENANT;
  return settings.whatsapp || (piloto ? digitsOnly((c.env?.FACIN_WHATSAPP as string) || "") : "");
}

function addMinutes(time: string, minutes: number): string {
  const [h, m] = time.split(":").map(Number);
  const total = h * 60 + m + minutes;
  return `${String(Math.floor(total / 60) % 24).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

// Rótulos fixos da ocupação nas rotas abertas: nunca o nome do cliente que
// está no horário nem o motivo do bloqueio que o dono escreveu.
const ROTULO_AGENDAMENTO = "outro agendamento";
const ROTULO_BLOQUEIO = "horário bloqueado";

/** Ocupação de um profissional no dia, só com horários (rota aberta). */
async function busyForTenant(staffId: number, date: string, tenant: string, ignorarId?: number): Promise<Busy[]> {
  const appts = await query<{ start_time: string; end_time: string }>(
    `SELECT a.start_time, a.end_time FROM appointments a
     WHERE a.tenant_id = ? AND a.staff_id = ? AND a.scheduled_date = ? AND a.status != 'cancelled' AND a.id != ?`,
    [tenant, staffId, date, ignorarId ?? 0],
  );
  const blocks = await query<{ start_time: string; end_time: string }>(
    "SELECT start_time, end_time FROM blocked_slots WHERE tenant_id = ? AND staff_id = ? AND blocked_date = ?",
    [tenant, staffId, date],
  );
  return [
    ...appts.map((a): Busy => ({ kind: "appointment", start_time: a.start_time, end_time: a.end_time, label: ROTULO_AGENDAMENTO })),
    ...blocks.map((b): Busy => ({ kind: "blocked", start_time: b.start_time, end_time: b.end_time, label: ROTULO_BLOQUEIO })),
  ];
}

/** Serviços ativos pelos ids, na ordem pedida. Retorna null se algum não existir. */
async function loadServices(tenant: string, ids: number[]): Promise<{ id: number; name: string; duration: number; price: number }[] | null> {
  if (ids.length === 0) return null;
  const rows = await query<{ id: number; name: string; duration: number; price: number }>(
    `SELECT id, name, duration, price FROM services WHERE tenant_id = ? AND active = 1 AND id IN (${ids.map(() => "?").join(",")})`,
    [tenant, ...ids],
  );
  if (rows.length !== ids.length) return null;
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.map((id) => byId.get(id)!);
}

/** "2027-01-15" está no passado? (fuso America/Sao_Paulo) */
function isPastDate(dateISO: string): boolean {
  return dateISO < todayBusiness();
}

/** O horário respeita a antecedência mínima? Só vale para o dia de hoje. */
function respectsMinAdvance(settings: Settings, dateISO: string, time: string): boolean {
  if (dateISO !== todayBusiness()) return true;
  const p = partsInBusinessTz();
  const nowMinutes = p.hour * 60 + p.minute;
  const start = toMinutes(time);
  if (start === null) return false;
  return start >= nowMinutes + settings.antecedencia_minima_min;
}

/** Profissionais ativos do tenant, na ordem do cadastro. */
async function activeStaff(tenant: string): Promise<{ id: number; name: string }[]> {
  return query<{ id: number; name: string }>(
    "SELECT id, name FROM staff WHERE tenant_id = ? AND active = 1 ORDER BY id ASC",
    [tenant],
  );
}

/**
 * O primeiro profissional livre num horário — ou null quando ninguém está.
 * Aceita mapas pré-carregados (disponibilidade do dia) para não refazer
 * consulta por horário.
 */
function firstFreeStaffFromCache(
  staff: { id: number; name: string }[],
  folgas: Set<number>,
  busyByStaff: Map<number, Busy[]>,
  start: string,
  end: string,
  preferId?: number | null,
): { id: number; name: string } | null {
  const ordered = preferId
    ? [...staff.filter((s) => s.id === preferId), ...staff.filter((s) => s.id !== preferId)]
    : staff;
  for (const s of ordered) {
    if (folgas.has(s.id)) continue;
    const busy = busyByStaff.get(s.id) || [];
    if (findConflicts(start, end, busy).length === 0) return s;
  }
  return null;
}

/**
 * O primeiro profissional livre num horário — ou null quando ninguém está.
 * Respeita folga fixa, bloqueios e agendamentos. `preferId` tenta primeiro
 * o profissional pedido (remarcação mantém o mesmo barbeiro quando dá).
 */
async function firstFreeStaff(
  tenant: string, date: string, start: string, end: string, preferId?: number | null,
): Promise<{ id: number; name: string } | null> {
  const staff = await activeStaff(tenant);
  const folgas = new Set<number>();
  const busyByStaff = new Map<number, Busy[]>();
  for (const s of staff) {
    if (await isFolga(tenant, s.id, date)) folgas.add(s.id);
    else busyByStaff.set(s.id, await busyForTenant(s.id, date, tenant));
  }
  return firstFreeStaffFromCache(staff, folgas, busyByStaff, start, end, preferId);
}

/** Carrega ocupação de todos os profissionais do dia em 2 queries. */
async function busyByStaffForDay(tenant: string, date: string, staffIds: number[]): Promise<Map<number, Busy[]>> {
  const map = new Map<number, Busy[]>();
  for (const id of staffIds) map.set(id, []);
  if (staffIds.length === 0) return map;
  const placeholders = staffIds.map(() => "?").join(",");
  const appts = await query<{ staff_id: number; start_time: string; end_time: string }>(
    `SELECT a.staff_id, a.start_time, a.end_time FROM appointments a
     WHERE a.tenant_id = ? AND a.scheduled_date = ? AND a.status != 'cancelled'
       AND a.staff_id IN (${placeholders})`,
    [tenant, date, ...staffIds],
  );
  for (const a of appts) {
    const list = map.get(a.staff_id) || [];
    list.push({ kind: "appointment", start_time: a.start_time, end_time: a.end_time, label: ROTULO_AGENDAMENTO });
    map.set(a.staff_id, list);
  }
  const blocks = await query<{ staff_id: number; start_time: string; end_time: string }>(
    `SELECT staff_id, start_time, end_time FROM blocked_slots
     WHERE tenant_id = ? AND blocked_date = ? AND staff_id IN (${placeholders})`,
    [tenant, date, ...staffIds],
  );
  for (const b of blocks) {
    const list = map.get(b.staff_id) || [];
    list.push({ kind: "blocked", start_time: b.start_time, end_time: b.end_time, label: ROTULO_BLOQUEIO });
    map.set(b.staff_id, list);
  }
  return map;
}

/** A barbearia existe? O piloto `default` sempre existe (o seed cria). */
export async function barbeariaExiste(tenant: string): Promise<boolean> {
  if (tenant === DEFAULT_TENANT) return true;
  const row = await get<{ tenant_id: string }>("SELECT tenant_id FROM tenants WHERE tenant_id = ?", [tenant]);
  return Boolean(row);
}

/** Limite das buscas por código + telefone (buscar, cancelar, remarcar), por barbearia e IP. 429 pronto ou null. */
async function limiteConsulta(c: any): Promise<Response | null> {
  const espera = await tentar([[`consulta:${tenantId(c)}:${ipDoPedido(c)}`, LIMITE_CONSULTA]]);
  return espera > 0 ? c.json({ error: mensagemBloqueio(espera) }, 429) : null;
}

const MSG_CODIGO_ANTIGO = "Esse código é do formato antigo e não vale mais aqui. Fale com a barbearia pelo WhatsApp para ver, cancelar ou remarcar.";

/** Código antigo (sem sufixo aleatório): 400 pronto, igual exista ou não (não revela nada). */
function recusaCodigoAntigo(c: any, codigo: string): Response | null {
  return codigoPublicoValido(codigo.trim().toUpperCase())
    ? null
    : c.json({ error: MSG_CODIGO_ANTIGO, codigo: "codigo_antigo" }, 400);
}

/**
 * Horário livre no banco, dentro da própria instrução de gravação: nenhum
 * agendamento ativo nem bloqueio do profissional se sobrepõe. Usado como
 * `WHERE NOT EXISTS` no INSERT e no UPDATE, para que dois pedidos ao mesmo
 * tempo não levem o mesmo horário (a conferência antes da gravação não basta).
 * Parâmetros: tenant, staff, data, fim, início, id ignorado, tenant, staff, data, fim, início.
 */
const HORARIO_LIVRE_SQL = `NOT EXISTS (
    SELECT 1 FROM appointments o
    WHERE o.tenant_id = ? AND o.staff_id = ? AND o.scheduled_date = ? AND o.status != 'cancelled'
      AND o.start_time < ? AND o.end_time > ? AND o.id != ?
  ) AND NOT EXISTS (
    SELECT 1 FROM blocked_slots b
    WHERE b.tenant_id = ? AND b.staff_id = ? AND b.blocked_date = ?
      AND b.start_time < ? AND b.end_time > ?
  )`;

function horarioLivreParams(tenant: string, staffId: number, data: string, inicio: string, fim: string, ignorarId = 0): unknown[] {
  return [tenant, staffId, data, fim, inicio, ignorarId, tenant, staffId, data, fim, inicio];
}

export function registerPublicRoutes(app: any): void {
  // Barbearia inventada no ?tenant=: 404 antes de qualquer leitura de plano
  // (que chamaria o thelinkpays com uma conta escolhida por quem visita) ou
  // escrita. Vale para todas as /api/public/*, inclusive as registradas em
  // outros arquivos (loja), menos o auth-config, que não depende de tenant.
  app.use("/api/public/*", async (c: any, next: () => Promise<void>) => {
    if (c.req.path === "/api/public/auth-config") { await next(); return; }
    if (!(await barbeariaExiste(tenantId(c)))) return c.json({ error: "Barbearia não encontrada." }, 404);
    await next();
  });

  const listServices = createRoute({
    method: "get",
    path: "/api/public/servicos",
    responses: { 200: { description: "Serviços ativos", content: { "application/json": { schema: z.object({ services: z.array(z.object({ id: z.number().int(), name: z.string(), description: z.string(), duration: z.number().int(), price: z.number(), color: z.string(), category: z.string() })) }) } } } },
  });
  app.openapi(listServices, async (c: any) => {
    const services = await query<Record<string, unknown>>(
      "SELECT id, name, description, duration, price, color, category FROM services WHERE tenant_id = ? AND active = 1 ORDER BY category ASC, name ASC",
      [tenantId(c)],
    );
    return c.json({ services }, 200);
  });

  const listStaff = createRoute({
    method: "get",
    path: "/api/public/profissionais",
    responses: { 200: { description: "Profissionais ativos", content: { "application/json": { schema: z.object({ staff: z.array(z.object({ id: z.number().int(), name: z.string(), title: z.string(), color: z.string() })) }) } } } },
  });
  app.openapi(listStaff, async (c: any) => {
    const staff = await query<Record<string, unknown>>(
      "SELECT id, name, title, color FROM staff WHERE tenant_id = ? AND active = 1 ORDER BY name ASC",
      [tenantId(c)],
    );
    return c.json({ staff }, 200);
  });

  const availability = createRoute({
    method: "get",
    path: "/api/public/disponibilidade",
    request: { query: z.object({
      data: z.string(),
      profissional_id: z.string().optional(),
      servico_id: z.string().optional(),
      servico_ids: z.string().optional(),
    }) },
    responses: {
      200: { description: "Horários do dia", content: { "application/json": { schema: z.object({
        slots: z.array(z.object({ horario: z.string(), disponivel: z.boolean() })),
        fechado: z.boolean().optional(),
        motivo: z.string().optional(),
      }) } } },
      404: { description: "Serviço ou profissional não encontrado", content: { "application/json": { schema: ErrorSchema } } },
    },
  });
  app.openapi(availability, async (c: any) => {
    const q = c.req.valid("query");
    const tenant = tenantId(c);
    const settings = await getSettings(tenant);
    const ids = q.servico_ids
      ? q.servico_ids.split(",").map((s) => Number(s)).filter((n) => Number.isFinite(n) && n > 0)
      : q.servico_id ? [Number(q.servico_id)] : [];
    const services = await loadServices(tenant, ids);
    if (!services) return c.json({ error: "Serviço não encontrado." }, 404);
    const totalDuration = services.reduce((sum, s) => sum + s.duration, 0);

    const horario = horarioDoDia(settings, q.data);
    if (!horario) {
      return c.json({ slots: [], fechado: true, motivo: "Fechado neste dia." }, 200);
    }

    // profissional_id: 0 ou ausente = "Qualquer profissional".
    const staffId = q.profissional_id ? Number(q.profissional_id) : 0;
    let staff: { id: number; name: string } | null = null;
    if (staffId > 0) {
      const row = await get<{ id: number; name: string }>(
        "SELECT id, name FROM staff WHERE tenant_id = ? AND id = ? AND active = 1",
        [tenant, staffId],
      );
      if (!row) return c.json({ error: "Profissional não encontrado." }, 404);
      staff = row;
      if (await isFolga(tenant, staff.id, q.data)) {
        return c.json({ slots: [], fechado: true, motivo: `${staff.name} está de folga neste dia.` }, 200);
      }
    }

    const openStart = toMinutes(horario.inicio)!;
    const openEnd = toMinutes(horario.fim)!;
    const step = Math.max(5, settings.intervalo_min);
    const slots: { horario: string; disponivel: boolean }[] = [];

    // Ocupação do dia carregada uma vez — sem query por horário (era 10–15s).
    if (staff) {
      const busy = await busyForTenant(staff.id, q.data, tenant);
      for (let minutes = openStart; minutes + totalDuration <= openEnd; minutes += step) {
        const start = `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
        const end = addMinutes(start, totalDuration);
        const free = respectsMinAdvance(settings, q.data, start)
          && findConflicts(start, end, busy).length === 0;
        slots.push({ horario: start, disponivel: free });
      }
    } else {
      const staffList = await activeStaff(tenant);
      const folgaRows = await Promise.all(staffList.map(async (s) => ({
        id: s.id,
        folga: (await folgasDoProfissional(tenant, s.id)),
      })));
      const weekday = new Date(`${q.data}T12:00:00`).getDay();
      const folgas = new Set(folgaRows.filter((r) => r.folga.includes(weekday)).map((r) => r.id));
      const available = staffList.filter((s) => !folgas.has(s.id));
      const busyByStaff = await busyByStaffForDay(tenant, q.data, available.map((s) => s.id));
      for (let minutes = openStart; minutes + totalDuration <= openEnd; minutes += step) {
        const start = `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
        const end = addMinutes(start, totalDuration);
        const free = respectsMinAdvance(settings, q.data, start)
          && firstFreeStaffFromCache(available, folgas, busyByStaff, start, end) !== null;
        slots.push({ horario: start, disponivel: free });
      }
    }
    return c.json({ slots }, 200);
  });

  const book = createRoute({
    method: "post",
    path: "/api/public/agendamentos",
    request: {
      body: { content: { "application/json": { schema: z.object({
        servico_id: z.number().int().optional(),
        servico_ids: z.array(z.number().int()).optional(),
        profissional_id: z.number().int().nullable().optional(),
        data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        horario: z.string().regex(/^\d{2}:\d{2}$/),
        nome: z.string().min(2).max(80),
        telefone: z.string().min(10).max(20),
      }) } } },
    },
    responses: {
      201: { description: "Agendamento criado", content: { "application/json": { schema: z.object({
        appointment: z.object({ identifier: z.string(), scheduled_date: z.string(), start_time: z.string(), end_time: z.string(), total_price: z.number() }),
        servicos: z.array(ServicoResumoSchema),
        profissional_nome: z.string(),
        total_price: z.number(), pix_copia_cola: z.string().nullable(), whatsapp_link: z.string().nullable(),
        sinal_valor: z.number(), sinal_status: z.string(), sinal_indisponivel: z.boolean(),
        clube_cortesia: z.boolean(),
      }) } } },
      400: { description: "Dados inválidos", content: { "application/json": { schema: ErrorSchema } } },
      402: { description: "Agenda online pausada pelo limite do plano grátis", content: { "application/json": { schema: z.object({ error: z.string(), codigo: z.string() }) } } },
      404: { description: "Serviço ou profissional não encontrado", content: { "application/json": { schema: ErrorSchema } } },
      409: { description: "Horário ocupado", content: { "application/json": { schema: z.object({ error: z.string(), conflicts: z.array(z.object({ kind: z.enum(["appointment", "blocked"]), start_time: z.string(), end_time: z.string(), label: z.string() })) }) } } },
    },
  });
  app.openapi(book, async (c: any) => {
    const body = c.req.valid("json");
    const tenant = tenantId(c);
    const settings = await getSettings(tenant);
    if (!isValidPhoneBR(body.telefone)) {
      return c.json({ error: "Telefone inválido — use DDD + número, ex.: (11) 99999-9999." }, 400);
    }
    const phoneDigits = digitsOnly(body.telefone);
    const phone = formatPhoneBR(phoneDigits);
    const ids = body.servico_ids && body.servico_ids.length > 0
      ? body.servico_ids
      : body.servico_id ? [body.servico_id] : [];
    const services = await loadServices(tenant, ids);
    if (!services) return c.json({ error: "Serviço não encontrado." }, 404);
    const totalDuration = services.reduce((sum, s) => sum + s.duration, 0);
    const totalPrice = services.reduce((sum, s) => sum + s.price, 0);

    if (isPastDate(body.data)) {
      return c.json({ error: "Não dá para agendar num dia que já passou." }, 400);
    }
    const horario = horarioDoDia(settings, body.data);
    if (!horario) {
      return c.json({ error: "A barbearia não abre neste dia." }, 400);
    }
    const start = toMinutes(body.horario);
    const end = toMinutes(horario.fim);
    if (start === null || totalDuration <= 0 || start < toMinutes(horario.inicio)! || start + totalDuration > end! || start + totalDuration >= 24 * 60) {
      return c.json({ error: "Horário inválido para estes serviços." }, 400);
    }
    if (!respectsMinAdvance(settings, body.data, body.horario)) {
      return c.json({ error: `Agende com pelo menos ${settings.antecedencia_minima_min} minutos de antecedência.` }, 400);
    }
    const endTime = addMinutes(body.horario, totalDuration);

    // profissional_id null ou 0 = "Qualquer profissional": aloca quem estiver livre.
    const wantedId = body.profissional_id ?? null;
    let staff: { id: number; name: string } | null = null;
    if (wantedId !== null && wantedId > 0) {
      const row = await get<{ id: number; name: string }>(
        "SELECT id, name FROM staff WHERE tenant_id = ? AND id = ? AND active = 1", [tenant, wantedId],
      );
      if (!row) return c.json({ error: "Profissional não encontrado." }, 404);
      staff = row;
      if (await isFolga(tenant, staff.id, body.data)) {
        return c.json({ error: `${staff.name} está de folga neste dia.` }, 400);
      }
      const conflicts = findConflicts(body.horario, endTime, await busyForTenant(staff.id, body.data, tenant));
      if (conflicts.length > 0) {
        return c.json({ error: `${staff.name} já está ocupado nesse horário. Escolha outro horário.`, conflicts }, 409);
      }
    } else {
      staff = await firstFreeStaff(tenant, body.data, body.horario, endTime);
      if (!staff) {
        return c.json({ error: "Nenhum profissional livre nesse horário. Escolha outro horário.", conflicts: [] }, 409);
      }
    }
    const staffId = staff.id;
    const staffName = staff.name;

    // Limite por IP e barbearia, contado só agora: o pedido já passou na
    // validação (formulário, dia, horário livre). Sem teto por barbearia
    // (deixaria qualquer um travar a agenda de outro).
    const espera = await tentar([[`pub:${tenant}:${ipDoPedido(c)}`, LIMITE_PUBLICO]]);
    if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
    const plano = await estadoDoPlano(tenant);
    if (!plano.pode_criar_agendamento) {
      return c.json({ error: MENSAGENS_PLANO.publicoPausado, codigo: "agenda_pausada" }, 402);
    }

    // O telefone no banco pode estar formatado "(11) 99999-0001" (seed) ou
    // só dígitos — a busca normaliza os dois lados para não duplicar o cliente.
    let client = await get<{ id: number }>(
      `SELECT id FROM clients WHERE tenant_id = ? AND ${PHONE_NORM} = ?`, [tenant, phoneDigits],
    );
    if (!client) {
      const result = await run(
        "INSERT INTO clients (tenant_id, name, email, phone, notes) VALUES (?, ?, ?, ?, ?)",
        [tenant, body.nome.trim(), "", phone, ""],
      );
      client = { id: Number(result.lastInsertRowid) };
    }

    // Clube de assinaturas: a agenda aberta não sabe se quem digitou o
    // telefone é mesmo o assinante, então nunca usa a cortesia aqui. O dono
    // aplica no painel (POST /api/appointments/{id}/cortesia-clube).
    const clubeCortesia = false;

    // Sinal via Pix: valor fixo ou % do total. Sem chave Pix configurada o
    // sinal NÃO pode ser exigido — o agendamento segue normal e a resposta
    // avisa (sinal_indisponivel), sem quebrar nada.
    const sinalValor = calcularSinal(settings.sinal_tipo, settings.sinal_valor, totalPrice);
    const pixLoja = pixDaLoja(settings, tenant, c.env, shopName(c, settings));
    const pixConfigurado = !!pixLoja;
    const sinalStatus = sinalValor > 0 ? (pixConfigurado ? "aguardando" : "isento") : "";

    const identifier = await nextAppointmentIdentifier(tenant);
    const sinalPix = sinalValor > 0 && pixLoja
      ? buildPixPayload({
          chave: pixLoja.chave,
          nome: pixLoja.nome,
          cidade: pixLoja.cidade,
          valor: sinalValor,
          txid: `${identifier}SINAL`,
        })
      : null;
    // Grava só se o horário continua livre (mesma instrução): dois pedidos
    // simultâneos para o mesmo profissional e horário não passam os dois.
    const created = await run(
      `INSERT INTO appointments (tenant_id, identifier, client_id, staff_id, scheduled_date, start_time, end_time, total_price, notes, is_recurring, recurrence_interval, sinal_valor, sinal_status, sinal_pix, clube_cortesia)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${HORARIO_LIVRE_SQL}`,
      [tenant, identifier, client.id, staffId, body.data, body.horario, endTime, totalPrice, "", 0, "",
       sinalValor, sinalStatus, sinalPix ?? "", clubeCortesia ? 1 : 0,
       ...horarioLivreParams(tenant, staffId, body.data, body.horario, endTime)],
    );
    if (!created.changes) {
      return c.json({ error: `${staffName} acabou de ser reservado nesse horário. Escolha outro horário.`, conflicts: [] }, 409);
    }
    for (const svc of services) {
      await run(
        "INSERT INTO appointment_services (tenant_id, appointment_id, service_id, price, duration) VALUES (?, ?, ?, ?, ?)",
        [tenant, Number(created.lastInsertRowid), svc.id, svc.price, svc.duration],
      );
    }

    // Fila de WhatsApp MANUAL: confirmação + lembretes entram na fila do
    // dono (nada é enviado sozinho). Se a fila falhar, o agendamento já
    // existe — o dono regenera a fila no painel (POST /api/lembretes/gerar).
    try {
      const aptFila = await carregarAgendamentoFila(tenant, Number(created.lastInsertRowid));
      if (aptFila) await gerarFilaParaAgendamento(tenant, shopName(c, settings), aptFila, settings.lembrete_janelas);
    } catch { /* fila é regenerável; o agendamento não pode falhar por ela */ }

    const pix = sinalPix ?? (pixLoja && totalPrice > 0
      ? buildPixPayload({
          chave: pixLoja.chave,
          nome: pixLoja.nome,
          cidade: pixLoja.cidade,
          valor: totalPrice,
          txid: identifier,
        })
      : null);
    const shopPhone = shopWhatsApp(c, settings);
    const whatsapp = shopPhone
      ? buildWhatsAppLink(shopPhone, confirmMessage({
          clientName: body.nome.trim(),
          serviceName: services.map((s) => s.name).join(" + "),
          staffName,
          date: body.data, startTime: body.horario,
        }))
      : null;

    return c.json({
      appointment: { identifier, scheduled_date: body.data, start_time: body.horario, end_time: endTime, total_price: totalPrice },
      servicos: services,
      profissional_nome: staffName,
      total_price: totalPrice,
      pix_copia_cola: pix,
      whatsapp_link: whatsapp,
      sinal_valor: sinalValor,
      sinal_status: sinalStatus,
      sinal_indisponivel: sinalValor > 0 && !pixConfigurado,
      clube_cortesia: clubeCortesia,
    }, 201);
  });

  // ── Meus horários: o cliente busca, cancela e remarca sozinho ──

  const lookupSchema = z.object({
    appointment: z.object({
      identifier: z.string(), scheduled_date: z.string(), start_time: z.string(),
      end_time: z.string(), total_price: z.number(), status: z.string(),
      staff_id: z.number().int().nullable(),
      staff_name: z.string().nullable(), servicos: z.array(ServicoResumoSchema),
    }),
  });

  async function findOwnAppointment(tenant: string, codigo: string, telefone: string) {
    const phone = digitsOnly(telefone);
    const apt = await get<Record<string, unknown>>(
      `SELECT a.*, COALESCE(s.name, '') as staff_name
       FROM appointments a
       LEFT JOIN clients cl ON cl.id = a.client_id AND cl.tenant_id = a.tenant_id
       LEFT JOIN staff s ON s.id = a.staff_id AND s.tenant_id = a.tenant_id
       WHERE a.tenant_id = ? AND a.identifier = ? AND ${PHONE_NORM.replaceAll("phone", "cl.phone")} = ?`,
      [tenant, codigo.trim().toUpperCase(), phone],
    );
    if (!apt) return null;
    const servicos = await query<{ id: number; name: string; duration: number; price: number }>(
      `SELECT sv.id, sv.name, aps.duration, aps.price
       FROM appointment_services aps JOIN services sv ON sv.id = aps.service_id AND sv.tenant_id = aps.tenant_id
       WHERE aps.appointment_id = ? ORDER BY aps.id ASC`,
      [apt.id],
    );
    return { ...apt, servicos };
  }

  const lookup = createRoute({
    method: "post",
    path: "/api/public/meus-agendamentos",
    request: { body: { content: { "application/json": { schema: z.object({
      telefone: z.string().min(10).max(20), codigo: z.string().min(3).max(30),
    }) } } } },
    responses: {
      200: { description: "Agendamento encontrado", content: { "application/json": { schema: lookupSchema } } },
      400: { description: "Código antigo, sem sufixo: falar com a barbearia", content: { "application/json": { schema: ErrorSchema } } },
      404: { description: "Não encontrado", content: { "application/json": { schema: ErrorSchema } } },
    },
  });
  app.openapi(lookup, async (c: any) => {
    const barrado = await limiteConsulta(c);
    if (barrado) return barrado;
    const body = c.req.valid("json");
    const antigo = recusaCodigoAntigo(c, body.codigo);
    if (antigo) return antigo;
    const apt = await findOwnAppointment(tenantId(c), body.codigo, body.telefone);
    if (!apt) {
      return c.json({ error: "Não encontrei um agendamento com esse WhatsApp e código." }, 404);
    }
    return c.json({
      appointment: {
        identifier: apt.identifier, scheduled_date: apt.scheduled_date, start_time: apt.start_time,
        end_time: apt.end_time, total_price: apt.total_price, status: apt.status,
        staff_id: (apt.staff_id as number | null) ?? null,
        staff_name: (apt.staff_name as string) || null, servicos: apt.servicos,
      },
    }, 200);
  });

  const cancel = createRoute({
    method: "post",
    path: "/api/public/agendamentos/{codigo}/cancelar",
    request: {
      params: z.object({ codigo: z.string() }),
      body: { content: { "application/json": { schema: z.object({ telefone: z.string().min(10).max(20) }) } } },
    },
    responses: {
      200: { description: "Cancelado", content: { "application/json": { schema: z.object({ ok: z.boolean() }) } } },
      400: { description: "Não pode cancelar", content: { "application/json": { schema: ErrorSchema } } },
      404: { description: "Não encontrado", content: { "application/json": { schema: ErrorSchema } } },
    },
  });
  app.openapi(cancel, async (c: any) => {
    const barrado = await limiteConsulta(c);
    if (barrado) return barrado;
    const { codigo } = c.req.valid("param");
    const antigo = recusaCodigoAntigo(c, codigo);
    if (antigo) return antigo;
    const body = c.req.valid("json");
    const tenant = tenantId(c);
    const apt = await findOwnAppointment(tenant, codigo, body.telefone);
    if (!apt) return c.json({ error: "Não encontrei um agendamento com esse WhatsApp e código." }, 404);
    if (apt.status === "cancelled") return c.json({ error: "Esse horário já foi cancelado." }, 400);
    if (apt.status === "completed") return c.json({ error: "Esse atendimento já foi concluído." }, 400);
    const today = todayBusiness();
    if ((apt.scheduled_date as string) < today) {
      return c.json({ error: "Esse horário já passou." }, 400);
    }
    if ((apt.scheduled_date as string) === today) {
      const p = partsInBusinessTz();
      const nowMinutes = p.hour * 60 + p.minute;
      if (toMinutes(apt.start_time as string)! <= nowMinutes) {
        return c.json({ error: "Esse horário já passou." }, 400);
      }
    }
    await run(
      "UPDATE appointments SET status = 'cancelled', updated_at = datetime('now') WHERE id = ? AND tenant_id = ? AND status NOT IN ('cancelled', 'completed')",
      [apt.id, tenant],
    );
    await cancelarFilaPendente(tenant, apt.id as number);
    return c.json({ ok: true }, 200);
  });

  const reschedule = createRoute({
    method: "post",
    path: "/api/public/agendamentos/{codigo}/remarcar",
    request: {
      params: z.object({ codigo: z.string() }),
      body: { content: { "application/json": { schema: z.object({
        telefone: z.string().min(10).max(20),
        data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        horario: z.string().regex(/^\d{2}:\d{2}$/),
        profissional_id: z.number().int().nullable().optional(),
      }) } } },
    },
    responses: {
      200: { description: "Remarcado", content: { "application/json": { schema: z.object({
        appointment: z.object({ identifier: z.string(), scheduled_date: z.string(), start_time: z.string(), end_time: z.string(), total_price: z.number() }),
        profissional_nome: z.string(),
      }) } } },
      400: { description: "Dados inválidos", content: { "application/json": { schema: ErrorSchema } } },
      404: { description: "Não encontrado", content: { "application/json": { schema: ErrorSchema } } },
      409: { description: "Horário ocupado", content: { "application/json": { schema: z.object({ error: z.string(), conflicts: z.array(z.object({ kind: z.enum(["appointment", "blocked"]), start_time: z.string(), end_time: z.string(), label: z.string() })) }) } } },
    },
  });
  app.openapi(reschedule, async (c: any) => {
    const barrado = await limiteConsulta(c);
    if (barrado) return barrado;
    const { codigo } = c.req.valid("param");
    const antigo = recusaCodigoAntigo(c, codigo);
    if (antigo) return antigo;
    const body = c.req.valid("json");
    const tenant = tenantId(c);
    const settings = await getSettings(tenant);
    const apt = await findOwnAppointment(tenant, codigo, body.telefone);
    if (!apt) return c.json({ error: "Não encontrei um agendamento com esse WhatsApp e código." }, 404);
    if (apt.status === "cancelled") return c.json({ error: "Esse horário foi cancelado — faça um novo agendamento." }, 400);
    if (apt.status === "completed") return c.json({ error: "Esse atendimento já foi concluído." }, 400);
    if (isPastDate(body.data)) {
      return c.json({ error: "Não dá para remarcar para um dia que já passou." }, 400);
    }
    const horario = horarioDoDia(settings, body.data);
    if (!horario) return c.json({ error: "A barbearia não abre neste dia." }, 400);
    const totalDuration = (apt.servicos as { duration: number }[]).reduce((s, v) => s + v.duration, 0);
    const start = toMinutes(body.horario);
    if (start === null || start < toMinutes(horario.inicio)! || start + totalDuration > toMinutes(horario.fim)! || start + totalDuration >= 24 * 60) {
      return c.json({ error: "Horário inválido para estes serviços." }, 400);
    }
    if (!respectsMinAdvance(settings, body.data, body.horario)) {
      return c.json({ error: `Remarque com pelo menos ${settings.antecedencia_minima_min} minutos de antecedência.` }, 400);
    }
    const endTime = addMinutes(body.horario, totalDuration);

    // Mantém o mesmo profissional quando dá; se o cliente pedir outro, usa ele.
    const wantedId = body.profissional_id ?? (apt.staff_id as number | null);
    let staff: { id: number; name: string } | null = null;
    if (wantedId !== null && wantedId > 0) {
      const row = await get<{ id: number; name: string }>(
        "SELECT id, name FROM staff WHERE tenant_id = ? AND id = ? AND active = 1", [tenant, wantedId],
      );
      if (!row) return c.json({ error: "Profissional não encontrado." }, 404);
      staff = row;
      if (await isFolga(tenant, staff.id, body.data)) {
        return c.json({ error: `${staff.name} está de folga neste dia.` }, 400);
      }
      // Conflitos ignorando o próprio agendamento.
      const conflicts = findConflicts(body.horario, endTime, await busyForTenant(staff.id, body.data, tenant, apt.id as number));
      if (conflicts.length > 0) {
        return c.json({ error: `${staff.name} já está ocupado nesse horário. Escolha outro horário.`, conflicts }, 409);
      }
    } else {
      staff = await firstFreeStaff(tenant, body.data, body.horario, endTime);
      if (!staff) {
        return c.json({ error: "Nenhum profissional livre nesse horário. Escolha outro horário.", conflicts: [] }, 409);
      }
    }

    // Só remarca se o horário novo continua livre (mesma instrução) e o
    // agendamento ainda está ativo.
    const mudou = await run(
      `UPDATE appointments SET staff_id = ?, scheduled_date = ?, start_time = ?, end_time = ?, updated_at = datetime('now')
       WHERE id = ? AND tenant_id = ? AND status NOT IN ('cancelled', 'completed') AND ${HORARIO_LIVRE_SQL}`,
      [staff.id, body.data, body.horario, endTime, apt.id, tenant,
       ...horarioLivreParams(tenant, staff.id, body.data, body.horario, endTime, apt.id as number)],
    );
    if (!mudou.changes) {
      return c.json({ error: `${staff.name} acabou de ser reservado nesse horário. Escolha outro horário.`, conflicts: [] }, 409);
    }
    // Remarcação recalcula a fila: limpa os lembretes pendentes e gera de
    // novo com a data/hora novas (idempotente — não duplica).
    try {
      await limparFilaPendente(tenant, apt.id as number);
      const aptFila = await carregarAgendamentoFila(tenant, apt.id as number);
      if (aptFila) await gerarFilaParaAgendamento(tenant, shopName(c, settings), aptFila, settings.lembrete_janelas);
    } catch { /* fila é regenerável no painel */ }
    return c.json({
      appointment: {
        identifier: apt.identifier as string, scheduled_date: body.data,
        start_time: body.horario, end_time: endTime, total_price: apt.total_price as number,
      },
      profissional_nome: staff.name,
    }, 200);
  });
}
