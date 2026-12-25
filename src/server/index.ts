import { createApp, createRoute, z } from "@clawnify/app";
import { query, get, run } from "./db.js";
import { findConflicts, describeConflicts, toMinutes, type Busy } from "./scheduling.js";
import { ensureSeeded } from "./seed.js";
import { tenantId, DEFAULT_TENANT } from "./lib/tenancy.js";
import { nextAppointmentIdentifier } from "./lib/identifiers.js";
import { tenantMiddleware } from "./routes/tenancy.js";
import { registerPublicRoutes } from "./routes/public.js";
import { registerPrivacidadeRoute } from "./routes/privacidade.js";
import { registerOwnerRoutes } from "./routes/owner.js";
import { registerSettingsRoutes } from "./routes/settings.js";
import { registerLembretesRoutes } from "./routes/lembretes.js";
import { registerRetencaoRoutes } from "./routes/retencao.js";
import { registerAuthRoutes } from "./routes/auth.js";
import { isValidPhoneBR, clientMatchesSearch, formatPhoneBR, digitsOnly } from "../shared/format.ts";
import { todayBusiness } from "../shared/business-time.ts";
import { registerMensagensRoutes } from "./routes/mensagens.js";
import { requireOwner } from "./lib/auth.js";
import { cancelarFilaPendente, gerarFilaParaAgendamento, carregarAgendamentoFila } from "./lib/lembretes.js";
import { getSettings } from "./lib/settings.js";
import { estadoDoPlano, registrarConclusao, MENSAGENS_PLANO } from "./lib/plano.js";
import { registerPlanoRoutes } from "./routes/plano.js";
import { cobrancaDoAmbiente, usarCobranca } from "./core/cobranca.js";

type Env = { Bindings: { DB: D1Database } };

const app = createApp<Env>({
  title: "facin.app",
  version: "1.0.0",
  description: "Agendamento e gestão para barbearias — facin.app.",
});

// Seed sample data + the appointment counter rows on the first request an
// isolate serves. Registered after createApp's `initDB` middleware and before
// every route, so handlers always see the _meta rows.
app.use("*", tenantMiddleware as any);
// Cobrança do plano: thelinkpays com THELINKPAYS_SECRET + SDK, senão manual.
app.use("*", async (c: any, next: () => Promise<void>) => {
  usarCobranca(cobrancaDoAmbiente(c.env));
  await next();
});
app.use("*", async (_c, next) => {
  await ensureSeeded();
  await next();
});

// Guarda do dono: TUDO em /api/* exige token do dono, EXCETO a agenda
// pública, o login/setup/status e o OpenAPI (só o formato das rotas).
// Não há modo piloto aberto: sem token válido do tenant, requireOwner
// responde 401. O /api/owner/setup só cria o primeiro PIN do `default`
// num banco sem nenhum dono (conferido em routes/owner.ts).
app.use("*", async (c: any, next: () => Promise<void>) => {
  const path: string = c.req.path || "";
  if (!path.startsWith("/api/")) { await next(); return; }
  const aberto =
    path.startsWith("/api/public/") ||
    path.startsWith("/api/auth/") ||
    path === "/api/owner/login" ||
    path === "/api/owner/setup" ||
    path === "/api/owner/status" ||
    path === "/api/openapi.json" ||
    // Ativação manual do plano: protegida pelo segredo do suporte, não pelo PIN.
    path.startsWith("/api/suporte/");
  if (aberto) { await next(); return; }
  const denied = await requireOwner(c, tenantId(c));
  if (denied) return denied;
  await next();
});

// Rotas facin: agenda pública (/agendar), dono (caixa do dia, login) e
// mensagens por WhatsApp (disparo manual via wa.me).
registerPublicRoutes(app);
registerPrivacidadeRoute(app);
registerOwnerRoutes(app);
registerSettingsRoutes(app);
registerMensagensRoutes(app);
registerLembretesRoutes(app);
registerRetencaoRoutes(app);
registerAuthRoutes(app);
registerPlanoRoutes(app);

// ── Shared Schemas ─────────────────────────────────────────────────

const ErrorSchema = z.object({ error: z.string() }).openapi("Error");

/** Tamanho da página nas listas do painel: 1 a 200 (padrão 50). */
function limiteDaPagina(valor: string | undefined): number {
  const n = parseInt(valor || "50", 10);
  return Number.isFinite(n) ? Math.min(Math.max(n, 1), 200) : 50;
}

/** Status que um agendamento pode ter (o mesmo que o painel mostra). */
const STATUS_AGENDAMENTO = ["booked", "confirmed", "in_progress", "completed", "cancelled", "no_show"] as const;
const OkSchema = z.object({ ok: z.boolean() }).openapi("Ok");
const PlanoLimiteSchema = z.object({ error: z.string(), codigo: z.string() }).openapi("PlanoLimite");

const ConflictSchema = z.object({
  error: z.string(),
  conflicts: z.array(z.object({
    kind: z.enum(["appointment", "blocked"]),
    start_time: z.string(),
    end_time: z.string(),
    label: z.string(),
  })),
}).openapi("Conflict");

const ClientSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  email: z.string(),
  phone: z.string(),
  notes: z.string(),
  nao_receber_whatsapp: z.number().int().optional().describe("1 = o cliente pediu para não receber WhatsApp; a fila de lembretes o ignora"),
  assinante_clube: z.number().int().optional().describe("1 = assinante do clube da barbearia"),
  appointment_count: z.number().int().optional(),
  created_at: z.string(),
  updated_at: z.string(),
}).openapi("Client");

const StaffSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  email: z.string(),
  phone: z.string(),
  title: z.string(),
  color: z.string(),
  active: z.number().int(),
  comissao_percent: z.number().optional().describe("Comissão do profissional em % sobre o valor concluído; 0 = sem comissão"),
  appointment_count: z.number().int().optional(),
  completed_appointment_count: z.number().int().optional(),
  completed_service_value: z.number().optional().describe("Sum of booked prices for completed appointments; not payments, tips, commission, or take-home pay"),
  created_at: z.string(),
}).openapi("Staff");

const ServiceSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  description: z.string(),
  duration: z.number().int(),
  price: z.number(),
  color: z.string(),
  category: z.string(),
  active: z.number().int(),
  created_at: z.string(),
}).openapi("Service");

const AppointmentNoteSchema = z.object({
  id: z.number().int(),
  appointment_id: z.number().int(),
  content: z.string(),
  created_at: z.string(),
}).openapi("AppointmentNote");

const AppointmentServiceSchema = z.object({
  id: z.number().int(),
  appointment_id: z.number().int(),
  service_id: z.number().int(),
  service_name: z.string().optional(),
  price: z.number(),
  duration: z.number().int(),
}).openapi("AppointmentService");

