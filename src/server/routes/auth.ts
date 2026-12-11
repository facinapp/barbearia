/**
 * Autenticação de tenants — fase 3 (correções 3 e 4 do Tales, 06/12 20:52/20:53).
 *
 * Três caminhos entram no mesmo JWT do app (o token do dono, por tenant):
 *   1. Cloudflare Access com Google como IdP (PLANO A, preferido): o Access
 *      cuida da tela de login e do OAuth; o Worker só valida o JWT do
 *      Access (ver lib/access.ts) e mapeia o e-mail para a conta do tenant.
 *      DESLIGADO até o Tales habilitar o Access no dashboard — ver plano
 *      seção 12 e README. Sem CF_ACCESS_TEAM_DOMAIN/CF_ACCESS_AUD, as
 *      rotas de Access devolvem 503.
 *   2. Google Identity Services (PLANO B): o client manda o ID token e o
 *      servidor confere no tokeninfo do Google. Sem GOOGLE_CLIENT_ID, o
 *      botão fica desabilitado e esta rota devolve 503.
 *   3. E-mail/senha (alternativa, sempre disponível): senha guardada SÓ
 *      como hash sal$sha256, como o PIN — nunca em texto claro.
 *
 * O login por PIN da fase 2 continua intacto para o tenant piloto
 * (rotas /api/owner/*). Nada aqui quebra o /agendar nem as páginas públicas.
 *
 * GET  /api/public/auth-config        o que está ligado (google/access/e-mail)
 * POST /api/auth/cadastro             e-mail/senha: cria barbearia + conta
 * POST /api/auth/login                e-mail/senha: entra
 * POST /api/auth/google               GIS: entra com ID token (ou pede cadastro)
 * POST /api/auth/google/cadastro      GIS: cria a barbearia na 1ª entrada
 * POST /api/auth/access/token         Access: troca o JWT do Access pelo
 *                                     token do app (ou pede cadastro)
 * POST /api/auth/access/cadastro      Access: cria a barbearia na 1ª entrada
 * POST /api/tenants/slug              dono: troca o slug da barbearia (se livre)
 */
import { createRoute, z } from "@clawnify/app";
import { query, get, run } from "../db.js";
import { tenantId, slugifyTenant, isValidTenantSlug } from "../lib/tenancy.js";
import {
  hashPin, verifyPin, generateJwtSecret, signOwnerToken, requireOwner,
} from "../lib/auth.js";
import { verifyAccessRequest } from "../lib/access.js";
import { seedTenant } from "../seed.js";
import { saveSettings, defaultSettings } from "../lib/settings.js";
import { digitsOnly } from "../../shared/format.ts";

const ErrorSchema = z.object({ error: z.string() }).openapi("AuthError");

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function isValidSenha(senha: string): boolean {
  return typeof senha === "string" && senha.length >= 8 && senha.length <= 128;
}

/** Slug livre para o nome da barbearia ("Barbearia do Carlos" -> "barbearia-do-carlos", "-2" se ocupado). */
async function slugLivre(nome: string): Promise<string | null> {
  const base = slugifyTenant(nome);
  if (!base || base === "default") return null;
  for (let i = 0; i < 20; i++) {
    const slug = i === 0 ? base : `${base}-${i + 1}`;
    const row = await get<{ tenant_id: string }>("SELECT tenant_id FROM tenants WHERE tenant_id = ?", [slug]);
    if (!row) return slug;
  }
  return null;
}

interface NovaConta {
  tenant: string;
  token: string;
}

