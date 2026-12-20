/**
 * Rotas de Mensagens — disparo por WhatsApp, manual, via wa.me.
 *
 * O app NUNCA envia sozinho: a mensagem fica salva com a lista de clientes e,
 * na hora, o dono toca "Enviar no WhatsApp" — o WhatsApp abre no celular
 * dele, com a mensagem pronta, pelo número da própria barbearia.
 *
 * GET    /api/mensagens                              lista com os envios
 * POST   /api/mensagens                              { mensagem, agendar_para?, client_ids? }
 * POST   /api/mensagens/{id}/envios/{envioId}/enviado  marca um envio como enviado
 * DELETE /api/mensagens/{id}                         apaga a mensagem e os envios
 */
import { createRoute, z } from "@clawnify/app";
import { query, get, run } from "../db.js";
import { tenantId } from "../lib/tenancy.js";
import { digitsOnly } from "../../shared/format.ts";

const ErrorSchema = z.object({ error: z.string() }).openapi("MensagensError");

const EnvioSchema = z.object({
  id: z.number().int(),
  client_id: z.number().int(),
  client_name: z.string(),
  client_phone: z.string(),
  status: z.string(),
  enviado_em: z.string(),
}).openapi("MensagemEnvio");

const MensagemSchema = z.object({
  id: z.number().int(),
  mensagem: z.string(),
  agendar_para: z.string(),
  status: z.string(),
  created_at: z.string(),
  envios: z.array(EnvioSchema),
}).openapi("MensagemAgendada");

type EnvioRow = {
  id: number; client_id: number; client_name: string; client_phone: string;
  status: string; enviado_em: string;
};

async function listMensagens(tenant: string) {
  const rows = await query<Record<string, unknown>>(
    "SELECT * FROM mensagens_agendadas WHERE tenant_id = ? ORDER BY created_at DESC, id DESC",
    [tenant],
  );
  const mensagens = [];
  for (const row of rows) {
    const envios = await query<EnvioRow>(
      `SELECT e.id, e.client_id, c.name as client_name, c.phone as client_phone,
              e.status, e.enviado_em
       FROM mensagem_envios e
       LEFT JOIN clients c ON c.id = e.client_id AND c.tenant_id = e.tenant_id
       WHERE e.tenant_id = ? AND e.mensagem_id = ?
       ORDER BY c.name ASC`,
      [tenant, row.id],
    );
    mensagens.push({ ...row, envios });
  }
  return mensagens;
}