const AppointmentSchema = z.object({
  id: z.number().int(),
  identifier: z.string(),
  client_id: z.number().int(),
  staff_id: z.number().int().nullable(),
  status: z.string(),
  scheduled_date: z.string(),
  start_time: z.string(),
  end_time: z.string(),
  total_price: z.number(),
  forma_pagamento: z.string().optional().describe("Como o cliente pagou ao concluir: pix, dinheiro ou cartao"),
  comissao_valor: z.number().optional().describe("Comissão do profissional neste atendimento, travada na conclusão"),
  sinal_valor: z.number().optional().describe("Sinal via Pix deste agendamento, em R$; 0 = sem sinal"),
  sinal_status: z.string().optional().describe("'' | aguardando | confirmado | isento (sem chave Pix configurada)"),
  clube_cortesia: z.number().int().optional().describe("1 = atendimento coberto pelo clube do cliente (valor 0)"),
  vendas: z.array(z.object({
    id: z.number().int(), produto_id: z.number().int(), produto_nome: z.string(),
    quantidade: z.number().int(), preco_unitario: z.number(), total: z.number(),
    forma_pagamento: z.string(),
  })).optional().describe("Produtos vendidos neste atendimento"),
  notes: z.string(),
  is_recurring: z.number().int(),
  recurrence_interval: z.string(),
  client_name: z.string().optional(),
  client_phone: z.string().optional(),
  staff_name: z.string().nullable().optional(),
  staff_color: z.string().nullable().optional(),
  service_names: z.string().nullable().optional(),
  latest_note: z.string().nullable().optional(),
  appointment_services: z.array(AppointmentServiceSchema).optional(),
  appointment_notes: z.array(AppointmentNoteSchema).optional(),
  created_at: z.string(),
  updated_at: z.string(),
}).openapi("Appointment");

const BlockedSlotSchema = z.object({
  id: z.number().int(),
  staff_id: z.number().int(),
  staff_name: z.string().optional(),
  blocked_date: z.string(),
  start_time: z.string(),
  end_time: z.string(),
  reason: z.string(),
  created_at: z.string(),
}).openapi("BlockedSlot");

const ProductSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  brand: z.string(),
  category: z.string(),
  sku: z.string(),
  price: z.number(),
  cost: z.number(),
  stock: z.number().int(),
  low_stock_alert: z.number().int(),
  created_at: z.string(),
  updated_at: z.string(),
}).openapi("Product");

const IdParam = z.object({ id: z.string().openapi({ description: "Resource ID" }) });

// ── Helpers ────────────────────────────────────────────────────────

// Identificador do agendamento vive em lib/identifiers.ts (contador por tenant,
// herdando o contador legado). O _meta continua global por D1 (um D1 por produto).