/** Cria tenant + conta + auth + configurações + seed. Devolve o token do app. */
async function criarTenantConta(c: any, opts: {
  nomeBarbearia: string;
  whatsapp?: string;
  nomeDono: string;
  email: string;
  senhaHash?: string;
  googleSub?: string;
}): Promise<NovaConta | null> {
  const slug = await slugLivre(opts.nomeBarbearia);
  if (!slug) return null;
  const email = opts.email.trim().toLowerCase();
  const existente = await get<{ id: number }>("SELECT id FROM tenant_contas WHERE email = ?", [email]);
  if (existente) return null;
  const jwtSecret = generateJwtSecret();
  await run("INSERT INTO tenants (tenant_id, nome, whatsapp) VALUES (?, ?, ?)",
    [slug, opts.nomeBarbearia.trim(), digitsOnly(opts.whatsapp ?? "")]);
  await run(
    "INSERT INTO tenant_contas (tenant_id, email, nome, senha_hash, google_sub) VALUES (?, ?, ?, ?, ?)",
    [slug, email, opts.nomeDono.trim(), opts.senhaHash ?? "", opts.googleSub ?? ""],
  );
  // owner_auth com pin_hash vazio: este tenant NÃO tem PIN — entra por
  // conta (Google/e-mail/Access). O segredo JWT é o mesmo do token do app.
  await run(
    "INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, '', ?)",
    [slug, jwtSecret],
  );
  const settings = defaultSettings();
  settings.nome = opts.nomeBarbearia.trim();
  settings.whatsapp = digitsOnly(opts.whatsapp ?? "");
  await saveSettings(slug, settings);
  await seedTenant(slug);
  return { tenant: slug, token: await signOwnerToken(jwtSecret, slug) };
}

async function tokenParaTenant(c: any, tenant: string): Promise<string | null> {
  const row = await get<{ jwt_secret: string }>(
    "SELECT jwt_secret FROM owner_auth WHERE tenant_id = ?", [tenant],
  );
  if (!row) return null;
  return signOwnerToken(row.jwt_secret, tenant);
}

