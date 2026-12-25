/**
 * Rotas de retenção — fase 3.
 *
 * GET  /api/retencao/retorno          "Hora de voltar": clientes sem visita
 *                                     concluída há X dias (configurável),
 *                                     com mensagem pronta via wa.me
 * POST /api/appointments/{id}/sinal-confirmado   dono confirma que o sinal
 *                                     via Pix chegou (marcação manual — sem
 *                                     webhook de Pix nesta fase)
 * POST /api/appointments/{id}/vendas  vende produtos no atendimento: baixa
 *                                     de estoque, soma no caixa. Estoque
 *                                     nunca fica negativo.
 * POST /api/appointments/{id}/cortesia-clube  dono aplica a cortesia do
 *                                     clube no agendamento (valor 0). A
 *                                     agenda aberta nunca aplica sozinha:
 *                                     só o dono confere quem é o assinante.
 * GET  /api/clients/{id}/clube        uso do clube no mês do cliente
 * POST /api/clients/{id}/clube-pagamento  registra o pagamento mensal do
 *                                     clube à mão (sem cobrança automática)
 */
import { createRoute, z } from "@clawnify/app";
import { query, get, run } from "../db.js";
import { tenantId } from "../lib/tenancy.js";
import { requireOwner } from "../lib/auth.js";
import { getSettings } from "../lib/settings.js";
import { listarRetorno, clubeStatus, mesDe, arredondarCentavos } from "../lib/retencao.js";
import { retornoMessage, waMeLink } from "../../shared/mensagens.ts";
import { todayBusiness } from "../../shared/business-time.ts";
import { temRecurso, MENSAGENS_PLANO } from "../lib/plano.js";

const ErrorSchema = z.object({ error: z.string() }).openapi("RetencaoError");
const FORMAS = ["pix", "dinheiro", "cartao"] as const;

function hojeISO(): string {
  return todayBusiness();
}