function addMinutes(time: string, minutes: number): string {
  const [h, m] = time.split(":").map(Number);
  const total = h * 60 + m + minutes;
  const hh = Math.floor(total / 60) % 24;
  const mm = total % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

/**
 * What already occupies `staffId` on `date`: their other appointments, plus any
 * time blocked off for lunch, holiday and the like.
 *
 * Cancelled appointments free the chair, and are the one status left out. That
 * matches what `/api/calendar` draws, so the rule an owner sees is simply
 * "if it is on the calendar, it is taken".
 */
async function busyFor(staffId: number, date: string, excludeAppointmentId?: number, tenant: string = DEFAULT_TENANT): Promise<Busy[]> {
  const appts = await query<{ start_time: string; end_time: string; client_name: string | null }>(
    `SELECT a.start_time, a.end_time, cl.name as client_name
     FROM appointments a
     LEFT JOIN clients cl ON cl.id = a.client_id AND cl.tenant_id = a.tenant_id
     WHERE a.tenant_id = ? AND a.staff_id = ? AND a.scheduled_date = ? AND a.status != 'cancelled'
       ${excludeAppointmentId ? "AND a.id != ?" : ""}`,
    excludeAppointmentId ? [tenant, staffId, date, excludeAppointmentId] : [tenant, staffId, date],
  );
  const blocks = await query<{ start_time: string; end_time: string; reason: string | null }>(
    "SELECT start_time, end_time, reason FROM blocked_slots WHERE tenant_id = ? AND staff_id = ? AND blocked_date = ?",
    [tenant, staffId, date],
  );
  return [
    ...appts.map((a): Busy => ({
      kind: "appointment", start_time: a.start_time, end_time: a.end_time,
      label: a.client_name || "another booking",
    })),
    ...blocks.map((b): Busy => ({
      kind: "blocked", start_time: b.start_time, end_time: b.end_time,
      label: b.reason || "blocked",
    })),
  ];
}

/** The staff member's name, for the conflict message. */
/**
 * Um id que veio do corpo do pedido (cliente, profissional) só vale se for
 * deste tenant. Sem isso, um dono gravaria o client_id de outra barbearia e
 * as listagens mostrariam o nome e o telefone do cliente dela.
 */
async function pertenceAoTenant(tabela: "clients" | "staff", id: number | null | undefined, tenant: string): Promise<boolean> {
  if (id === null || id === undefined) return true;
  const row = await get<{ id: number }>(`SELECT id FROM ${tabela} WHERE id = ? AND tenant_id = ?`, [id, tenant]);
  return !!row;
}

async function staffName(staffId: number, tenant: string = DEFAULT_TENANT): Promise<string> {
  const s = await get<{ name: string }>("SELECT name FROM staff WHERE id = ? AND tenant_id = ?", [staffId, tenant]);
  return s?.name || "";
}

// ── Stats ──────────────────────────────────────────────────────────

const getStats = createRoute({
  method: "get",
  path: "/api/stats",
  responses: {
    200: {
      description: "Dashboard stats",
      content: { "application/json": { schema: z.object({
        appointments: z.number().int(),
        clients: z.number().int(),
        staff: z.number().int(),
        services: z.number().int(),
        products: z.number().int(),
        today_appointments: z.number().int(),
        upcoming_appointments: z.number().int(),
        completed_appointments: z.number().int(),
        revenue: z.number().describe("Completed booked service value; retained as revenue for API compatibility, not settled payment revenue"),
        low_stock_products: z.number().int(),
      }) } },
    },
  },
});

app.openapi(getStats, async (c) => {
  const today = todayBusiness();
  const tenant = tenantId(c);
  const [
    appointments, clients, staff, services, products,
    todayAppointments, upcomingAppointments, completedAppointments,
    completedServiceValue, lowStock,
  ] = await Promise.all([
    get<{ count: number }>("SELECT COUNT(*) as count FROM appointments WHERE tenant_id = ?", [tenant]),
    get<{ count: number }>("SELECT COUNT(*) as count FROM clients WHERE tenant_id = ?", [tenant]),
    get<{ count: number }>("SELECT COUNT(*) as count FROM staff WHERE tenant_id = ? AND active = 1", [tenant]),
    get<{ count: number }>("SELECT COUNT(*) as count FROM services WHERE tenant_id = ? AND active = 1", [tenant]),
    get<{ count: number }>("SELECT COUNT(*) as count FROM products WHERE tenant_id = ?", [tenant]),
    get<{ count: number }>("SELECT COUNT(*) as count FROM appointments WHERE tenant_id = ? AND scheduled_date = ?", [tenant, today]),
    get<{ count: number }>("SELECT COUNT(*) as count FROM appointments WHERE tenant_id = ? AND status IN ('booked', 'confirmed') AND scheduled_date >= ?", [tenant, today]),
    get<{ count: number }>("SELECT COUNT(*) as count FROM appointments WHERE tenant_id = ? AND status = 'completed'", [tenant]),
    get<{ total: number }>("SELECT COALESCE(SUM(total_price), 0) as total FROM appointments WHERE tenant_id = ? AND status = 'completed'", [tenant]),
    get<{ count: number }>("SELECT COUNT(*) as count FROM products WHERE tenant_id = ? AND stock <= low_stock_alert", [tenant]),
  ]);
  return c.json({
    appointments: appointments?.count || 0,
    clients: clients?.count || 0,
    staff: staff?.count || 0,
    services: services?.count || 0,
    products: products?.count || 0,
    today_appointments: todayAppointments?.count || 0,
    upcoming_appointments: upcomingAppointments?.count || 0,
    completed_appointments: completedAppointments?.count || 0,
    revenue: completedServiceValue?.total || 0,
    low_stock_products: lowStock?.count || 0,
  }, 200);
});

// ── Appointments ───────────────────────────────────────────────────

const listAppointments = createRoute({
  method: "get",
  path: "/api/appointments",
  request: {
    query: z.object({
      page: z.string().optional(),
      limit: z.string().optional(),
      search: z.string().optional(),
      status: z.string().optional(),
      date: z.string().optional(),
      staff_id: z.string().optional(),
    }),
  },
  responses: {
    200: {
      description: "Paginated appointment list",
      content: { "application/json": { schema: z.object({ appointments: z.array(AppointmentSchema), total: z.number().int() }) } },
    },
  },
});

app.openapi(listAppointments, async (c) => {
  const q = c.req.valid("query");
  const page = parseInt(q.page || "1", 10);
  const limit = limiteDaPagina(q.limit);
  const offset = (page - 1) * limit;

  let where = "WHERE a.tenant_id = ?";
  const params: unknown[] = [tenantId(c)];

  if (q.search) {
    where += " AND (a.identifier LIKE ? OR cl.name LIKE ?)";
    const s = `%${q.search}%`;
    params.push(s, s);
  }
  if (q.status) { where += " AND a.status = ?"; params.push(q.status); }
  if (q.date) { where += " AND a.scheduled_date = ?"; params.push(q.date); }
  if (q.staff_id) { where += " AND a.staff_id = ?"; params.push(q.staff_id); }

  const total = await get<{ count: number }>(
    `SELECT COUNT(*) as count FROM appointments a LEFT JOIN clients cl ON cl.id = a.client_id AND cl.tenant_id = a.tenant_id ${where}`,
    params,
  );

  const appointments = await query<Record<string, unknown>>(
    `SELECT a.*, cl.name as client_name, cl.phone as client_phone,
            s.name as staff_name, s.color as staff_color
     FROM appointments a
     LEFT JOIN clients cl ON cl.id = a.client_id AND cl.tenant_id = a.tenant_id
     LEFT JOIN staff s ON s.id = a.staff_id AND s.tenant_id = a.tenant_id
     ${where}
     ORDER BY a.scheduled_date DESC, a.start_time ASC
     LIMIT ? OFFSET ?`,
    [...params, limit, offset],
  );

  return c.json({ appointments, total: total?.count || 0 }, 200);
});

// Calendar view - appointments for a date range
const getCalendar = createRoute({
  method: "get",
  path: "/api/calendar",
  request: {
    query: z.object({ start: z.string(), end: z.string() }),
  },
  responses: {
    200: {
      description: "Calendar appointments and blocked slots",
      content: { "application/json": { schema: z.object({
        appointments: z.array(AppointmentSchema),
        blocked_slots: z.array(BlockedSlotSchema),
      }) } },
    },
  },
});

app.openapi(getCalendar, async (c) => {
  const { start, end } = c.req.valid("query");
  const tenant = tenantId(c);
  // Mesma consulta da lista de agendamentos (mesmo tenant, mesmo fuso via
  // scheduled_date civil). Serviços vêm em lote — sem N+1 por horário.
  const appointments = await query<Record<string, unknown>>(
    `SELECT a.*, cl.name as client_name, cl.phone as client_phone,
            s.name as staff_name, s.color as staff_color
     FROM appointments a
     LEFT JOIN clients cl ON cl.id = a.client_id AND cl.tenant_id = a.tenant_id
     LEFT JOIN staff s ON s.id = a.staff_id AND s.tenant_id = a.tenant_id
     WHERE a.tenant_id = ? AND a.scheduled_date >= ? AND a.scheduled_date <= ? AND a.status != 'cancelled'
     ORDER BY a.scheduled_date ASC, a.start_time ASC`,
    [tenant, start, end],
  );

  if (appointments.length > 0) {
    const ids = appointments.map((a) => a.id as number);
    const svcs = await query<Record<string, unknown>>(
      `SELECT aps.*, sv.name as service_name FROM appointment_services aps
       LEFT JOIN services sv ON sv.id = aps.service_id AND sv.tenant_id = aps.tenant_id
       WHERE aps.appointment_id IN (${ids.map(() => "?").join(",")})`,
      ids,
    );
    const byApt = new Map<number, Record<string, unknown>[]>();
    for (const s of svcs) {
      const aid = s.appointment_id as number;
      const list = byApt.get(aid) || [];
      list.push(s);
      byApt.set(aid, list);
    }
    for (const apt of appointments) {
      (apt as Record<string, unknown>).appointment_services = byApt.get(apt.id as number) || [];
    }
  }

  const blocked = await query<Record<string, unknown>>(
    `SELECT b.*, s.name as staff_name FROM blocked_slots b
     LEFT JOIN staff s ON s.id = b.staff_id AND s.tenant_id = b.tenant_id
     WHERE b.tenant_id = ? AND b.blocked_date >= ? AND b.blocked_date <= ?
     ORDER BY b.start_time ASC`,
    [tenant, start, end],
  );

  return c.json({ appointments, blocked_slots: blocked }, 200);
});

// Get single appointment
const getAppointment = createRoute({
  method: "get",
  path: "/api/appointments/{id}",
  request: { params: IdParam },
  responses: {
    200: {
      description: "Appointment detail",
      content: { "application/json": { schema: z.object({ appointment: AppointmentSchema }) } },
    },
    404: { description: "Not found", content: { "application/json": { schema: ErrorSchema } } },
  },
});

app.openapi(getAppointment, async (c) => {
  const { id } = c.req.valid("param");
  const apt = await get<Record<string, unknown>>(
    `SELECT a.*, cl.name as client_name, cl.phone as client_phone,
            s.name as staff_name, s.color as staff_color
     FROM appointments a
     LEFT JOIN clients cl ON cl.id = a.client_id AND cl.tenant_id = a.tenant_id
     LEFT JOIN staff s ON s.id = a.staff_id AND s.tenant_id = a.tenant_id
     WHERE a.id = ? AND a.tenant_id = ?`,
    [id, tenantId(c)],
  );
  if (!apt) return c.json({ error: "Não encontrado" }, 404);

  const svcs = await query<Record<string, unknown>>(
    `SELECT aps.*, sv.name as service_name FROM appointment_services aps
     LEFT JOIN services sv ON sv.id = aps.service_id AND sv.tenant_id = aps.tenant_id
     WHERE aps.appointment_id = ? AND aps.tenant_id = ?`,
    [id, tenantId(c)],
  );
  apt.appointment_services = svcs;

  // Só as notas desta barbearia (o id do agendamento é global).
  const notes = await query<Record<string, unknown>>(
    "SELECT * FROM appointment_notes WHERE appointment_id = ? AND tenant_id = ? ORDER BY created_at DESC",
    [id, tenantId(c)],
  );
  apt.appointment_notes = notes;

  const vendas = await query<Record<string, unknown>>(
    `SELECT v.id, v.product_id, COALESCE(p.name, '') as produto_nome, v.quantidade,
            v.preco_unitario, v.preco_unitario * v.quantidade as total, v.forma_pagamento
     FROM vendas_produtos v LEFT JOIN products p ON p.id = v.product_id AND p.tenant_id = v.tenant_id
     WHERE v.appointment_id = ? AND v.tenant_id = ? ORDER BY v.id ASC`,
    [id, tenantId(c)],
  );
  apt.vendas = vendas;

  return c.json({ appointment: apt }, 200);
});

// Create appointment
const createAppointment = createRoute({
  method: "post",
  path: "/api/appointments",
  request: {
    body: { content: { "application/json": { schema: z.object({
      client_id: z.number().int(),
      staff_id: z.number().int().nullable().optional(),
      scheduled_date: z.string(),
      start_time: z.string().optional(),
      notes: z.string().optional(),
      is_recurring: z.number().int().optional(),
      recurrence_interval: z.string().optional(),
      service_ids: z.array(z.number().int()).optional(),
      allow_conflict: z.boolean().optional().openapi({
        description: "Book even though the staff member is already busy then. Salons do deliberately overlap (a colour processes while the next client is cut), so this is allowed, but never by accident.",
      }),
    }) } } },
  },
  responses: {
    201: { description: "Created", content: { "application/json": { schema: z.object({ appointment: AppointmentSchema }) } } },
    400: { description: "Invalid times", content: { "application/json": { schema: ErrorSchema } } },
    402: { description: "Novos agendamentos pausados pelo limite do plano grátis", content: { "application/json": { schema: PlanoLimiteSchema } } },
    409: { description: "Staff member is already busy", content: { "application/json": { schema: ConflictSchema } } },
  },
});

app.openapi(createAppointment, async (c) => {
  const body = c.req.valid("json");
  const plano = await estadoDoPlano(tenantId(c));
  if (!plano.pode_criar_agendamento) {
    return c.json({ error: MENSAGENS_PLANO.painelPausado, codigo: "limite_do_plano" }, 402);
  }
  if (!(await pertenceAoTenant("clients", body.client_id, tenantId(c)))) {
    return c.json({ error: "Cliente não encontrado." }, 400);
  }
  if (!(await pertenceAoTenant("staff", body.staff_id, tenantId(c)))) {
    return c.json({ error: "Profissional não encontrado." }, 400);
  }
  const identifier = await nextAppointmentIdentifier(tenantId(c));
  const startTime = body.start_time ?? "09:00";

  // Calculate total duration and price from services
  let totalDuration = 60;
  let totalPrice = 0;
  const serviceIds = body.service_ids || [];

  if (serviceIds.length > 0) {
    const svcs = await query<{ duration: number; price: number }>(
      `SELECT duration, price FROM services WHERE tenant_id = ? AND id IN (${serviceIds.map(() => "?").join(",")})`,
      [tenantId(c), ...serviceIds],
    );
    totalDuration = svcs.reduce((sum, s) => sum + s.duration, 0);
    totalPrice = svcs.reduce((sum, s) => sum + s.price, 0);
  }

  const start = toMinutes(startTime);
  if (start === null) return c.json({ error: "Os horários devem estar no formato HH:MM" }, 400);
  if (totalDuration <= 0) return c.json({ error: "O agendamento precisa ter duração positiva" }, 400);
  if (start + totalDuration >= 24 * 60) {
    return c.json({ error: "O agendamento precisa começar e terminar no mesmo dia" }, 400);
  }
  const endTime = addMinutes(startTime, totalDuration);

  // Nothing to contend for when the booking is unassigned.
  if (body.staff_id && !body.allow_conflict) {
    const conflicts = findConflicts(startTime, endTime, await busyFor(body.staff_id, body.scheduled_date, undefined, tenantId(c)));
    if (conflicts.length > 0) {
      return c.json({ error: describeConflicts(await staffName(body.staff_id, tenantId(c)), conflicts), conflicts }, 409);
    }
  }

  const result = await run(
    `INSERT INTO appointments (tenant_id, identifier, client_id, staff_id, scheduled_date, start_time, end_time, total_price, notes, is_recurring, recurrence_interval)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [tenantId(c), identifier, body.client_id, body.staff_id ?? null, body.scheduled_date,
    startTime, endTime, totalPrice,
    body.notes || "", body.is_recurring || 0, body.recurrence_interval || ""],
  );

  const aptId = result.lastInsertRowid;

  // Insert appointment services
  for (const svcId of serviceIds) {
    const svc = await get<{ duration: number; price: number }>("SELECT duration, price FROM services WHERE id = ? AND tenant_id = ?", [svcId, tenantId(c)]);
    if (svc) {
      await run(
        "INSERT INTO appointment_services (tenant_id, appointment_id, service_id, price, duration) VALUES (?, ?, ?, ?, ?)",
        [tenantId(c), aptId, svcId, svc.price, svc.duration],
      );
    }
  }

  const apt = await get<Record<string, unknown>>(
    `SELECT a.*, cl.name as client_name, cl.phone as client_phone,
            s.name as staff_name, s.color as staff_color
     FROM appointments a
     LEFT JOIN clients cl ON cl.id = a.client_id AND cl.tenant_id = a.tenant_id
     LEFT JOIN staff s ON s.id = a.staff_id AND s.tenant_id = a.tenant_id
     WHERE a.id = ? AND a.tenant_id = ?`,
    [aptId, tenantId(c)],
  );

  // Agendamento criado pelo dono também entra na fila manual de WhatsApp.
  try {
    const settings = await getSettings(tenantId(c));
    const aptFila = await carregarAgendamentoFila(tenantId(c), Number(aptId));
    if (aptFila) {
      await gerarFilaParaAgendamento(tenantId(c), settings.nome || "Barbearia", aptFila, settings.lembrete_janelas);
    }
  } catch { /* fila é regenerável no painel */ }

  return c.json({ appointment: apt }, 201);
});

// Update appointment
const updateAppointment = createRoute({
  method: "put",
  path: "/api/appointments/{id}",
  request: {
    params: IdParam,
    body: { content: { "application/json": { schema: z.object({
      client_id: z.number().int().optional(),
      staff_id: z.number().int().nullable().optional(),
      // Lista fechada: um status inventado ("concluido") passava sem contar
      // no plano nem pedir forma de pagamento.
      status: z.enum(STATUS_AGENDAMENTO).optional(),
      scheduled_date: z.string().optional(),
      start_time: z.string().optional(),
      end_time: z.string().optional(),
      total_price: z.number().optional(),
      forma_pagamento: z.string().optional().openapi({ description: "Obrigatória ao concluir: pix, dinheiro ou cartao." }),
      notes: z.string().optional(),
      allow_conflict: z.boolean().optional().openapi({
        description: "Move the appointment even though the staff member is already busy then.",
      }),
    }) } } },
  },
  responses: {
    200: { description: "Updated", content: { "application/json": { schema: OkSchema } } },
    400: { description: "Invalid times", content: { "application/json": { schema: ErrorSchema } } },
    404: { description: "Not found", content: { "application/json": { schema: ErrorSchema } } },
    409: { description: "Staff member is already busy", content: { "application/json": { schema: ConflictSchema } } },
  },
});

app.openapi(updateAppointment, async (c) => {
  const { id } = c.req.valid("param");
  const { allow_conflict, ...body } = c.req.valid("json");

  const existing = await get<{
    staff_id: number | null; scheduled_date: string; start_time: string; end_time: string; status: string;
    total_price: number; forma_pagamento: string;
  }>("SELECT staff_id, scheduled_date, start_time, end_time, status, total_price, forma_pagamento FROM appointments WHERE id = ? AND tenant_id = ?", [id, tenantId(c)]);
  if (!existing) return c.json({ error: "Não encontrado" }, 404);
  if (!(await pertenceAoTenant("clients", body.client_id, tenantId(c)))) {
    return c.json({ error: "Cliente não encontrado." }, 400);
  }
  if (!(await pertenceAoTenant("staff", body.staff_id, tenantId(c)))) {
    return c.json({ error: "Profissional não encontrado." }, 400);
  }

  // Where the appointment lands once this patch is applied.
  const staffId = body.staff_id !== undefined ? body.staff_id : existing.staff_id;
  const date = body.scheduled_date ?? existing.scheduled_date;
  const startTime = body.start_time ?? existing.start_time;

  // Moving an appointment keeps its length. Without this, patching start_time
  // alone left the old end_time behind and silently resized the booking.
  let endTime = body.end_time ?? existing.end_time;
  if (body.start_time !== undefined && body.start_time !== existing.start_time && body.end_time === undefined) {
    const was = toMinutes(existing.start_time);
    const wasEnd = toMinutes(existing.end_time);
    const duration = was !== null && wasEnd !== null ? Math.max(wasEnd - was, 0) : 0;
    endTime = addMinutes(startTime, duration);
    body.end_time = endTime;
  }

  const moved = staffId !== existing.staff_id || date !== existing.scheduled_date
    || startTime !== existing.start_time || endTime !== existing.end_time;
  const status = body.status ?? existing.status;
  const restored = existing.status === "cancelled" && status !== "cancelled";

  // An existing deliberate overlap must not block notes, check-in, completion,
  // or cancellation. Restoring a cancelled booking occupies its slot again.
  if (moved || restored) {
    const start = toMinutes(startTime);
    const end = toMinutes(endTime);
    if (start === null || end === null) return c.json({ error: "Os horários devem estar no formato HH:MM" }, 400);
    if (end <= start) return c.json({ error: "O agendamento precisa terminar depois de começar, no mesmo dia" }, 400);

    if (status !== "cancelled" && staffId && !allow_conflict) {
      const conflicts = findConflicts(startTime, endTime, await busyFor(staffId, date, Number(id), tenantId(c)));
      if (conflicts.length > 0) {
        return c.json({ error: describeConflicts(await staffName(staffId, tenantId(c)), conflicts), conflicts }, 409);
      }
    }
  }

  // Concluir cobra a forma de pagamento — sem ela não há caixa de verdade.
  // A comissão é travada aqui, com o % do profissional naquele momento.
  const completing = status === "completed";
  if (completing) {
    const forma = (body as Record<string, unknown>).forma_pagamento ?? existing.forma_pagamento;
    if (typeof forma !== "string" || !["pix", "dinheiro", "cartao"].includes(forma)) {
      return c.json({ error: "Informe a forma de pagamento para concluir: Pix, dinheiro ou cartão." }, 400);
    }
    (body as Record<string, unknown>).forma_pagamento = forma;
    const staffRow = staffId
      ? await get<{ comissao_percent: number }>("SELECT comissao_percent FROM staff WHERE id = ? AND tenant_id = ?", [staffId, tenantId(c)])
      : null;
    const percent = staffRow?.comissao_percent ?? 0;
    (body as Record<string, unknown>).comissao_valor = Math.round(existing.total_price * (percent / 100) * 100) / 100;
  }

  const sets: string[] = [];
  const params: unknown[] = [];
  for (const [key, val] of Object.entries(body)) {
    if (key === "tenant_id") continue; // tenant nunca muda pelo body
    if (key === "comissao_valor" && !completing) continue; // comissão só o servidor calcula, na conclusão
    if (val !== undefined) { sets.push(`${key} = ?`); params.push(val); }
  }
  sets.push("updated_at = datetime('now')");
  await run(`UPDATE appointments SET ${sets.join(", ")} WHERE id = ? AND tenant_id = ?`, [...params, id, tenantId(c)]);
  // Uso do plano: conta na conclusão, uma vez por agendamento.
  if (completing && existing.status !== "completed") {
    await registrarConclusao(tenantId(c), Number(id));
  }
  // Cancelar pelo painel também cancela a fila de WhatsApp do agendamento.
  if (status === "cancelled") {
    await cancelarFilaPendente(tenantId(c), Number(id));
  }
  return c.json({ ok: true }, 200);
});

// Delete appointment
const deleteAppointment = createRoute({
  method: "delete",
  path: "/api/appointments/{id}",
  request: { params: IdParam },
  responses: {
    200: { description: "Deleted", content: { "application/json": { schema: OkSchema } } },
    404: { description: "Not found", content: { "application/json": { schema: ErrorSchema } } },
  },
});

app.openapi(deleteAppointment, async (c) => {
  const { id } = c.req.valid("param");
  const res = await run("DELETE FROM appointments WHERE id = ? AND tenant_id = ?", [id, tenantId(c)]);
  if (!res.changes) return c.json({ error: "Não encontrado" }, 404);
  return c.json({ ok: true }, 200);
});

// Appointment notes
const addAppointmentNote = createRoute({
  method: "post",
  path: "/api/appointments/{id}/notes",
  request: {
    params: IdParam,
    body: { content: { "application/json": { schema: z.object({ content: z.string() }) } } },
  },
  responses: {
    201: { description: "Note added", content: { "application/json": { schema: OkSchema } } },
    404: { description: "Not found", content: { "application/json": { schema: ErrorSchema } } },
  },
});

app.openapi(addAppointmentNote, async (c) => {
  const { id } = c.req.valid("param");
  const { content } = c.req.valid("json");
  // O id é global: sem esta conferência um dono gravava nota no agendamento
  // de outra barbearia (e ela não conseguia apagar).
  const apt = await get<{ id: number }>("SELECT id FROM appointments WHERE id = ? AND tenant_id = ?", [id, tenantId(c)]);
  if (!apt) return c.json({ error: "Não encontrado" }, 404);
  await run("INSERT INTO appointment_notes (tenant_id, appointment_id, content) VALUES (?, ?, ?)", [tenantId(c), id, content]);
  return c.json({ ok: true }, 201);
});

const deleteNote = createRoute({
  method: "delete",
  path: "/api/notes/{id}",
  request: { params: IdParam },
  responses: { 200: { description: "Deleted", content: { "application/json": { schema: OkSchema } } } },
});

app.openapi(deleteNote, async (c) => {
  const { id } = c.req.valid("param");
  await run("DELETE FROM appointment_notes WHERE id = ? AND tenant_id = ?", [id, tenantId(c)]);
  return c.json({ ok: true }, 200);
});

// ── Clients ───────────────────────────────────────────────────────

const listClients = createRoute({
  method: "get",
  path: "/api/clients",
  request: {
    query: z.object({
      page: z.string().optional(),
      limit: z.string().optional(),
      search: z.string().optional(),
    }),
  },
  responses: {
    200: {
      description: "Paginated client list",
      content: { "application/json": { schema: z.object({ clients: z.array(ClientSchema), total: z.number().int() }) } },
    },
  },
});

app.openapi(listClients, async (c) => {
  const q = c.req.valid("query");
  const page = parseInt(q.page || "1", 10);
  const limit = limiteDaPagina(q.limit);
  const offset = (page - 1) * limit;
  const tenant = tenantId(c);
  const search = (q.search ?? "").trim();

  // Busca sem acento + trecho de telefone: filtra em memória (carteira de
  // barbearia é pequena) para não depender de extensão unaccent no D1.
  if (search) {
    const all = await query<Record<string, unknown>>(
      `SELECT c.*, (SELECT COUNT(*) FROM appointments WHERE client_id = c.id AND tenant_id = c.tenant_id) as appointment_count
       FROM clients c WHERE c.tenant_id = ? ORDER BY c.name ASC`,
      [tenant],
    );
    const matched = all.filter((row) => clientMatchesSearch({
      name: String(row.name ?? ""),
      email: String(row.email ?? ""),
      phone: String(row.phone ?? ""),
    }, search));
    return c.json({
      clients: matched.slice(offset, offset + limit),
      total: matched.length,
    }, 200);
  }

  const total = await get<{ count: number }>(
    "SELECT COUNT(*) as count FROM clients c WHERE c.tenant_id = ?",
    [tenant],
  );
  const clients = await query<Record<string, unknown>>(
    `SELECT c.*, (SELECT COUNT(*) FROM appointments WHERE client_id = c.id AND tenant_id = c.tenant_id) as appointment_count
     FROM clients c WHERE c.tenant_id = ? ORDER BY c.name ASC LIMIT ? OFFSET ?`,
    [tenant, limit, offset],
  );

  return c.json({ clients, total: total?.count || 0 }, 200);
});

const getAllClients = createRoute({
  method: "get",
  path: "/api/clients/all",
  responses: {
    200: {
      description: "All clients for lookup",
      content: { "application/json": { schema: z.object({ clients: z.array(z.object({ id: z.number().int(), name: z.string() })) }) } },
    },
  },
});

app.openapi(getAllClients, async (c) => {
  const clients = await query<{ id: number; name: string }>("SELECT id, name FROM clients WHERE tenant_id = ? ORDER BY name ASC", [tenantId(c)]);
  return c.json({ clients }, 200);
});

const getClient = createRoute({
  method: "get",
  path: "/api/clients/{id}",
  request: { params: IdParam },
  responses: {
    200: {
      description: "Client detail with appointments",
      content: { "application/json": { schema: z.object({ client: ClientSchema, appointments: z.array(AppointmentSchema) }) } },
    },
    404: { description: "Not found", content: { "application/json": { schema: ErrorSchema } } },
  },
});

app.openapi(getClient, async (c) => {
  const { id } = c.req.valid("param");
  const client = await get<Record<string, unknown>>("SELECT * FROM clients WHERE id = ? AND tenant_id = ?", [id, tenantId(c)]);
  if (!client) return c.json({ error: "Não encontrado" }, 404);
  const appointments = await query<Record<string, unknown>>(
    `SELECT a.*, s.name as staff_name, s.color as staff_color,
            (SELECT GROUP_CONCAT(name, ', ')
             FROM (
               SELECT sv.name
               FROM appointment_services aps
               JOIN services sv ON sv.id = aps.service_id AND sv.tenant_id = aps.tenant_id
               WHERE aps.appointment_id = a.id
               ORDER BY aps.id
             )) as service_names,
            (SELECT an.content
             FROM appointment_notes an
             WHERE an.appointment_id = a.id AND an.tenant_id = a.tenant_id
             ORDER BY an.created_at DESC, an.id DESC
             LIMIT 1) as latest_note
     FROM appointments a LEFT JOIN staff s ON s.id = a.staff_id AND s.tenant_id = a.tenant_id
     WHERE a.client_id = ? AND a.tenant_id = ? ORDER BY a.scheduled_date DESC LIMIT 50`,
    [id, tenantId(c)],
  );
  return c.json({ client, appointments }, 200);
});

const createClient = createRoute({
  method: "post",
  path: "/api/clients",
  request: {
    body: { content: { "application/json": { schema: z.object({
      name: z.string(),
      email: z.string().optional(),
      phone: z.string().optional(),
      notes: z.string().optional(),
      nao_receber_whatsapp: z.number().int().min(0).max(1).optional(),
      assinante_clube: z.number().int().min(0).max(1).optional(),
    }) } } },
  },
  responses: {
    201: { description: "Created", content: { "application/json": { schema: z.object({ client: ClientSchema }) } } },
    400: { description: "Telefone inválido", content: { "application/json": { schema: ErrorSchema } } },
  },
});

app.openapi(createClient, async (c) => {
  const body = c.req.valid("json");
  // Telefone é o contato do cliente — e-mail é opcional. Sem telefone válido,
  // não há como avisar o cliente nem mandar mensagem no WhatsApp.
  if (!isValidPhoneBR(body.phone || "")) {
    return c.json({ error: "Informe o telefone do cliente com DDD." }, 400);
  }
  const phone = formatPhoneBR(digitsOnly(body.phone || ""));
  const result = await run(
    "INSERT INTO clients (tenant_id, name, email, phone, notes, nao_receber_whatsapp, assinante_clube) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [tenantId(c), body.name, body.email || "", phone, body.notes || "",
     body.nao_receber_whatsapp ?? 0, body.assinante_clube ?? 0],
  );
  const client = await get<Record<string, unknown>>("SELECT * FROM clients WHERE id = ? AND tenant_id = ?", [result.lastInsertRowid, tenantId(c)]);
  return c.json({ client }, 201);
});

const updateClient = createRoute({
  method: "put",
  path: "/api/clients/{id}",
  request: {
    params: IdParam,
    body: { content: { "application/json": { schema: z.object({
      name: z.string().optional(),
      email: z.string().optional(),
      phone: z.string().optional(),
      notes: z.string().optional(),
      nao_receber_whatsapp: z.number().int().min(0).max(1).optional(),
      assinante_clube: z.number().int().min(0).max(1).optional(),
    }) } } },
  },
  responses: { 200: { description: "Updated", content: { "application/json": { schema: OkSchema } } } },
});

app.openapi(updateClient, async (c) => {
  const { id } = c.req.valid("param");
  const body = c.req.valid("json") as Record<string, unknown>;
  // Marcar/desmarcar assinante do clube registra a data de início.
  if (body.assinante_clube === 1) {
    body.clube_desde = todayBusiness();
  }
  if (typeof body.phone === "string" && body.phone) {
    if (!isValidPhoneBR(body.phone)) {
      return c.json({ error: "Informe o telefone do cliente com DDD." }, 400);
    }
    body.phone = formatPhoneBR(digitsOnly(body.phone));
  }
  const sets: string[] = [];
  const params: unknown[] = [];
  for (const [key, val] of Object.entries(body)) {
    if (key === "tenant_id") continue; // tenant nunca muda pelo body
    if (val !== undefined) { sets.push(`${key} = ?`); params.push(val); }
  }
  if (sets.length > 0) {
    sets.push("updated_at = datetime('now')");
    await run(`UPDATE clients SET ${sets.join(", ")} WHERE id = ? AND tenant_id = ?`, [...params, id, tenantId(c)]);
  }
  return c.json({ ok: true }, 200);
});

const deleteClient = createRoute({
  method: "delete",
  path: "/api/clients/{id}",
  request: { params: IdParam },
  responses: { 200: { description: "Deleted", content: { "application/json": { schema: OkSchema } } } },
});

app.openapi(deleteClient, async (c) => {
  const { id } = c.req.valid("param");
  await run("DELETE FROM clients WHERE id = ? AND tenant_id = ?", [id, tenantId(c)]);
  return c.json({ ok: true }, 200);
});

// ── Staff ─────────────────────────────────────────────────────────

const listStaff = createRoute({
  method: "get",
  path: "/api/staff",
  responses: {
    200: {
      description: "All staff members",
      content: { "application/json": { schema: z.object({ staff: z.array(StaffSchema) }) } },
    },
  },
});

app.openapi(listStaff, async (c) => {
  const staff = await query<Record<string, unknown>>(
    `SELECT s.*,
            COUNT(a.id) as appointment_count,
            COALESCE(SUM(CASE WHEN a.status = 'completed' THEN 1 ELSE 0 END), 0) as completed_appointment_count,
            COALESCE(SUM(CASE WHEN a.status = 'completed' THEN a.total_price ELSE 0 END), 0) as completed_service_value
     FROM staff s
     LEFT JOIN appointments a ON a.staff_id = s.id AND a.tenant_id = s.tenant_id
     WHERE s.tenant_id = ?
     GROUP BY s.id
     ORDER BY s.name ASC`,
    [tenantId(c)],
  );
  return c.json({ staff }, 200);
});

const getAllStaff = createRoute({
  method: "get",
  path: "/api/staff/all",
  responses: {
    200: {
      description: "All staff for lookup",
      content: { "application/json": { schema: z.object({ staff: z.array(z.object({ id: z.number().int(), name: z.string(), color: z.string() })) }) } },
    },
  },
});

app.openapi(getAllStaff, async (c) => {
  const staff = await query<{ id: number; name: string; color: string }>("SELECT id, name, color FROM staff WHERE tenant_id = ? AND active = 1 ORDER BY name ASC", [tenantId(c)]);
  return c.json({ staff }, 200);
});

const createStaff = createRoute({
  method: "post",
  path: "/api/staff",
  request: {
    body: { content: { "application/json": { schema: z.object({
      name: z.string(),
      email: z.string().optional(),
      phone: z.string().optional(),
      title: z.string().optional(),
      color: z.string().optional(),
      comissao_percent: z.number().min(0).max(100).optional(),
    }) } } },
  },
  responses: {
    201: { description: "Created", content: { "application/json": { schema: z.object({ staff: StaffSchema }) } } },
    400: { description: "Telefone inválido", content: { "application/json": { schema: ErrorSchema } } },
  },
});

app.openapi(createStaff, async (c) => {
  const body = c.req.valid("json");
  if (!isValidPhoneBR(body.phone || "")) {
    return c.json({ error: "Informe o telefone do profissional com DDD." }, 400);
  }
  const result = await run(
    "INSERT INTO staff (tenant_id, name, email, phone, title, color, comissao_percent) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [tenantId(c), body.name, body.email || "", body.phone || "", body.title || "", body.color || "#7c3aed", body.comissao_percent ?? 0],
  );
  const staff = await get<Record<string, unknown>>("SELECT * FROM staff WHERE id = ? AND tenant_id = ?", [result.lastInsertRowid, tenantId(c)]);
  return c.json({ staff }, 201);
});

const updateStaff = createRoute({
  method: "put",
  path: "/api/staff/{id}",
  request: {
    params: IdParam,
    body: { content: { "application/json": { schema: z.object({
      name: z.string().optional(),
      email: z.string().optional(),
      phone: z.string().optional(),
      title: z.string().optional(),
      color: z.string().optional(),
      comissao_percent: z.number().min(0).max(100).optional(),
      active: z.number().int().optional(),
    }) } } },
  },
  responses: { 200: { description: "Updated", content: { "application/json": { schema: OkSchema } } } },
});

app.openapi(updateStaff, async (c) => {
  const { id } = c.req.valid("param");
  const body = c.req.valid("json");
  const sets: string[] = [];
  const params: unknown[] = [];
  for (const [key, val] of Object.entries(body)) {
    if (key === "tenant_id") continue; // tenant nunca muda pelo body
    if (val !== undefined) { sets.push(`${key} = ?`); params.push(val); }
  }
  if (sets.length > 0) {
    await run(`UPDATE staff SET ${sets.join(", ")} WHERE id = ? AND tenant_id = ?`, [...params, id, tenantId(c)]);
  }
  return c.json({ ok: true }, 200);
});

const deleteStaff = createRoute({
  method: "delete",
  path: "/api/staff/{id}",
  request: { params: IdParam },
  responses: { 200: { description: "Deleted", content: { "application/json": { schema: OkSchema } } } },
});

app.openapi(deleteStaff, async (c) => {
  const { id } = c.req.valid("param");
  await run("DELETE FROM staff WHERE id = ? AND tenant_id = ?", [id, tenantId(c)]);
  return c.json({ ok: true }, 200);
});

// ── Services ──────────────────────────────────────────────────────

const listServices = createRoute({
  method: "get",
  path: "/api/services",
  responses: {
    200: {
      description: "All services",
      content: { "application/json": { schema: z.object({ services: z.array(ServiceSchema) }) } },
    },
  },
});

app.openapi(listServices, async (c) => {
  const services = await query<Record<string, unknown>>("SELECT * FROM services WHERE tenant_id = ? ORDER BY category ASC, name ASC", [tenantId(c)]);
  return c.json({ services }, 200);
});

const createService = createRoute({
  method: "post",
  path: "/api/services",
  request: {
    body: { content: { "application/json": { schema: z.object({
      name: z.string(),
      description: z.string().optional(),
      duration: z.number().int().optional(),
      price: z.number().optional(),
      color: z.string().optional(),
      category: z.string().optional(),
    }) } } },
  },
  responses: { 201: { description: "Created", content: { "application/json": { schema: z.object({ service: ServiceSchema }) } } } },
});

app.openapi(createService, async (c) => {
  const body = c.req.valid("json");
  const result = await run(
    "INSERT INTO services (tenant_id, name, description, duration, price, color, category) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [tenantId(c), body.name, body.description || "", body.duration || 60, body.price || 0, body.color || "#6b7280", body.category || ""],
  );
  const service = await get<Record<string, unknown>>("SELECT * FROM services WHERE id = ? AND tenant_id = ?", [result.lastInsertRowid, tenantId(c)]);
  return c.json({ service }, 201);
});

const updateService = createRoute({
  method: "put",
  path: "/api/services/{id}",
  request: {
    params: IdParam,
    body: { content: { "application/json": { schema: z.object({
      name: z.string().optional(),
      description: z.string().optional(),
      duration: z.number().int().optional(),
      price: z.number().optional(),
      color: z.string().optional(),
      category: z.string().optional(),
      active: z.number().int().optional(),
    }) } } },
  },
  responses: { 200: { description: "Updated", content: { "application/json": { schema: OkSchema } } } },
});

app.openapi(updateService, async (c) => {
  const { id } = c.req.valid("param");
  const body = c.req.valid("json");
  const sets: string[] = [];
  const params: unknown[] = [];
  for (const [key, val] of Object.entries(body)) {
    if (key === "tenant_id") continue; // tenant nunca muda pelo body
    if (val !== undefined) { sets.push(`${key} = ?`); params.push(val); }
  }
  if (sets.length > 0) {
    await run(`UPDATE services SET ${sets.join(", ")} WHERE id = ? AND tenant_id = ?`, [...params, id, tenantId(c)]);
  }
  return c.json({ ok: true }, 200);
});

const deleteService = createRoute({
  method: "delete",
  path: "/api/services/{id}",
  request: { params: IdParam },
  responses: { 200: { description: "Deleted", content: { "application/json": { schema: OkSchema } } } },
});

app.openapi(deleteService, async (c) => {
  const { id } = c.req.valid("param");
  await run("DELETE FROM services WHERE id = ? AND tenant_id = ?", [id, tenantId(c)]);
  return c.json({ ok: true }, 200);
});

// ── Blocked Slots ─────────────────────────────────────────────────

const createBlockedSlot = createRoute({
  method: "post",
  path: "/api/blocked-slots",
  request: {
    body: { content: { "application/json": { schema: z.object({
      staff_id: z.number().int(),
      blocked_date: z.string(),
      start_time: z.string(),
      end_time: z.string(),
      reason: z.string().optional(),
      allow_conflict: z.boolean().optional().openapi({
        description: "Block the time even though it overlaps an appointment or another blocked slot.",
      }),
    }) } } },
  },
  responses: {
    201: { description: "Created", content: { "application/json": { schema: OkSchema } } },
    400: { description: "Invalid times", content: { "application/json": { schema: ErrorSchema } } },
    409: { description: "Staff member already has an appointment or blocked time", content: { "application/json": { schema: ConflictSchema } } },
  },
});

app.openapi(createBlockedSlot, async (c) => {
  const { allow_conflict, ...body } = c.req.valid("json");
  const start = toMinutes(body.start_time);
  const end = toMinutes(body.end_time);
  if (start === null || end === null) return c.json({ error: "Os horários devem estar no formato HH:MM" }, 400);
  if (end <= start) return c.json({ error: "O bloqueio precisa terminar depois de começar, no mesmo dia" }, 400);
  if (!(await pertenceAoTenant("staff", body.staff_id, tenantId(c)))) {
    return c.json({ error: "Profissional não encontrado." }, 400);
  }

  if (!allow_conflict) {
    const conflicts = findConflicts(
      body.start_time,
      body.end_time,
      await busyFor(body.staff_id, body.blocked_date, undefined, tenantId(c)),
    );
    if (conflicts.length > 0) {
      return c.json({ error: describeConflicts(await staffName(body.staff_id, tenantId(c)), conflicts, "block"), conflicts }, 409);
    }
  }

  await run(
    "INSERT INTO blocked_slots (tenant_id, staff_id, blocked_date, start_time, end_time, reason) VALUES (?, ?, ?, ?, ?, ?)",
    [tenantId(c), body.staff_id, body.blocked_date, body.start_time, body.end_time, body.reason || ""],
  );
  return c.json({ ok: true }, 201);
});

const deleteBlockedSlot = createRoute({
  method: "delete",
  path: "/api/blocked-slots/{id}",
  request: { params: IdParam },
  responses: { 200: { description: "Deleted", content: { "application/json": { schema: OkSchema } } } },
});

app.openapi(deleteBlockedSlot, async (c) => {
  const { id } = c.req.valid("param");
  await run("DELETE FROM blocked_slots WHERE id = ? AND tenant_id = ?", [id, tenantId(c)]);
  return c.json({ ok: true }, 200);
});

// ── Products ──────────────────────────────────────────────────────

const listProducts = createRoute({
  method: "get",
  path: "/api/products",
  request: {
    query: z.object({
      page: z.string().optional(),
      limit: z.string().optional(),
      search: z.string().optional(),
      category: z.string().optional(),
    }),
  },
  responses: {
    200: {
      description: "Paginated product list",
      content: { "application/json": { schema: z.object({ products: z.array(ProductSchema), total: z.number().int() }) } },
    },
  },
});

app.openapi(listProducts, async (c) => {
  const q = c.req.valid("query");
  const page = parseInt(q.page || "1", 10);
  const limit = limiteDaPagina(q.limit);
  const offset = (page - 1) * limit;

  let where = "WHERE p.tenant_id = ?";
  const params: unknown[] = [tenantId(c)];
  if (q.search) {
    where += " AND (p.name LIKE ? OR p.brand LIKE ? OR p.sku LIKE ?)";
    const s = `%${q.search}%`;
    params.push(s, s, s);
  }
  if (q.category) { where += " AND p.category = ?"; params.push(q.category); }

  const total = await get<{ count: number }>(`SELECT COUNT(*) as count FROM products p ${where}`, params);
  const products = await query<Record<string, unknown>>(
    `SELECT * FROM products p ${where} ORDER BY p.name ASC LIMIT ? OFFSET ?`,
    [...params, limit, offset],
  );

  return c.json({ products, total: total?.count || 0 }, 200);
});

const createProduct = createRoute({
  method: "post",
  path: "/api/products",
  request: {
    body: { content: { "application/json": { schema: z.object({
      name: z.string(),
      brand: z.string().optional(),
      category: z.string().optional(),
      sku: z.string().optional(),
      price: z.number().min(0).optional(),
      cost: z.number().min(0).optional(),
      stock: z.number().int().min(0).optional(),
      low_stock_alert: z.number().int().min(0).optional(),
    }) } } },
  },
  responses: { 201: { description: "Created", content: { "application/json": { schema: z.object({ product: ProductSchema }) } } } },
});

app.openapi(createProduct, async (c) => {
  const body = c.req.valid("json");
  const result = await run(
    "INSERT INTO products (tenant_id, name, brand, category, sku, price, cost, stock, low_stock_alert) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [tenantId(c), body.name, body.brand || "", body.category || "", body.sku || "",
    body.price ?? 0, body.cost ?? 0, body.stock ?? 0, body.low_stock_alert ?? 5],
  );
  const product = await get<Record<string, unknown>>("SELECT * FROM products WHERE id = ? AND tenant_id = ?", [result.lastInsertRowid, tenantId(c)]);
  return c.json({ product }, 201);
});

const updateProduct = createRoute({
  method: "put",
  path: "/api/products/{id}",
  request: {
    params: IdParam,
    body: { content: { "application/json": { schema: z.object({
      name: z.string().optional(),
      brand: z.string().optional(),
      category: z.string().optional(),
      sku: z.string().optional(),
      price: z.number().min(0).optional(),
      cost: z.number().min(0).optional(),
      stock: z.number().int().min(0).optional(),
      low_stock_alert: z.number().int().min(0).optional(),
    }) } } },
  },
  responses: { 200: { description: "Updated", content: { "application/json": { schema: OkSchema } } } },
});

app.openapi(updateProduct, async (c) => {
  const { id } = c.req.valid("param");
  const body = c.req.valid("json");
  const sets: string[] = [];
  const params: unknown[] = [];
  for (const [key, val] of Object.entries(body)) {
    if (key === "tenant_id") continue; // tenant nunca muda pelo body
    if (val !== undefined) { sets.push(`${key} = ?`); params.push(val); }
  }
  if (sets.length > 0) {
    sets.push("updated_at = datetime('now')");
    await run(`UPDATE products SET ${sets.join(", ")} WHERE id = ? AND tenant_id = ?`, [...params, id, tenantId(c)]);
  }
  return c.json({ ok: true }, 200);
});

const deleteProduct = createRoute({
  method: "delete",
  path: "/api/products/{id}",
  request: { params: IdParam },
  responses: { 200: { description: "Deleted", content: { "application/json": { schema: OkSchema } } } },
});

app.openapi(deleteProduct, async (c) => {
  const { id } = c.req.valid("param");
  await run("DELETE FROM products WHERE id = ? AND tenant_id = ?", [id, tenantId(c)]);
  return c.json({ ok: true }, 200);
});

export default app;
