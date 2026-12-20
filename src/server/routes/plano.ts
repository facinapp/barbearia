/**
 * Plano da barbearia no painel e ativação manual pelo suporte.
 *
 *  - GET /api/plano: estado do plano do PRÓPRIO tenant (atrás do login do
 *    dono pelo guard do index.ts). Nunca devolve preço: os valores ainda são
 *    proposta e nada é cobrado automaticamente.
 *  - POST /api/suporte/plano: ativação manual (grátis/pago), registrada no
 *    D1. Protegida pelo segredo `FACIN_SUPORTE_TOKEN` no header
 *    `x-facin-suporte`; sem o segredo configurado, a rota fica desligada.
 *    Não há gateway, Pix automático nem webhook.
 */
import { createRoute, z } from "@clawnify/app";
import { get } from "../db.js";
import { tenantId, DEFAULT_TENANT } from "../lib/tenancy.js";
import { getSettings } from "../lib/settings.js";
import { ativarPlano, estadoDoPlano } from "../lib/plano.js";
import { CARENCIA_HORAS, TETO_GRATIS_MES } from "../lib/plano-config.js";
import { esquecerPlano, linkDeUpgrade, thelinkpaysLigado } from "../lib/thelinkpays.js";
import { waMeLink } from "../../shared/mensagens.ts";

const ErrorSchema = z.object({ error: z.string() });

const PlanoSchema = z.object({
  plano: z.enum(["gratis", "pago"]),
  estado: z.enum(["pago", "livre", "perto_do_teto", "carencia", "pausado"]),
  mes: z.string(),
  reinicia_em: z.string(),
  uso: z.number().int(),
  teto: z.number().int().nullable(),
  restante: z.number().int().nullable(),
  carencia: z.object({ inicio: z.string(), fim: z.string(), horas_restantes: z.number().int() }).nullable(),
  carencia_horas: z.number().int(),
  teto_gratis: z.number().int(),
  pode_criar_agendamento: z.boolean(),
  recursos: z.object({ planilha_do_dia: z.boolean(), venda_produtos: z.boolean(), sem_marca_facin: z.boolean() }),
  acessos_painel: z.number().int(),
  unidades: z.number().int(),
  ativado_em: z.string(),
  suporte_link: z.string().nullable(),
  upgrade_disponivel: z.boolean().openapi({ description: "true quando o plano pago pode ser assinado pelo thelinkpays." }),
}).openapi("Plano");

