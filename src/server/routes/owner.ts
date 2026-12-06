/**
 * Rotas do dono — painel, caixa do dia e login.
 *
 * GET  /api/caixa-do-dia   total de hoje, por status, próximos 3 horários
 * POST /api/owner/login    { pin } -> { token } (exige FACIN_OWNER_PIN + FACIN_JWT_SECRET)
 */
import { createRoute, z } from "@clawnify/app";
import { query, get } from "../db.js";
import { tenantId } from "../lib/tenancy.js";
import { requireOwner, signOwnerToken } from "../lib/auth.js";

const ErrorSchema = z.object({ error: z.string() }).openapi("OwnerError");

export function registerOwnerRoutes(app: any): void {
  const caixa = createRoute({
    method: "get",
    path: "/api/caixa-do-dia",
    responses: {
      200: { description: "Caixa do dia", content: { "application/json": { schema: z.object({
        data: z.string(), quantidade: z.number().int(), valor_concluido: z.number(),
        por_status: z.array(z.object({ status: z.string(), quantidade: z.number().int() })),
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
      "SELECT COUNT(*) as count FROM appointments WHERE tenant_id = ? AND scheduled_date = ?", [tenant, today],
    );
    const done = await get<{ total: number }>(
      "SELECT COALESCE(SUM(total_price), 0) as total FROM appointments WHERE tenant_id = ? AND scheduled_date = ? AND status = 'completed'",
      [tenant, today],
    );
    const byStatus = await query<{ status: string; quantidade: number }>(
      "SELECT status, COUNT(*) as quantidade FROM appointments WHERE tenant_id = ? AND scheduled_date = ? GROUP BY status",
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
    return c.json({
      data: today,
      quantidade: total?.count || 0,
      valor_concluido: done?.total || 0,
      por_status: byStatus,
      proximos: next,
    }, 200);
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
    const pin = c.env?.FACIN_OWNER_PIN as string | undefined;
    const secret = c.env?.FACIN_JWT_SECRET as string | undefined;
    if (!pin || !secret) {
      return c.json({ error: "Login do dono não configurado neste ambiente." }, 503);
    }
    const body = c.req.valid("json");
    if (body.pin !== pin) return c.json({ error: "PIN incorreto." }, 401);
    return c.json({ token: await signOwnerToken(secret, tenant) }, 200);
  });
}