export function registerMensagensRoutes(app: any): void {
  const list = createRoute({
    method: "get",
    path: "/api/mensagens",
    responses: {
      200: { description: "Mensagens com os envios", content: { "application/json": { schema: z.object({ mensagens: z.array(MensagemSchema) }) } } },
    },
  });
  app.openapi(list, async (c: any) => {
    return c.json({ mensagens: await listMensagens(tenantId(c)) }, 200);
  });

  const create = createRoute({
    method: "post",
    path: "/api/mensagens",
    request: { body: { content: { "application/json": { schema: z.object({
      mensagem: z.string(),
      agendar_para: z.string().optional(),
      client_ids: z.array(z.number().int()).optional(),
    }) } } } },
    responses: {
      201: { description: "Mensagem criada", content: { "application/json": { schema: z.object({ mensagem: MensagemSchema }) } } },
      400: { description: "Mensagem ou destinatários inválidos", content: { "application/json": { schema: ErrorSchema } } },
    },
  });
  app.openapi(create, async (c: any) => {
    const tenant = tenantId(c);
    const body = c.req.valid("json");
    const mensagem = (body.mensagem || "").trim();
    if (!mensagem) return c.json({ error: "Escreva a mensagem antes de salvar." }, 400);

    // Destinatários: os marcados, ou todos os clientes do tenant com WhatsApp.
    let recipients: { id: number; phone: string }[];
    if (body.client_ids && body.client_ids.length > 0) {
      const placeholders = body.client_ids.map(() => "?").join(",");
      recipients = await query<{ id: number; phone: string }>(
        `SELECT id, phone FROM clients WHERE tenant_id = ? AND id IN (${placeholders})`,
        [tenant, ...body.client_ids],
      );
    } else {
      recipients = await query<{ id: number; phone: string }>(
        "SELECT id, phone FROM clients WHERE tenant_id = ? ORDER BY name ASC", [tenant],
      );
    }
    // Só quem tem telefone válido (DDD + 8 ou 9 dígitos) recebe o wa.me.
    recipients = recipients.filter((r) => {
      const d = digitsOnly(r.phone || "");
      return d.length === 10 || d.length === 11;
    });
    if (recipients.length === 0) {
      return c.json({ error: "Nenhum cliente com WhatsApp válido para receber." }, 400);
    }

    const result = await run(
      "INSERT INTO mensagens_agendadas (tenant_id, mensagem, agendar_para) VALUES (?, ?, ?)",
      [tenant, mensagem, body.agendar_para || ""],
    );
    const mensagemId = result.lastInsertRowid;
    for (const r of recipients) {
      await run(
        "INSERT INTO mensagem_envios (tenant_id, mensagem_id, client_id) VALUES (?, ?, ?)",
        [tenant, mensagemId, r.id],
      );
    }
    const created = (await listMensagens(tenant)).find((m: any) => m.id === mensagemId);
    return c.json({ mensagem: created }, 201);
  });

  const markSent = createRoute({
    method: "post",
    path: "/api/mensagens/{id}/envios/{envioId}/enviado",
    request: { params: z.object({ id: z.string(), envioId: z.string() }) },
    responses: {
      200: { description: "Envio marcado como enviado", content: { "application/json": { schema: z.object({ ok: z.boolean() }) } } },
      404: { description: "Não encontrado", content: { "application/json": { schema: ErrorSchema } } },
    },
  });
  app.openapi(markSent, async (c: any) => {
    const tenant = tenantId(c);
    const { id, envioId } = c.req.valid("param");
    const envio = await get<{ id: number; mensagem_id: number }>(
      "SELECT id, mensagem_id FROM mensagem_envios WHERE id = ? AND mensagem_id = ? AND tenant_id = ?",
      [envioId, id, tenant],
    );
    if (!envio) return c.json({ error: "Não encontrado" }, 404);
    await run(
      "UPDATE mensagem_envios SET status = 'enviado', enviado_em = datetime('now') WHERE id = ? AND tenant_id = ?",
      [envioId, tenant],
    );
    const pending = await get<{ count: number }>(
      "SELECT COUNT(*) as count FROM mensagem_envios WHERE mensagem_id = ? AND tenant_id = ? AND status != 'enviado'",
      [id, tenant],
    );
    if ((pending?.count ?? 0) === 0) {
      await run(
        "UPDATE mensagens_agendadas SET status = 'enviado' WHERE id = ? AND tenant_id = ?",
        [id, tenant],
      );
    }
    return c.json({ ok: true }, 200);
  });

  const remove = createRoute({
    method: "delete",
    path: "/api/mensagens/{id}",
    request: { params: z.object({ id: z.string() }) },
    responses: {
      200: { description: "Mensagem apagada", content: { "application/json": { schema: z.object({ ok: z.boolean() }) } } },
      404: { description: "Não encontrado", content: { "application/json": { schema: ErrorSchema } } },
    },
  });
  app.openapi(remove, async (c: any) => {
    const tenant = tenantId(c);
    const { id } = c.req.valid("param");
    const row = await get<{ id: number }>(
      "SELECT id FROM mensagens_agendadas WHERE id = ? AND tenant_id = ?", [id, tenant],
    );
    if (!row) return c.json({ error: "Não encontrado" }, 404);
    await run("DELETE FROM mensagem_envios WHERE mensagem_id = ? AND tenant_id = ?", [id, tenant]);
    await run("DELETE FROM mensagens_agendadas WHERE id = ? AND tenant_id = ?", [id, tenant]);
    return c.json({ ok: true }, 200);
  });
}
