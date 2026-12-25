/**
 * Configurações da barbearia — dono apenas.
 *
 * GET    /api/settings                 configurações do tenant (ou padrões)
 * PUT    /api/settings                 salva nome, WhatsApp, endereço,
 *                                       antecedência, intervalo e horários
 * GET    /api/settings/folgas          folgas fixas (por profissional)
 * POST   /api/settings/folgas          { staff_id, dia_semana } (0 = domingo)
 * DELETE /api/settings/folgas/{id}     remove uma folga
 * GET    /api/public/loja              dados da loja para a /agendar
 *                                       (nome, WhatsApp, endereço, horários)
 */
import { createRoute, z } from "@clawnify/app";
import { query, get, run } from "../db.js";
import { tenantId } from "../lib/tenancy.js";
import { requireOwner } from "../lib/auth.js";
import {
  getSettings, saveSettings, parseHorarios, defaultHorarios,
  parseLembreteJanelas, parseSinalTipo, chavePixValida,
  type Settings,
} from "../lib/settings.js";
import { digitsOnly } from "../../shared/format.ts";
import { estadoDoPlano } from "../lib/plano.js";
import { DEFAULT_TENANT } from "../lib/tenancy.js";

const ErrorSchema = z.object({ error: z.string() }).openapi("SettingsError");

const DiaHorarioSchema = z.object({
  aberto: z.boolean(),
  inicio: z.string().regex(/^\d{2}:\d{2}$/),
  fim: z.string().regex(/^\d{2}:\d{2}$/),
});

const HorariosSchema = z.object({
  "0": DiaHorarioSchema, "1": DiaHorarioSchema, "2": DiaHorarioSchema,
  "3": DiaHorarioSchema, "4": DiaHorarioSchema, "5": DiaHorarioSchema,
  "6": DiaHorarioSchema,
});

const SettingsSchema = z.object({
  nome: z.string(),
  whatsapp: z.string(),
  endereco: z.string(),
  antecedencia_minima_min: z.number().int(),
  intervalo_min: z.number().int(),
  horarios: HorariosSchema,
  lembrete_janelas: z.array(z.number().int()),
  retorno_dias: z.number().int(),
  sinal_tipo: z.enum(["nenhum", "fixo", "percentual"]),
  sinal_valor: z.number(),
  clube_nome: z.string(),
  clube_preco: z.number(),
  clube_cortes_mes: z.number().int(),
  clube_ativo: z.boolean(),
  pix_chave: z.string(),
  pix_nome: z.string(),
  pix_cidade: z.string(),
}).openapi("Settings");

const FolgaSchema = z.object({
  id: z.number().int(),
  staff_id: z.number().int(),
  staff_name: z.string(),
  dia_semana: z.number().int(),
}).openapi("Folga");

