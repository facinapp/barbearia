/**
 * Rotas do dono — painel, caixa do dia e login.
 *
 * GET  /api/owner/status   { configurado, fonte } — público, sem token.
 *                           Diz à tela de login se o dono já tem PIN
 *                           ("env" ou "d1") ou se é a primeira entrada.
 * POST /api/owner/setup    { pin } -> { token } — cria o PIN UMA vez,
 *                           quando nada está configurado. O PIN é guardado
 *                           só como hash e o segredo JWT é gerado aqui.
 * POST /api/owner/login    { pin } -> { token } (PIN do ambiente ou do D1)
 * GET  /api/owner/me       { ok, tenant } — confere se o token vale
 * GET  /api/caixa-do-dia   total de hoje, por status, por forma de
 *                           pagamento, comissões do dia e próximos 3 horários
 */
import { createRoute, z } from "@clawnify/app";
import { query, get } from "../db.js";
import { tenantId } from "../lib/tenancy.js";
import {
  requireOwner, signOwnerToken, resolveOwnerSecret, verifyOwnerPin,
  ownerAuthSource, createOwnerAuth, isValidPin, getOwnerAuth,
} from "../lib/auth.js";

const ErrorSchema = z.object({ error: z.string() }).openapi("OwnerError");

const FORMAS_PAGAMENTO = ["pix", "dinheiro", "cartao"] as const;

export function registerOwnerRoutes(app: any): void {
  const status = createRoute({
    method: "get",
    path: "/api/owner/status",
    responses: {
      200: { description: "Status da auth do dono", content: { "application/json": { schema: z.object({
        configurado: z.boolean(),
        fonte: z.enum(["env", "d1"]).nullable(),
        /** true quando o login por PIN vale neste tenant; contas de e-mail/
         * Google/Access têm owner_auth com pin_hash vazio e entram pela
         * landing, não pela tela de PIN. */
        pin: z.boolean(),
      }) } } },
    },
  });
  app.openapi(status, async (c: any) => {
    const source = await ownerAuthSource(c, tenantId(c));
    const envPin = typeof c.env?.FACIN_OWNER_PIN === "string" && (c.env.FACIN_OWNER_PIN as string).length > 0;
    const row = source === "d1" ? await getOwnerAuth(tenantId(c)) : null;
    const pin = envPin || (row ? row.pin_hash.length > 0 : false);
    return c.json({ configurado: source !== null, fonte: source, pin }, 200);
  });

  const setup = createRoute({
    method: "post",
    path: "/api/owner/setup",
    request: { body: { content: { "application/json": { schema: z.object({ pin: z.string(), confirmar_pin: z.string().optional() }) } } } },
    responses: {
      201: { description: "PIN criado, dono já entra logado", content: { "application/json": { schema: z.object({ token: z.string() }) } } },
      400: { description: "PIN inválido", content: { "application/json": { schema: ErrorSchema } } },
      409: { description: "PIN já existe", content: { "application/json": { schema: ErrorSchema } } },
    },
  });
  app.openapi(setup, async (c: any) => {
    const tenant = tenantId(c);
    const source = await ownerAuthSource(c, tenant);
    if (source !== null) {
      return c.json({ error: "O acesso do dono já está configurado — faça login com o PIN." }, 409);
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
    if (!(await verifyOwnerPin(c, tenant, body.pin))) {
      return c.json({ error: "PIN incorreto." }, 401);
    }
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
    const today = new Date().toISOString().split("T")[0];
    const now = new Date();
    const nowTime = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    const total = await get<{ count: number }>(
      "SELECT COUNT(*) as count FROM appointments WHERE tenant_id = ? AND scheduled_date = ?",
      [tenant, today],
    );
    const done = await get<{ total: number }>(
      "SELECT COALESCE(SUM(total_price), 0) as total FROM appointments WHERE tenant_id = ? AND scheduled_date = ? AND status = 'completed'",
      [tenant, today],
    );
    const byStatus = await query<{ status: string; quantidade: number }>(
      "SELECT status, COUNT(*) as quantidade FROM appointments WHERE tenant_id = ? AND scheduled_date = ? GROUP BY status",
      [tenant, today],
    );
    const byForma = await query<{ forma_pagamento: string; quantidade: number; valor: number }>(
      `SELECT forma_pagamento, COUNT(*) as quantidade, COALESCE(SUM(total_price), 0) as valor
       FROM appointments
       WHERE tenant_id = ? AND scheduled_date = ? AND status = 'completed' AND forma_pagamento != ''
       GROUP BY forma_pagamento`,
      [tenant, today],
    );
    const comissoes = await query<{ staff_id: number; staff_name: string; comissao: number }>(
      `SELECT a.staff_id, COALESCE(s.name, '') as staff_name, COALESCE(SUM(a.comissao_valor), 0) as comissao
       FROM appointments a LEFT JOIN staff s ON s.id = a.staff_id
       WHERE a.tenant_id = ? AND a.scheduled_date = ? AND a.status = 'completed' AND a.staff_id IS NOT NULL
       GROUP BY a.staff_id ORDER BY comissao DESC`,
      [tenant, today],
    );
    const next = await query<Record<string, unknown>>(
      `SELECT a.id, a.start_time, cl.name as client_name, COALESCE(s.name, '') as staff_name, a.total_price
       FROM appointments a
       LEFT JOIN clients cl ON cl.id = a.client_id
       LEFT JOIN staff s ON s.id = a.staff_id
       WHERE a.tenant_id = ? AND a.scheduled_date = ? AND a.status IN ('booked', 'confirmed') AND a.start_time >= ?
       ORDER BY a.start_time ASC LIMIT 3`,
      [tenant, today, nowTime],
    );
    const vendasHoje = await get<{ quantidade: number; valor: number }>(
      `SELECT COUNT(*) as quantidade, COALESCE(SUM(v.preco_unitario * v.quantidade), 0) as valor
       FROM vendas_produtos v JOIN appointments a ON a.id = v.appointment_id
       WHERE v.tenant_id = ? AND a.scheduled_date = ?`,
      [tenant, today],
    );
    return c.json({
      data: today,
      quantidade: total?.count || 0,
      valor_concluido: done?.total || 0,
      por_status: byStatus,
      por_forma_pagamento: byForma,
      comissoes,
      vendas_hoje: { quantidade: vendasHoje?.quantidade || 0, valor: vendasHoje?.valor || 0 },
      proximos: next,
    }, 200);
  });
}

export { FORMAS_PAGAMENTO };