/** Confere um ID token do Google no tokeninfo. Devolve {email, nome, sub} ou null. */
async function verificarIdTokenGoogle(c: any, idToken: string): Promise<{ email: string; nome: string; sub: string } | null> {
  const clientId = c.env?.GOOGLE_CLIENT_ID;
  if (typeof clientId !== "string" || !clientId) return null;
  try {
    const res = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`);
    if (!res.ok) return null;
    const data = (await res.json()) as Record<string, unknown>;
    if (data.aud !== clientId) return null;
    if (data.email_verified !== "true" && data.email_verified !== true) return null;
    if (typeof data.exp === "string" && Number(data.exp) * 1000 < Date.now()) return null;
    if (typeof data.email !== "string" || !EMAIL_RE.test(data.email)) return null;
    return {
      email: (data.email as string).toLowerCase(),
      nome: typeof data.name === "string" ? data.name : "",
      sub: typeof data.sub === "string" ? data.sub : "",
    };
  } catch {
    return null;
  }
}

export function registerAuthRoutes(app: any): void {
  const config = createRoute({
    method: "get",
    path: "/api/public/auth-config",
    responses: {
      200: { description: "O que está ligado", content: { "application/json": { schema: z.object({
        google_enabled: z.boolean(),
        google_client_id: z.string().nullable(),
        access_enabled: z.boolean(),
        email_enabled: z.boolean(),
      }) } } },
    },
  });
  app.openapi(config, async (c: any) => {
    const googleId = c.env?.GOOGLE_CLIENT_ID;
    const accessTeam = c.env?.CF_ACCESS_TEAM_DOMAIN;
    const accessAud = c.env?.CF_ACCESS_AUD;
    return c.json({
      google_enabled: typeof googleId === "string" && googleId.length > 0,
      // O Client ID do Google é público por design (vai no botão de login).
      google_client_id: typeof googleId === "string" && googleId.length > 0 ? googleId : null,
      access_enabled: typeof accessTeam === "string" && accessTeam.length > 0
        && typeof accessAud === "string" && accessAud.length > 0,
      email_enabled: true,
    }, 200);
  });

  const cadastro = createRoute({
    method: "post",
    path: "/api/auth/cadastro",
    request: { body: { content: { "application/json": { schema: z.object({
      nome_barbearia: z.string().min(2).max(80),
      nome_dono: z.string().min(2).max(80),
      email: z.string(),
      senha: z.string(),
      whatsapp: z.string().optional(),
    }) } } } },
    responses: {
      201: { description: "Barbearia criada", content: { "application/json": { schema: z.object({
        token: z.string(), tenant: z.string(), pagina_url: z.string(), painel_url: z.string(),
      }) } } },
      400: { description: "Dados inválidos", content: { "application/json": { schema: ErrorSchema } } },
      409: { description: "E-mail ou nome já em uso", content: { "application/json": { schema: ErrorSchema } } },
    },
  });
  app.openapi(cadastro, async (c: any) => {
    const body = c.req.valid("json");
    const email = (body.email ?? "").trim().toLowerCase();
    if (!EMAIL_RE.test(email)) return c.json({ error: "Informe um e-mail válido." }, 400);
    if (!isValidSenha(body.senha)) return c.json({ error: "A senha precisa ter pelo menos 8 caracteres." }, 400);
    const slug = await slugLivre(body.nome_barbearia);
    if (!slug) return c.json({ error: "Não consegui criar um endereço para esse nome — tente outro nome." }, 409);
    const emailEmUso = await get<{ id: number }>("SELECT id FROM tenant_contas WHERE email = ?", [email]);
    if (emailEmUso) return c.json({ error: "Já existe uma conta com este e-mail — faça login." }, 409);
    const criada = await criarTenantConta(c, {
      nomeBarbearia: body.nome_barbearia, whatsapp: body.whatsapp,
      nomeDono: body.nome_dono, email, senhaHash: await hashPin(body.senha),
    });
    if (!criada) return c.json({ error: "Não consegui criar a conta — tente outro nome." }, 409);
    return c.json({
      token: criada.token, tenant: criada.tenant,
      pagina_url: `/p/${criada.tenant}`, painel_url: `/painel?tenant=${criada.tenant}`,
    }, 201);
  });

  const login = createRoute({
    method: "post",
    path: "/api/auth/login",
    request: { body: { content: { "application/json": { schema: z.object({
      email: z.string(), senha: z.string(),
    }) } } } },
    responses: {
      200: { description: "Token do app", content: { "application/json": { schema: z.object({
        token: z.string(), tenant: z.string(),
      }) } } },
      401: { description: "E-mail ou senha incorretos", content: { "application/json": { schema: ErrorSchema } } },
    },
  });
  app.openapi(login, async (c: any) => {
    const body = c.req.valid("json");
    const email = (body.email ?? "").trim().toLowerCase();
    const conta = await get<{ tenant_id: string; senha_hash: string }>(
      "SELECT tenant_id, senha_hash FROM tenant_contas WHERE email = ?", [email],
    );
    if (!conta || !conta.senha_hash || !(await verifyPin(body.senha, conta.senha_hash))) {
      return c.json({ error: "E-mail ou senha incorretos." }, 401);
    }
    const token = await tokenParaTenant(c, conta.tenant_id);
    if (!token) return c.json({ error: "Conta sem acesso configurado." }, 401);
    return c.json({ token, tenant: conta.tenant_id }, 200);
  });

  const google = createRoute({
    method: "post",
    path: "/api/auth/google",
    request: { body: { content: { "application/json": { schema: z.object({ id_token: z.string() }) } } } },
    responses: {
      200: { description: "Token do app ou pedido de cadastro", content: { "application/json": { schema: z.object({
        token: z.string().optional(), tenant: z.string().optional(),
        precisa_cadastro: z.boolean().optional(), email: z.string().optional(), nome: z.string().optional(),
      }) } } },
      401: { description: "Token Google inválido", content: { "application/json": { schema: ErrorSchema } } },
      503: { description: "Login com Google desligado", content: { "application/json": { schema: ErrorSchema } } },
    },
  });
  app.openapi(google, async (c: any) => {
    if (typeof c.env?.GOOGLE_CLIENT_ID !== "string" || !c.env.GOOGLE_CLIENT_ID) {
      return c.json({ error: "O login com Google ainda não foi configurado — crie uma conta com e-mail e senha." }, 503);
    }
    const body = c.req.valid("json");
    const info = await verificarIdTokenGoogle(c, body.id_token);
    if (!info) return c.json({ error: "Não consegui confirmar sua conta Google — tente de novo." }, 401);
    const conta = await get<{ tenant_id: string }>(
      "SELECT tenant_id FROM tenant_contas WHERE google_sub = ? OR email = ?",
      [info.sub || `__sem_sub_${info.email}`, info.email],
    );
    if (!conta) {
      return c.json({ precisa_cadastro: true, email: info.email, nome: info.nome }, 200);
    }
    const token = await tokenParaTenant(c, conta.tenant_id);
    if (!token) return c.json({ error: "Conta sem acesso configurado." }, 401);
    return c.json({ token, tenant: conta.tenant_id }, 200);
  });

  const googleCadastro = createRoute({
    method: "post",
    path: "/api/auth/google/cadastro",
    request: { body: { content: { "application/json": { schema: z.object({
      id_token: z.string(), nome_barbearia: z.string().min(2).max(80), whatsapp: z.string().optional(),
    }) } } } },
    responses: {
      201: { description: "Barbearia criada via Google", content: { "application/json": { schema: z.object({
        token: z.string(), tenant: z.string(), pagina_url: z.string(), painel_url: z.string(),
      }) } } },
      400: { description: "Dados inválidos", content: { "application/json": { schema: ErrorSchema } } },
      401: { description: "Token Google inválido", content: { "application/json": { schema: ErrorSchema } } },
      409: { description: "Conta já existe", content: { "application/json": { schema: ErrorSchema } } },
      503: { description: "Login com Google desligado", content: { "application/json": { schema: ErrorSchema } } },
    },
  });
  app.openapi(googleCadastro, async (c: any) => {
    if (typeof c.env?.GOOGLE_CLIENT_ID !== "string" || !c.env.GOOGLE_CLIENT_ID) {
      return c.json({ error: "O login com Google ainda não foi configurado." }, 503);
    }
    const body = c.req.valid("json");
    const info = await verificarIdTokenGoogle(c, body.id_token);
    if (!info) return c.json({ error: "Não consegui confirmar sua conta Google — tente de novo." }, 401);
    const existente = await get<{ id: number }>(
      "SELECT id FROM tenant_contas WHERE email = ? OR google_sub = ?", [info.email, info.sub || ""],
    );
    if (existente) return c.json({ error: "Já existe uma conta com este e-mail — faça login." }, 409);
    const criada = await criarTenantConta(c, {
      nomeBarbearia: body.nome_barbearia, whatsapp: body.whatsapp,
      nomeDono: info.nome || info.email, email: info.email, googleSub: info.sub,
    });
    if (!criada) return c.json({ error: "Não consegui criar a conta — tente outro nome." }, 409);
    return c.json({
      token: criada.token, tenant: criada.tenant,
      pagina_url: `/p/${criada.tenant}`, painel_url: `/painel?tenant=${criada.tenant}`,
    }, 201);
  });

  const accessToken = createRoute({
    method: "post",
    path: "/api/auth/access/token",
    responses: {
      200: { description: "Token do app ou pedido de cadastro", content: { "application/json": { schema: z.object({
        token: z.string().optional(), tenant: z.string().optional(),
        precisa_cadastro: z.boolean().optional(), email: z.string().optional(),
      }) } } },
      401: { description: "Sem login do Access", content: { "application/json": { schema: ErrorSchema } } },
      503: { description: "Access desligado", content: { "application/json": { schema: ErrorSchema } } },
    },
  });
  app.openapi(accessToken, async (c: any) => {
    const claims = await verifyAccessRequest(c);
    if (!claims) {
      const team = c.env?.CF_ACCESS_TEAM_DOMAIN;
      if (typeof team !== "string" || !team) {
        return c.json({ error: "O login com Google via Cloudflare Access ainda não foi configurado." }, 503);
      }
      return c.json({ error: "Faça login com Google para continuar." }, 401);
    }
    const conta = await get<{ tenant_id: string }>(
      "SELECT tenant_id FROM tenant_contas WHERE email = ?", [claims.email.toLowerCase()],
    );
    if (!conta) {
      return c.json({ precisa_cadastro: true, email: claims.email.toLowerCase() }, 200);
    }
    const token = await tokenParaTenant(c, conta.tenant_id);
    if (!token) return c.json({ error: "Conta sem acesso configurado." }, 401);
    return c.json({ token, tenant: conta.tenant_id }, 200);
  });

  const accessCadastro = createRoute({
    method: "post",
    path: "/api/auth/access/cadastro",
    request: { body: { content: { "application/json": { schema: z.object({
      nome_barbearia: z.string().min(2).max(80), whatsapp: z.string().optional(),
    }) } } } },
    responses: {
      201: { description: "Barbearia criada via Access", content: { "application/json": { schema: z.object({
        token: z.string(), tenant: z.string(), pagina_url: z.string(), painel_url: z.string(),
      }) } } },
      401: { description: "Sem login do Access", content: { "application/json": { schema: ErrorSchema } } },
      409: { description: "Conta já existe", content: { "application/json": { schema: ErrorSchema } } },
      503: { description: "Access desligado", content: { "application/json": { schema: ErrorSchema } } },
    },
  });
  app.openapi(accessCadastro, async (c: any) => {
    const claims = await verifyAccessRequest(c);
    if (!claims) {
      const team = c.env?.CF_ACCESS_TEAM_DOMAIN;
      if (typeof team !== "string" || !team) {
        return c.json({ error: "O login com Google via Cloudflare Access ainda não foi configurado." }, 503);
      }
      return c.json({ error: "Faça login com Google para continuar." }, 401);
    }
    const email = claims.email.toLowerCase();
    const existente = await get<{ id: number }>("SELECT id FROM tenant_contas WHERE email = ?", [email]);
    if (existente) return c.json({ error: "Já existe uma conta com este e-mail — faça login." }, 409);
    const body = c.req.valid("json");
    const criada = await criarTenantConta(c, {
      nomeBarbearia: body.nome_barbearia, whatsapp: body.whatsapp,
      nomeDono: email.split("@")[0], email,
    });
    if (!criada) return c.json({ error: "Não consegui criar a conta — tente outro nome." }, 409);
    return c.json({
      token: criada.token, tenant: criada.tenant,
      pagina_url: `/p/${criada.tenant}`, painel_url: `/painel?tenant=${criada.tenant}`,
    }, 201);
  });

  const trocarSlug = createRoute({
    method: "post",
    path: "/api/tenants/slug",
    request: { body: { content: { "application/json": { schema: z.object({ novo_slug: z.string() }) } } } },
    responses: {
      200: { description: "Slug trocado", content: { "application/json": { schema: z.object({
        token: z.string(), tenant: z.string(), pagina_url: z.string(),
      }) } } },
      400: { description: "Slug inválido", content: { "application/json": { schema: ErrorSchema } } },
      409: { description: "Slug em uso", content: { "application/json": { schema: ErrorSchema } } },
    },
  });
  app.openapi(trocarSlug, async (c: any) => {
    const tenant = tenantId(c);
    const denied = await requireOwner(c, tenant);
    if (denied) return denied;
    const body = c.req.valid("json");
    const novo = slugifyTenant(body.novo_slug ?? "");
    if (!isValidTenantSlug(novo)) {
      return c.json({ error: "O endereço precisa ter só letras, números e hífen (ex.: barbearia-do-carlos)." }, 400);
    }
    if (novo === tenant) return c.json({ error: "Esse já é o endereço da sua barbearia." }, 400);
    const ocupado = await get<{ tenant_id: string }>("SELECT tenant_id FROM tenants WHERE tenant_id = ?", [novo]);
    if (ocupado) return c.json({ error: "Esse endereço já está em uso — escolha outro." }, 409);
    // Renomeia o tenant em TODAS as tabelas (o tenant_id é a chave de
    // isolamento; o slug é só o nome dele). O contador APT é global e não muda.
    const tabelas = [
      "clients", "staff", "services", "appointments", "appointment_services",
      "appointment_notes", "blocked_slots", "products", "mensagens_agendadas",
      "mensagem_envios", "folgas_profissional", "lembretes_fila",
      "vendas_produtos", "clube_pagamentos", "tenant_contas",
      "tenant_plano", "uso_mensal",
    ];
    for (const t of tabelas) {
      await run(`UPDATE ${t} SET tenant_id = ? WHERE tenant_id = ?`, [novo, tenant]);
    }
    await run("UPDATE owner_auth SET tenant_id = ? WHERE tenant_id = ?", [novo, tenant]);
    await run("UPDATE configuracoes SET tenant_id = ? WHERE tenant_id = ?", [novo, tenant]);
    await run("UPDATE tenants SET tenant_id = ? WHERE tenant_id = ?", [novo, tenant]);
    const token = await tokenParaTenant(c, novo);
    return c.json({ token: token ?? "", tenant: novo, pagina_url: `/p/${novo}` }, 200);
  });
}
