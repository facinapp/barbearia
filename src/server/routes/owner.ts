/**
 * Rotas do dono — painel, caixa do dia e login.
 *
 * GET  /api/owner/status   { configurado, fonte } — público, sem token.
 *                           Diz à tela de login se o dono já tem PIN
 *                           ("d1") ou se é a primeira entrada.
 * POST /api/owner/setup    { pin } -> { token } — cria o PIN do tenant
 *                           piloto numa instalação nova (sem nenhum dono
 *                           ainda). Barbearias novas nascem em /comecar.
 * POST /api/owner/login    { pin } -> { token } (PIN do D1, com limite de
 *                           tentativas por tenant e por IP)
 * GET  /api/owner/me       { ok, tenant } — confere se o token vale
 * GET  /api/caixa-do-dia   total de hoje, por status, por forma de
 *                           pagamento, comissões do dia e próximos 3 horários
 */
import { createRoute, z } from "@clawnify/app";
import { query, get } from "../db.js";
import { tenantId } from "../lib/tenancy.js";
import {
  requireOwner, signOwnerToken, resolveOwnerSecret, verifyOwnerPin,
  ownerAuthSource, createOwnerAuth, isValidPin, getOwnerAuth, podeCriarPrimeiroPin,
} from "../lib/auth.js";
import {
  LIMITE_CONTA, LIMITE_IP, ipDoPedido, segundosBloqueado, registrarTentativa,
  limparTentativas, mensagemBloqueio,
} from "../core/limite.js";
import { todayBusiness, nowTimeBusiness } from "../../shared/business-time.ts";

const ErrorSchema = z.object({ error: z.string() }).openapi("OwnerError");

const FORMAS_PAGAMENTO = ["pix", "dinheiro", "cartao"] as const;

