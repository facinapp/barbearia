/**
 * Rotas da fila de WhatsApp MANUAL — fase 3 (correção do Tales, 06/12 20:48).
 *
 * O app NUNCA envia sozinho: a fila é a lista de "toques" do dono. Cada item
 * tem a mensagem pronta e o link wa.me; o dono toca "Enviar no WhatsApp" e
 * o WhatsApp abre no celular dele, pelo número da barbearia, sem custo.
 * Nada de API, template Meta, cron de envio ou credencial — não existe
 * nada disso neste arquivo nem no Worker.
 *
 * GET  /api/lembretes                 a fila do tenant (confirmar + lembretes)
 * POST /api/lembretes/gerar           gera as linhas que faltam para os
 *                                     agendamentos futuros (idempotente)
 * POST /api/lembretes/{id}/enviado    o dono enviou pelo celular — marca o
 *                                     item e confirma o agendamento, quando
 *                                     é uma confirmação
 */
import { createRoute, z } from "@clawnify/app";
import { query, get } from "../db.js";
import { tenantId } from "../lib/tenancy.js";
import { requireOwner } from "../lib/auth.js";
import { getSettings } from "../lib/settings.js";
import {
  listarFila, gerarFilaParaAgendamento, carregarAgendamentoFila,
  marcarFilaEnviada, janelaVencida,
} from "../lib/lembretes.js";

const ErrorSchema = z.object({ error: z.string() }).openapi("LembretesError");

const FilaItemSchema = z.object({
  id: z.number().int(),
  appointment_id: z.number().int(),
  identifier: z.string(),
  client_id: z.number().int(),
  client_name: z.string(),
  client_phone: z.string(),
  tipo: z.string(),
  janela_min: z.number().int().nullable(),
  mensagem: z.string(),
  enviar_apos: z.string(),
  status: z.string(),
  whatsapp_link: z.string(),
  scheduled_date: z.string(),
  start_time: z.string(),
  vencido: z.boolean(),
}).openapi("LembreteFilaItem");

export function registerLembretesRoutes(app: any): void {
  const list = createRoute({
    method: "get",
    path: "/api/lembretes",
    responses: {
      200: { description: "Fila de WhatsApp manual", content: { "application/json": { schema: z.object({
        whatsapp_manual: z.boolean(),
        aviso: z.string(),
        confirmar_hoje: z.array(FilaItemSchema),
        confirmacoes: z.array(FilaItemSchema),
        lembretes: z.array(FilaItemSchema),
        enviados: z.array(FilaItemSchema),
      }) } } },
    },
  });
  app.openapi(list, async (c: any) => {
    const tenant = tenantId(c);
    const denied = await requireOwner(c, tenant);
    if (denied) return denied;
    const agora = new Date();
    const fila = await listarFila(tenant);
    const hoje = `${agora.getFullYear()}-${String(agora.getMonth() + 1).padStart(2, "0")}-${String(agora.getDate()).padStart(2, "0")}`;
    const comVencido = fila.map((f) => ({ ...f, vencido: f.status === "pendente" && janelaVencida(f.enviar_apos, agora) }));
    return c.json({
      whatsapp_manual: true,
      aviso: "O facin.app não envia sozinho: toque em Enviar no WhatsApp e o WhatsApp abre no seu celular, com a mensagem pronta.",
      confirmar_hoje: comVencido.filter((f) => f.tipo === "confirmacao" && f.status === "pendente" && f.scheduled_date === hoje),
      confirmacoes: comVencido.filter((f) => f.tipo === "confirmacao" && f.status === "pendente"),
      lembretes: comVencido.filter((f) => f.tipo === "lembrete" && f.status === "pendente"),
      enviados: comVencido.filter((f) => f.status === "enviado"),
    }, 200);
  });

  const gerar = createRoute({
    method: "post",
    path: "/api/lembretes/gerar",
    responses: {
      200: { description: "Fila gerada", content: { "application/json": { schema: z.object({ ok: z.boolean(), agendamentos: z.number().int(), linhas: z.number().int() }) } } },
    },
  });
  app.openapi(gerar, async (c: any) => {
    const tenant = tenantId(c);
    const denied = await requireOwner(c, tenant);
    if (denied) return denied;
    const settings = await getSettings(tenant);
    const shopName = settings.nome || "Barbearia";
    const hoje = new Date();
    const hojeISO = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, "0")}-${String(hoje.getDate()).padStart(2, "0")}`;
    const proximos = await query<{ id: number }>(
      `SELECT id FROM appointments WHERE tenant_id = ? AND status IN ('booked', 'confirmed') AND scheduled_date >= ?`,
      [tenant, hojeISO],
    );
    let linhas = 0;
    for (const p of proximos) {
      const apt = await carregarAgendamentoFila(tenant, p.id);
      if (!apt) continue;
      linhas = await gerarFilaParaAgendamento(tenant, shopName, apt, settings.lembrete_janelas);
    }
    return c.json({ ok: true, agendamentos: proximos.length, linhas }, 200);
  });

  const enviado = createRoute({
    method: "post",
    path: "/api/lembretes/{id}/enviado",
    request: { params: z.object({ id: z.string() }) },
    responses: {
      200: { description: "Marcado como enviado", content: { "application/json": { schema: z.object({ ok: z.boolean() }) } } },
      404: { description: "Não encontrado", content: { "application/json": { schema: ErrorSchema } } },
    },
  });
  app.openapi(enviado, async (c: any) => {
    const tenant = tenantId(c);
    const denied = await requireOwner(c, tenant);
    if (denied) return denied;
    const { id } = c.req.valid("param");
    const ok = await marcarFilaEnviada(tenant, Number(id));
    if (!ok) return c.json({ error: "Não encontrado" }, 404);
    return c.json({ ok: true }, 200);
  });
}