/** Comparação em tempo constante para o segredo do suporte. */
function segredoConfere(esperado: string, recebido: string): boolean {
  const a = new TextEncoder().encode(esperado);
  const b = new TextEncoder().encode(recebido);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function registerPlanoRoutes(app: any) {
  const ler = createRoute({
    method: "get",
    path: "/api/plano",
    responses: {
      200: { description: "Plano, uso do mês e estado", content: { "application/json": { schema: z.object({ plano: PlanoSchema }) } } },
    },
  });
  app.openapi(ler, async (c: any) => {
    const tenant = tenantId(c);
    // Volta do thelinkpays: esquece a resposta guardada e lê o plano de novo.
    if (c.req.query("atualizar") === "1") esquecerPlano(tenant);
    const estado = await estadoDoPlano(tenant);
    const suporte = (c.env?.FACIN_SUPORTE_WHATSAPP as string) || "";
    let suporteLink: string | null = null;
    if (suporte) {
      const settings = await getSettings(tenant);
      const nome = settings.nome || "minha barbearia";
      suporteLink = waMeLink(suporte, `Olá! Quero conversar sobre o plano pago da ${nome} (barbearia.facin.app, conta ${tenant}).`) || null;
    }
    return c.json({
      plano: {
        ...estado,
        carencia_horas: CARENCIA_HORAS,
        teto_gratis: estado.teto ?? TETO_GRATIS_MES,
        suporte_link: suporteLink,
        upgrade_disponivel: thelinkpaysLigado() && estado.plano === "gratis",
      },
    }, 200);
  });

  const upgrade = createRoute({
    method: "post",
    path: "/api/plano/upgrade",
    responses: {
      200: { description: "Link de uso único (30 min) para assinar o plano pago no thelinkpays", content: { "application/json": { schema: z.object({ url: z.string() }) } } },
      502: { description: "O thelinkpays não respondeu", content: { "application/json": { schema: ErrorSchema } } },
      503: { description: "Assinatura pelo thelinkpays desligada neste ambiente", content: { "application/json": { schema: ErrorSchema } } },
    },
  });
  app.openapi(upgrade, async (c: any) => {
    if (!thelinkpaysLigado()) {
      return c.json({ error: "A assinatura do plano pago ainda não está ligada. Fale com o suporte do facin." }, 503);
    }
    const tenant = tenantId(c);
    const origem = new URL(c.req.url).origin;
    const volta = `${origem}/plano?upgrade=voltou&tenant=${encodeURIComponent(tenant)}`;
    try {
      const url = await linkDeUpgrade(tenant, volta);
      if (!url) throw new Error("sem link");
      return c.json({ url }, 200);
    } catch (err) {
      const e = err as { status?: number; code?: string };
      console.error("thelinkpays: link de upgrade falhou", e.status ?? 0, e.code ?? "");
      return c.json({ error: "Não consegui abrir a assinatura agora. Tente de novo em alguns minutos." }, 502);
    }
  });

  const ativar = createRoute({
    method: "post",
    path: "/api/suporte/plano",
    request: {
      body: { content: { "application/json": { schema: z.object({
        plano: z.enum(["gratis", "pago"]),
        ativado_por: z.string().min(1).max(80).openapi({ description: "Quem ativou (nome de quem atendeu no suporte)." }),
        observacao: z.string().max(280).optional(),
        usuarios_extras: z.number().int().min(0).max(50).optional(),
        unidades_extras: z.number().int().min(0).max(20).optional(),
      }) } } },
    },
    responses: {
      200: { description: "Plano atualizado", content: { "application/json": { schema: z.object({ plano: PlanoSchema }) } } },
      401: { description: "Segredo do suporte inválido", content: { "application/json": { schema: ErrorSchema } } },
      404: { description: "Barbearia não encontrada", content: { "application/json": { schema: ErrorSchema } } },
      503: { description: "Ativação manual desligada neste ambiente", content: { "application/json": { schema: ErrorSchema } } },
    },
  });
  app.openapi(ativar, async (c: any) => {
    const esperado = (c.env?.FACIN_SUPORTE_TOKEN as string) || "";
    if (!esperado) {
      return c.json({ error: "A ativação manual do plano não está ligada neste ambiente." }, 503);
    }
    const recebido = c.req.header("x-facin-suporte") || "";
    if (!segredoConfere(esperado, recebido)) {
      return c.json({ error: "Acesso do suporte inválido." }, 401);
    }
    const tenant = tenantId(c);
    // O piloto e o tenant do deploy existem sem linha em `tenants`.
    const doDeploy = tenant === DEFAULT_TENANT || tenant === c.env?.FACIN_TENANT_ID;
    const existe = doDeploy || await get<{ tenant_id: string }>("SELECT tenant_id FROM tenants WHERE tenant_id = ?", [tenant]);
    if (!existe) return c.json({ error: "Barbearia não encontrada." }, 404);
    const body = c.req.valid("json");
    await ativarPlano(tenant, body);
    const estado = await estadoDoPlano(tenant);
    return c.json({
      plano: {
        ...estado, carencia_horas: CARENCIA_HORAS, teto_gratis: estado.teto ?? TETO_GRATIS_MES,
        suporte_link: null, upgrade_disponivel: thelinkpaysLigado() && estado.plano === "gratis",
      },
    }, 200);
  });
}