export function registerOwnerRoutes(app: any): void {
  const status = createRoute({
    method: "get",
    path: "/api/owner/status",
    responses: {
      200: { description: "Status da auth do dono", content: { "application/json": { schema: z.object({
        configurado: z.boolean(),
        fonte: z.enum(["d1"]).nullable(),
        /** true quando o login por PIN vale neste tenant; contas de e-mail/
         * Google/Access têm owner_auth com pin_hash vazio e entram pela
         * landing, não pela tela de PIN. */
        pin: z.boolean(),
      }) } } },
    },
  });
  app.openapi(status, async (c: any) => {
    const source = await ownerAuthSource(c, tenantId(c));
    const row = source === "d1" ? await getOwnerAuth(tenantId(c)) : null;
    const pin = row ? row.pin_hash.length > 0 : false;
    return c.json({ configurado: source !== null, fonte: source, pin }, 200);
  });

  const setup = createRoute({
    method: "post",
    path: "/api/owner/setup",
    request: { body: { content: { "application/json": { schema: z.object({ pin: z.string(), confirmar_pin: z.string().optional() }) } } } },
    responses: {
      201: { description: "PIN criado, dono já entra logado", content: { "application/json": { schema: z.object({ token: z.string() }) } } },
      400: { description: "PIN inválido", content: { "application/json": { schema: ErrorSchema } } },
      404: { description: "Tenant não existe", content: { "application/json": { schema: ErrorSchema } } },
      409: { description: "PIN já existe", content: { "application/json": { schema: ErrorSchema } } },
    },
  });
  app.openapi(setup, async (c: any) => {
    const tenant = tenantId(c);
    const source = await ownerAuthSource(c, tenant);
    if (source !== null) {
      return c.json({ error: "O acesso do dono já está configurado — faça login com o PIN." }, 409);
    }
    if (!(await podeCriarPrimeiroPin(tenant))) {
      return c.json({ error: "Barbearia não encontrada. Para criar a sua, use /comecar." }, 404);
    }
    const body = c.req.valid("json");
    if (!isValidPin(body.pin)) {
      return c.json({ error: "O PIN precisa ter de 4 a 8 dígitos, só números." }, 400);
    }
    if (body.confirmar_pin !== undefined && body.confirmar_pin !== body.pin) {
      return c.json({ error: "Os dois PINs não são iguais." }, 400);
    }
    const row = await createOwnerAuth(tenant, body.pin);
    if (!row) {
      return c.json({ error: "O acesso do dono já está configurado — faça login com o PIN." }, 409);
    }
    return c.json({ token: await signOwnerToken(row.jwt_secret, tenant) }, 201);
  });

  const login = createRoute({
    method: "post",
    path: "/api/owner/login",
    request: { body: { content: { "application/json": { schema: z.object({ pin: z.string() }) } } } },
    responses: {
      200: { description: "Token do dono", content: { "application/json": { schema: z.object({ token: z.string() }) } } },
      401: { description: "PIN incorreto", content: { "application/json": { schema: ErrorSchema } } },
      429: { description: "Muitas tentativas", content: { "application/json": { schema: ErrorSchema } } },
      503: { description: "Login não configurado", content: { "application/json": { schema: ErrorSchema } } },
    },
  });
  app.openapi(login, async (c: any) => {
    const tenant = tenantId(c);
    const source = await ownerAuthSource(c, tenant);
    if (source === null) {
      return c.json({ error: "Login do dono não configurado neste ambiente — crie o PIN de acesso primeiro." }, 503);
    }
    const body = c.req.valid("json");
    const chaves = [`pin:${tenant}`, `ip:${ipDoPedido(c)}`];
    const espera = await segundosBloqueado(chaves);
    if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
    if (!(await verifyOwnerPin(c, tenant, body.pin))) {
      await registrarTentativa(chaves[0], LIMITE_CONTA);
      await registrarTentativa(chaves[1], LIMITE_IP);
      return c.json({ error: "PIN incorreto." }, 401);
    }
    await limparTentativas(chaves[0]);
    const secret = await resolveOwnerSecret(c, tenant);
    if (!secret) return c.json({ error: "Login do dono não configurado neste ambiente." }, 503);
    return c.json({ token: await signOwnerToken(secret, tenant) }, 200);
  });

  const me = createRoute({
    method: "get",
    path: "/api/owner/me",
    responses: {
      200: { description: "Token válido", content: { "application/json": { schema: z.object({ ok: z.boolean(), tenant: z.string() }) } } },
      401: { description: "Não autorizado", content: { "application/json": { schema: ErrorSchema } } },
    },
  });
  app.openapi(me, async (c: any) => {
    const tenant = tenantId(c);
    const denied = await requireOwner(c, tenant);
    if (denied) return denied;
    return c.json({ ok: true, tenant }, 200);
  });

  const caixa = createRoute({
    method: "get",
    path: "/api/caixa-do-dia",
    responses: {
      200: { description: "Caixa do dia", content: { "application/json": { schema: z.object({
        data: z.string(), quantidade: z.number().int(), valor_concluido: z.number(),
        por_status: z.array(z.object({ status: z.string(), quantidade: z.number().int() })),
        por_forma_pagamento: z.array(z.object({ forma_pagamento: z.string(), quantidade: z.number().int(), valor: z.number() })),
        comissoes: z.array(z.object({ staff_id: z.number().int(), staff_name: z.string(), comissao: z.number() })),
        vendas_hoje: z.object({ quantidade: z.number().int(), valor: z.number() }),
        proximos: z.array(z.object({ id: z.number().int(), start_time: z.string(), client_name: z.string(), staff_name: z.string(), total_price: z.number() })),
      }) } } },
      401: { description: "Não autorizado", content: { "application/json": { schema: ErrorSchema } } },
    },
  });
  app.openapi(caixa, async (c: any) => {
    const tenant = tenantId(c);
    const denied = await requireOwner(c, tenant);
    if (denied) return denied;
    const today = todayBusiness();
    const nowTime = nowTimeBusiness();
    // Uma passagem pelo dia: totais, status, formas, comissões e próximos
    // saem da mesma lista filtrada pelo tenant da sessão.
    const doDia = await query<{
      id: number; status: string; start_time: string; total_price: number;
      forma_pagamento: string; comissao_valor: number; staff_id: number | null;
      client_name: string; staff_name: string;
    }>(
      `SELECT a.id, a.status, a.start_time, a.total_price, a.forma_pagamento, a.comissao_valor, a.staff_id,
              COALESCE(cl.name, '') as client_name, COALESCE(s.name, '') as staff_name
       FROM appointments a
       LEFT JOIN clients cl ON cl.id = a.client_id AND cl.tenant_id = a.tenant_id
       LEFT JOIN staff s ON s.id = a.staff_id AND s.tenant_id = a.tenant_id
       WHERE a.tenant_id = ? AND a.scheduled_date = ?
       ORDER BY a.start_time ASC`,
      [tenant, today],
    );
    const porStatusMap = new Map<string, number>();
    const porFormaMap = new Map<string, { quantidade: number; valor: number }>();
    const comissaoMap = new Map<number, { staff_name: string; comissao: number }>();
    let valorConcluido = 0;
    for (const a of doDia) {
      porStatusMap.set(a.status, (porStatusMap.get(a.status) || 0) + 1);
      if (a.status === "completed") {
        valorConcluido += a.total_price || 0;
        if (a.forma_pagamento) {
          const cur = porFormaMap.get(a.forma_pagamento) || { quantidade: 0, valor: 0 };
          cur.quantidade += 1;
          cur.valor += a.total_price || 0;
          porFormaMap.set(a.forma_pagamento, cur);
        }
        if (a.staff_id != null) {
          const cur = comissaoMap.get(a.staff_id) || { staff_name: a.staff_name, comissao: 0 };
          cur.comissao += a.comissao_valor || 0;
          cur.staff_name = a.staff_name || cur.staff_name;
          comissaoMap.set(a.staff_id, cur);
        }
      }
    }
    const proximos = doDia
      .filter((a) => (a.status === "booked" || a.status === "confirmed") && a.start_time >= nowTime)
      .slice(0, 3)
      .map((a) => ({
        id: a.id,
        start_time: a.start_time,
        client_name: a.client_name,
        staff_name: a.staff_name,
        total_price: a.total_price,
      }));
    const vendasHoje = await get<{ quantidade: number; valor: number }>(
      `SELECT COUNT(*) as quantidade, COALESCE(SUM(v.preco_unitario * v.quantidade), 0) as valor
       FROM vendas_produtos v JOIN appointments a ON a.id = v.appointment_id AND a.tenant_id = v.tenant_id
       WHERE v.tenant_id = ? AND a.scheduled_date = ?`,
      [tenant, today],
    );
    return c.json({
      data: today,
      quantidade: doDia.length,
      valor_concluido: valorConcluido,
      por_status: [...porStatusMap.entries()].map(([status, quantidade]) => ({ status, quantidade })),
      por_forma_pagamento: [...porFormaMap.entries()].map(([forma_pagamento, v]) => ({
        forma_pagamento, quantidade: v.quantidade, valor: v.valor,
      })),
      comissoes: [...comissaoMap.entries()]
        .map(([staff_id, v]) => ({ staff_id, staff_name: v.staff_name, comissao: v.comissao }))
        .sort((a, b) => b.comissao - a.comissao),
      vendas_hoje: { quantidade: vendasHoje?.quantidade || 0, valor: vendasHoje?.valor || 0 },
      proximos,
    }, 200);
  });
}

export { FORMAS_PAGAMENTO };