export function registerSettingsRoutes(app: any): void {
  const getOne = createRoute({
    method: "get",
    path: "/api/settings",
    responses: {
      200: { description: "Configurações", content: { "application/json": { schema: z.object({ settings: SettingsSchema }) } } },
      401: { description: "Não autorizado", content: { "application/json": { schema: ErrorSchema } } },
    },
  });
  app.openapi(getOne, async (c: any) => {
    const tenant = tenantId(c);
    const denied = await requireOwner(c, tenant);
    if (denied) return denied;
    return c.json({ settings: await getSettings(tenant) }, 200);
  });

  const putOne = createRoute({
    method: "put",
    path: "/api/settings",
    request: {
      body: { content: { "application/json": { schema: z.object({
        nome: z.string().max(80).optional(),
        whatsapp: z.string().max(20).optional(),
        endereco: z.string().max(200).optional(),
        antecedencia_minima_min: z.number().int().min(0).max(60 * 24 * 7).optional(),
        intervalo_min: z.number().int().min(5).max(240).optional(),
        horarios: z.record(z.string(), DiaHorarioSchema).optional(),
        lembrete_janelas: z.array(z.number().int()).optional(),
        retorno_dias: z.number().int().min(7).max(180).optional(),
        sinal_tipo: z.enum(["nenhum", "fixo", "percentual"]).optional(),
        sinal_valor: z.number().min(0).max(100000).optional(),
        clube_nome: z.string().max(80).optional(),
        clube_preco: z.number().min(0).max(100000).optional(),
        clube_cortes_mes: z.number().int().min(0).max(31).optional(),
        clube_ativo: z.boolean().optional(),
        pix_chave: z.string().max(77).optional(),
        pix_nome: z.string().max(25).optional(),
        pix_cidade: z.string().max(15).optional(),
      }) } } },
    },
    responses: {
      200: { description: "Salvo", content: { "application/json": { schema: z.object({ settings: SettingsSchema }) } } },
      400: { description: "Dados inválidos", content: { "application/json": { schema: ErrorSchema } } },
      401: { description: "Não autorizado", content: { "application/json": { schema: ErrorSchema } } },
    },
  });
  app.openapi(putOne, async (c: any) => {
    const tenant = tenantId(c);
    const denied = await requireOwner(c, tenant);
    if (denied) return denied;
    const body = c.req.valid("json");
    const current = await getSettings(tenant);
    const horarios = body.horarios !== undefined ? parseHorarios(body.horarios) : current.horarios;
    if (body.horarios !== undefined && !horarios) {
      return c.json({ error: "Horários inválidos — cada dia precisa de aberto, início e fim (HH:MM), com início antes do fim." }, 400);
    }
    const janelas = body.lembrete_janelas !== undefined
      ? parseLembreteJanelas(body.lembrete_janelas) : current.lembrete_janelas;
    if (body.lembrete_janelas !== undefined && !janelas) {
      return c.json({ error: "Janelas de lembrete inválidas — use de 1 a 3 janelas, de 15 minutos a 7 dias antes." }, 400);
    }
    const sinalTipo = body.sinal_tipo !== undefined ? parseSinalTipo(body.sinal_tipo) : current.sinal_tipo;
    if (body.sinal_tipo !== undefined && !sinalTipo) {
      return c.json({ error: "Tipo de sinal inválido." }, 400);
    }
    const pixChave = (body.pix_chave ?? current.pix_chave).trim();
    if (!chavePixValida(pixChave)) {
      return c.json({ error: "Chave Pix inválida. Use CPF ou CNPJ (só números), celular com +55, e-mail ou a chave aleatória." }, 400);
    }
    const next: Settings = {
      nome: (body.nome ?? current.nome).trim(),
      whatsapp: digitsOnly(body.whatsapp ?? current.whatsapp),
      endereco: (body.endereco ?? current.endereco).trim(),
      antecedencia_minima_min: body.antecedencia_minima_min ?? current.antecedencia_minima_min,
      intervalo_min: body.intervalo_min ?? current.intervalo_min,
      horarios: horarios ?? defaultHorarios(),
      lembrete_janelas: janelas ?? current.lembrete_janelas,
      retorno_dias: body.retorno_dias ?? current.retorno_dias,
      sinal_tipo: sinalTipo ?? current.sinal_tipo,
      sinal_valor: body.sinal_valor ?? current.sinal_valor,
      clube_nome: (body.clube_nome ?? current.clube_nome).trim(),
      clube_preco: body.clube_preco ?? current.clube_preco,
      clube_cortes_mes: body.clube_cortes_mes ?? current.clube_cortes_mes,
      clube_ativo: body.clube_ativo ?? current.clube_ativo,
      pix_chave: pixChave,
      pix_nome: (body.pix_nome ?? current.pix_nome).trim(),
      pix_cidade: (body.pix_cidade ?? current.pix_cidade).trim(),
    };
    await saveSettings(tenant, next);
    return c.json({ settings: await getSettings(tenant) }, 200);
  });

  const listFolgas = createRoute({
    method: "get",
    path: "/api/settings/folgas",
    request: { query: z.object({ staff_id: z.string().optional() }) },
    responses: {
      200: { description: "Folgas", content: { "application/json": { schema: z.object({ folgas: z.array(FolgaSchema) }) } } },
      401: { description: "Não autorizado", content: { "application/json": { schema: ErrorSchema } } },
    },
  });
  app.openapi(listFolgas, async (c: any) => {
    const tenant = tenantId(c);
    const denied = await requireOwner(c, tenant);
    if (denied) return denied;
    const q = c.req.valid("query");
    const rows = await query<{ id: number; staff_id: number; staff_name: string; dia_semana: number }>(
      `SELECT f.id, f.staff_id, COALESCE(s.name, '') as staff_name, f.dia_semana
       FROM folgas_profissional f LEFT JOIN staff s ON s.id = f.staff_id AND s.tenant_id = f.tenant_id
       WHERE f.tenant_id = ? ${q.staff_id ? "AND f.staff_id = ?" : ""}
       ORDER BY f.staff_id ASC, f.dia_semana ASC`,
      q.staff_id ? [tenant, Number(q.staff_id)] : [tenant],
    );
    return c.json({ folgas: rows }, 200);
  });

  const addFolga = createRoute({
    method: "post",
    path: "/api/settings/folgas",
    request: { body: { content: { "application/json": { schema: z.object({
      staff_id: z.number().int(), dia_semana: z.number().int().min(0).max(6),
    }) } } } },
    responses: {
      201: { description: "Folga criada", content: { "application/json": { schema: z.object({ folga: FolgaSchema }) } } },
      400: { description: "Dados inválidos", content: { "application/json": { schema: ErrorSchema } } },
      401: { description: "Não autorizado", content: { "application/json": { schema: ErrorSchema } } },
    },
  });
  app.openapi(addFolga, async (c: any) => {
    const tenant = tenantId(c);
    const denied = await requireOwner(c, tenant);
    if (denied) return denied;
    const body = c.req.valid("json");
    const staff = await get<{ id: number; name: string }>(
      "SELECT id, name FROM staff WHERE id = ? AND tenant_id = ?", [body.staff_id, tenant],
    );
    if (!staff) return c.json({ error: "Profissional não encontrado." }, 400);
    const result = await run(
      "INSERT OR IGNORE INTO folgas_profissional (tenant_id, staff_id, dia_semana) VALUES (?, ?, ?)",
      [tenant, body.staff_id, body.dia_semana],
    );
    const row = await get<{ id: number; staff_id: number; dia_semana: number }>(
      "SELECT id, staff_id, dia_semana FROM folgas_profissional WHERE tenant_id = ? AND staff_id = ? AND dia_semana = ?",
      [tenant, body.staff_id, body.dia_semana],
    );
    void result;
    return c.json({ folga: { id: row?.id ?? 0, staff_id: body.staff_id, staff_name: staff.name, dia_semana: body.dia_semana } }, 201);
  });

  const delFolga = createRoute({
    method: "delete",
    path: "/api/settings/folgas/{id}",
    request: { params: z.object({ id: z.string() }) },
    responses: {
      200: { description: "Removida", content: { "application/json": { schema: z.object({ ok: z.boolean() }) } } },
      401: { description: "Não autorizado", content: { "application/json": { schema: ErrorSchema } } },
    },
  });
  app.openapi(delFolga, async (c: any) => {
    const tenant = tenantId(c);
    const denied = await requireOwner(c, tenant);
    if (denied) return denied;
    const { id } = c.req.valid("param");
    await run("DELETE FROM folgas_profissional WHERE id = ? AND tenant_id = ?", [id, tenant]);
    return c.json({ ok: true }, 200);
  });

  const loja = createRoute({
    method: "get",
    path: "/api/public/loja",
    responses: {
      200: { description: "Dados da loja", content: { "application/json": { schema: z.object({
        loja: z.object({
          nome: z.string(), whatsapp: z.string(), endereco: z.string(),
          antecedencia_minima_min: z.number().int(), intervalo_min: z.number().int(),
          horarios: HorariosSchema,
          sinal_tipo: z.string(), sinal_valor: z.number(),
          clube_ativo: z.boolean(), clube_nome: z.string(),
          clube_preco: z.number(), clube_cortes_mes: z.number().int(),
          marca_facin: z.boolean().openapi({ description: "Mostra a linha \"Agendamento feito com o facin\" (plano grátis)." }),
          agenda_online_pausada: z.boolean().openapi({ description: "Novos agendamentos online pausados pelo limite do plano." }),
        }),
      }) } } },
    },
  });
  app.openapi(loja, async (c: any) => {
    const tenant = tenantId(c);
    const settings = await getSettings(tenant);
    // Nome e WhatsApp do Worker só valem para o piloto, nunca para uma barbearia cadastrada.
    const piloto = tenant === DEFAULT_TENANT;
    const nome = settings.nome || (piloto ? (c.env?.FACIN_SHOP_NAME as string) : "") || "Barbearia";
    const whatsapp = settings.whatsapp || (piloto ? digitsOnly((c.env?.FACIN_WHATSAPP as string) || "") : "");
    // Só dois sinais públicos do plano, do próprio tenant: nada de uso ou teto.
    const plano = await estadoDoPlano(tenant);
    return c.json({
      loja: {
        nome, whatsapp, endereco: settings.endereco,
        antecedencia_minima_min: settings.antecedencia_minima_min,
        intervalo_min: settings.intervalo_min,
        horarios: settings.horarios,
        sinal_tipo: settings.sinal_tipo, sinal_valor: settings.sinal_valor,
        clube_ativo: settings.clube_ativo, clube_nome: settings.clube_nome,
        clube_preco: settings.clube_preco, clube_cortes_mes: settings.clube_cortes_mes,
        marca_facin: !plano.recursos.sem_marca_facin,
        agenda_online_pausada: !plano.pode_criar_agendamento,
      },
    }, 200);
  });
}