export function registerRetencaoRoutes(app: any): void {
  const retorno = createRoute({
    method: "get",
    path: "/api/retencao/retorno",
    responses: {
      200: { description: "Hora de voltar", content: { "application/json": { schema: z.object({
        retorno_dias: z.number().int(),
        clientes: z.array(z.object({
          client_id: z.number().int(), client_name: z.string(), client_phone: z.string(),
          ultima_visita: z.string(), dias_sem_visita: z.number().int(),
          mensagem: z.string(), whatsapp_link: z.string(),
        })),
      }) } } },
    },
  });
  app.openapi(retorno, async (c: any) => {
    const tenant = tenantId(c);
    const denied = await requireOwner(c, tenant);
    if (denied) return denied;
    const settings = await getSettings(tenant);
    const shopName = settings.nome || "Barbearia";
    const lista = await listarRetorno(tenant, settings.retorno_dias, hojeISO());
    return c.json({
      retorno_dias: settings.retorno_dias,
      clientes: lista.map((r) => {
        const mensagem = retornoMessage({ shopName, clientName: r.client_name, diasSemVisita: r.dias_sem_visita });
        return { ...r, mensagem, whatsapp_link: waMeLink(r.client_phone, mensagem) };
      }),
    }, 200);
  });

  const sinalConfirmado = createRoute({
    method: "post",
    path: "/api/appointments/{id}/sinal-confirmado",
    request: { params: z.object({ id: z.string() }) },
    responses: {
      200: { description: "Sinal confirmado", content: { "application/json": { schema: z.object({ ok: z.boolean(), sinal_status: z.string() }) } } },
      400: { description: "Sem sinal a confirmar", content: { "application/json": { schema: ErrorSchema } } },
      404: { description: "Não encontrado", content: { "application/json": { schema: ErrorSchema } } },
    },
  });
  app.openapi(sinalConfirmado, async (c: any) => {
    const tenant = tenantId(c);
    const denied = await requireOwner(c, tenant);
    if (denied) return denied;
    const { id } = c.req.valid("param");
    const apt = await get<{ id: number; sinal_status: string; sinal_valor: number }>(
      "SELECT id, sinal_status, sinal_valor FROM appointments WHERE id = ? AND tenant_id = ?",
      [id, tenant],
    );
    if (!apt) return c.json({ error: "Não encontrado" }, 404);
    if (apt.sinal_status !== "aguardando" || !(apt.sinal_valor > 0)) {
      return c.json({ error: "Este agendamento não tem sinal aguardando confirmação." }, 400);
    }
    await run(
      "UPDATE appointments SET sinal_status = 'confirmado', updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
      [id, tenant],
    );
    return c.json({ ok: true, sinal_status: "confirmado" }, 200);
  });

  const vender = createRoute({
    method: "post",
    path: "/api/appointments/{id}/vendas",
    request: {
      params: z.object({ id: z.string() }),
      body: { content: { "application/json": { schema: z.object({
        produto_id: z.number().int(),
        quantidade: z.number().int().min(1).max(100),
        forma_pagamento: z.enum(FORMAS),
      }) } } },
    },
    responses: {
      201: { description: "Venda registrada", content: { "application/json": { schema: z.object({
        venda: z.object({
          id: z.number().int(), produto_id: z.number().int(), produto_nome: z.string(),
          quantidade: z.number().int(), preco_unitario: z.number(), total: z.number(),
          forma_pagamento: z.string(), estoque_restante: z.number().int(),
        }),
      }) } } },
      400: { description: "Estoque insuficiente", content: { "application/json": { schema: ErrorSchema } } },
      402: { description: "Venda de produtos é do plano pago", content: { "application/json": { schema: z.object({ error: z.string(), codigo: z.string() }) } } },
      404: { description: "Não encontrado", content: { "application/json": { schema: ErrorSchema } } },
    },
  });
  app.openapi(vender, async (c: any) => {
    const tenant = tenantId(c);
    const denied = await requireOwner(c, tenant);
    if (denied) return denied;
    if (!(await temRecurso(tenant, "venda_produtos"))) {
      return c.json({ error: MENSAGENS_PLANO.recursoPago, codigo: "recurso_do_plano_pago" }, 402);
    }
    const { id } = c.req.valid("param");
    const body = c.req.valid("json");
    const apt = await get<{ id: number }>(
      "SELECT id FROM appointments WHERE id = ? AND tenant_id = ?", [id, tenant],
    );
    if (!apt) return c.json({ error: "Não encontrado" }, 404);
    const produto = await get<{ id: number; name: string; price: number; stock: number }>(
      "SELECT id, name, price, stock FROM products WHERE id = ? AND tenant_id = ?", [body.produto_id, tenant],
    );
    if (!produto) return c.json({ error: "Produto não encontrado." }, 404);
    // Estoque nunca fica negativo: a venda acima do estoque é rejeitada.
    if (produto.stock < body.quantidade) {
      return c.json({ error: `Só há ${produto.stock} em estoque: a venda foi recusada para o estoque não ficar negativo.` }, 400);
    }
    const result = await run(
      "INSERT INTO vendas_produtos (tenant_id, appointment_id, product_id, quantidade, preco_unitario, forma_pagamento) VALUES (?, ?, ?, ?, ?, ?)",
      [tenant, id, produto.id, body.quantidade, produto.price, body.forma_pagamento],
    );
    await run(
      "UPDATE products SET stock = stock - ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
      [body.quantidade, produto.id, tenant],
    );
    const total = arredondarCentavos(produto.price * body.quantidade);
    return c.json({
      venda: {
        id: Number(result.lastInsertRowid), produto_id: produto.id, produto_nome: produto.name,
        quantidade: body.quantidade, preco_unitario: produto.price, total,
        forma_pagamento: body.forma_pagamento, estoque_restante: produto.stock - body.quantidade,
      },
    }, 201);
  });

  const cortesiaClube = createRoute({
    method: "post",
    path: "/api/appointments/{id}/cortesia-clube",
    request: { params: z.object({ id: z.string() }) },
    responses: {
      200: { description: "Cortesia aplicada", content: { "application/json": { schema: z.object({ ok: z.boolean(), total_price: z.number() }) } } },
      400: { description: "Sem cortesia disponível", content: { "application/json": { schema: ErrorSchema } } },
      404: { description: "Não encontrado", content: { "application/json": { schema: ErrorSchema } } },
    },
  });
  app.openapi(cortesiaClube, async (c: any) => {
    const tenant = tenantId(c);
    const denied = await requireOwner(c, tenant);
    if (denied) return denied;
    const { id } = c.req.valid("param");
    const apt = await get<{ id: number; client_id: number; status: string; scheduled_date: string; clube_cortesia: number; sinal_status: string }>(
      "SELECT id, client_id, status, scheduled_date, clube_cortesia, sinal_status FROM appointments WHERE id = ? AND tenant_id = ?",
      [id, tenant],
    );
    if (!apt) return c.json({ error: "Não encontrado" }, 404);
    if (apt.clube_cortesia === 1) return c.json({ ok: true, total_price: 0 }, 200);
    if (apt.status === "completed" || apt.status === "cancelled") {
      return c.json({ error: "A cortesia vale só para agendamento em aberto." }, 400);
    }
    const client = await get<{ id: number; assinante_clube: number }>(
      "SELECT id, assinante_clube FROM clients WHERE id = ? AND tenant_id = ?", [apt.client_id, tenant],
    );
    if (!client) return c.json({ error: "Cliente não encontrado." }, 404);
    const settings = await getSettings(tenant);
    const mes = mesDe(apt.scheduled_date);
    const status = await clubeStatus(tenant, settings, client, mes);
    // Conta também as cortesias já aplicadas em agendamentos em aberto do
    // mesmo mês, para não passar dos cortes inclusos antes de concluir.
    const abertas = await get<{ n: number }>(
      `SELECT COUNT(*) as n FROM appointments
       WHERE tenant_id = ? AND client_id = ? AND clube_cortesia = 1 AND status NOT IN ('completed', 'cancelled')
         AND substr(scheduled_date, 1, 7) = ? AND id != ?`,
      [tenant, client.id, mes, apt.id],
    );
    if (!status.cortesiaDisponivel || status.restantes - (abertas?.n ?? 0) <= 0) {
      return c.json({ error: "Este cliente não tem cortesia do clube disponível neste mês." }, 400);
    }
    // Sinal ainda não pago deixa de ser cobrado: o atendimento passa a valer 0.
    const limpaSinal = apt.sinal_status === "aguardando";
    await run(
      `UPDATE appointments SET total_price = 0, clube_cortesia = 1${limpaSinal ? ", sinal_valor = 0, sinal_status = '', sinal_pix = ''" : ""},
         updated_at = datetime('now') WHERE id = ? AND tenant_id = ?`,
      [apt.id, tenant],
    );
    return c.json({ ok: true, total_price: 0 }, 200);
  });

  const clubeUso = createRoute({
    method: "get",
    path: "/api/clients/{id}/clube",
    request: { params: z.object({ id: z.string() }) },
    responses: {
      200: { description: "Uso do clube no mês", content: { "application/json": { schema: z.object({
        assinante: z.boolean(), ativo: z.boolean(), inclusos: z.number().int(),
        usados: z.number().int(), restantes: z.number().int(),
        clube_nome: z.string(), clube_preco: z.number(),
      }) } } },
      404: { description: "Não encontrado", content: { "application/json": { schema: ErrorSchema } } },
    },
  });
  app.openapi(clubeUso, async (c: any) => {
    const tenant = tenantId(c);
    const denied = await requireOwner(c, tenant);
    if (denied) return denied;
    const { id } = c.req.valid("param");
    const client = await get<{ id: number; assinante_clube: number }>(
      "SELECT id, assinante_clube FROM clients WHERE id = ? AND tenant_id = ?", [id, tenant],
    );
    if (!client) return c.json({ error: "Não encontrado" }, 404);
    const settings = await getSettings(tenant);
    const status = await clubeStatus(tenant, settings, client, mesDe(hojeISO()));
    return c.json({
      assinante: status.assinante, ativo: status.ativo, inclusos: status.inclusos,
      usados: status.usados, restantes: status.restantes,
      clube_nome: settings.clube_nome, clube_preco: settings.clube_preco,
    }, 200);
  });

  const clubePagamento = createRoute({
    method: "post",
    path: "/api/clients/{id}/clube-pagamento",
    request: {
      params: z.object({ id: z.string() }),
      body: { content: { "application/json": { schema: z.object({
        mes: z.string().regex(/^\d{4}-\d{2}$/).optional(),
        valor: z.number().min(0).optional(),
        forma_pagamento: z.enum(FORMAS),
      }) } } },
    },
    responses: {
      201: { description: "Pagamento registrado", content: { "application/json": { schema: z.object({ ok: z.boolean(), mes: z.string(), valor: z.number() }) } } },
      404: { description: "Não encontrado", content: { "application/json": { schema: ErrorSchema } } },
    },
  });
  app.openapi(clubePagamento, async (c: any) => {
    const tenant = tenantId(c);
    const denied = await requireOwner(c, tenant);
    if (denied) return denied;
    const { id } = c.req.valid("param");
    const body = c.req.valid("json");
    const client = await get<{ id: number }>(
      "SELECT id FROM clients WHERE id = ? AND tenant_id = ?", [id, tenant],
    );
    if (!client) return c.json({ error: "Não encontrado" }, 404);
    const settings = await getSettings(tenant);
    const mes = body.mes ?? mesDe(hojeISO());
    const valor = body.valor ?? settings.clube_preco;
    await run(
      "INSERT INTO clube_pagamentos (tenant_id, client_id, mes, valor, forma_pagamento) VALUES (?, ?, ?, ?, ?)",
      [tenant, id, mes, valor, body.forma_pagamento],
    );
    return c.json({ ok: true, mes, valor }, 201);
  });
}
