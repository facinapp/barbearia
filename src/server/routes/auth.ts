/**
 * Autenticação dos donos — o login do próprio app (sem Cloudflare Access).
 *
 * Dois caminhos entram no mesmo JWT do app (o token do dono, por tenant):
 *   1. E-mail e senha (sempre disponível): senha guardada SÓ como hash
 *      sal$sha256, como o PIN, nunca em texto claro.
 *   2. Google Identity Services: o client manda o ID token e o servidor
 *      confere no tokeninfo do Google. Sem GOOGLE_CLIENT_ID, o botão some e
 *      esta rota devolve 503.
 *
 * O cadastro (`/comecar` no navegador) cria o tenant, a conta do dono e o
 * slug da página pública (`/<slug>`). O login por PIN da fase 2 continua
 * intacto para o tenant piloto (rotas /api/owner/*).
 *
 * GET  /api/public/auth-config        o que está ligado (google/e-mail)
 * POST /api/auth/cadastro             e-mail/senha: cria barbearia + conta
 * POST /api/auth/login                e-mail/senha: entra
 * POST /api/auth/google               GIS: entra com ID token (ou pede cadastro)
 * POST /api/auth/google/cadastro      GIS: cria a barbearia na 1ª entrada
 * POST /api/tenants/slug              dono: troca o slug da barbearia (se livre,
 *                                     uma vez só e antes do plano pago)
 *
 * Limites (core/limite.ts, `tentar`): cada tentativa conta ANTES de conferir
 * a senha, numa instrução só, então uma rajada em paralelo não passa. Login:
 * 5 tentativas por e-mail ou 20 por IP em 15 minutos bloqueiam por um tempo.
 * Cadastro (e-mail ou Google): 5 tentativas por IP por hora, inclusive as
 * que dão "e-mail já tem conta".
 *
 * Google: entra só pela conta já ligada a este Google (`google_sub`) E com o
 * mesmo e-mail do token (sem diferença de maiúsculas). Um `google_sub`
 * plantado na conta de outra pessoa pelo código antigo (que não conferia a
 * assinatura do token) não basta: e-mail diferente responde 409, sem entrar.
 * E-mail que já tem conta com senha não é ligado nem entra (409): o cadastro
 * não confirma o e-mail, então quem cadastrou o e-mail de outra pessoa não
 * pode receber a entrada dela pelo Google. O Google também conta no limite
 * por IP do login (cada pedido consulta o Google).
 *
 * Endereço em uso (`slugEmUso`): um slug é de alguém se QUALQUER tabela da
 * barbearia tem linha para ele, não só `tenants`, ou se já foi endereço de
 * uma barbearia que trocou (`slugs_antigos`, para sempre: cartão, QR e links
 * antigos nunca abrem a agenda de outra loja). O cadastro e a troca de
 * endereço nunca pegam nem apagam dados de outra barbearia.
 */
import { createRoute, z } from "@clawnify/app";
import { query, get, run } from "../db.js";
import { tenantId, slugifyTenant, isValidTenantSlug, DEFAULT_TENANT } from "../lib/tenancy.js";
import {
  hashPin, verifyPin, hashLegado, generateJwtSecret, signOwnerToken, requireOwner,
} from "../lib/auth.js";
import {
  LIMITE_CONTA, LIMITE_IP, LIMITE_CADASTRO, ipDoPedido, tentar, limparTentativas, mensagemBloqueio,
} from "../core/limite.js";
import { estadoDoPlano } from "../lib/plano.js";
import { verificarIdTokenGoogle as verificarGoogle } from "../core/google.js";
import { seedTenant } from "../seed.js";
import { saveSettings, defaultSettings } from "../lib/settings.js";
import { digitsOnly } from "../../shared/format.ts";
import { paginaDaLoja, slugReservado } from "../../shared/rotas.ts";

const ErrorSchema = z.object({ error: z.string() }).openapi("AuthError");

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function isValidSenha(senha: string): boolean {
  return typeof senha === "string" && senha.length >= 8 && senha.length <= 128;
}

/**
 * Tabelas com `tenant_id` que a troca de endereço move (todas as do
 * schema.sql, fora `tenants`, `owner_auth` e `configuracoes`, tratadas à
 * parte). O contador APT é global e não está aqui.
 */
const TABELAS_DO_TENANT = [
  "clients", "staff", "services", "appointments", "appointment_services",
  "appointment_notes", "blocked_slots", "products", "mensagens_agendadas",
  "mensagem_envios", "folgas_profissional", "lembretes_fila",
  "vendas_produtos", "clube_pagamentos", "tenant_contas",
  "tenant_plano", "uso_mensal",
];

/**
 * O endereço já é de alguém? Olha `tenants`, `owner_auth`, `configuracoes` e
 * TODAS as tabelas da barbearia. A única linha que não conta é a de plano
 * grátis em `tenant_plano`, que a leitura do plano podia criar para qualquer
 * `?tenant=` antes do 404 das rotas abertas (ver `limparLinhaSolta`).
 */
export async function slugEmUso(slug: string): Promise<boolean> {
  if (slugReservado(slug)) return true;
  if (await get("SELECT 1 AS n FROM slugs_antigos WHERE slug = ? LIMIT 1", [slug])) return true;
  for (const tabela of ["tenants", "owner_auth", "configuracoes", ...TABELAS_DO_TENANT]) {
    if (tabela === "tenant_plano") continue;
    if (await get(`SELECT 1 AS n FROM ${tabela} WHERE tenant_id = ? LIMIT 1`, [slug])) return true;
  }
  return Boolean(await get("SELECT 1 AS n FROM tenant_plano WHERE tenant_id = ? AND plano <> 'gratis'", [slug]));
}

/** Apaga a linha solta de plano grátis de um endereço livre (só chame depois de `slugEmUso` dar false). */
async function limparLinhaSolta(slug: string): Promise<void> {
  await run("DELETE FROM tenant_plano WHERE tenant_id = ? AND plano = 'gratis'", [slug]);
}

/** Slug livre para o nome da barbearia ("Barbearia do Carlos" -> "barbearia-do-carlos", "-2" se ocupado). */
async function slugLivre(nome: string): Promise<string | null> {
  const base = slugifyTenant(nome);
  if (!base) return null;
  for (let i = 0; i < 20; i++) {
    const slug = i === 0 ? base : `${base}-${i + 1}`;
    // "/painel", "/comecar"... são rotas do app: o nome vira "painel-2".
    // Endereço com dado de outra barbearia (mesmo sem linha em tenants): pula.
    if (!(await slugEmUso(slug))) return slug;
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
  await limparLinhaSolta(slug);
  // Segredo sempre novo: um cadastro nunca recebe token assinado com o
  // segredo de uma barbearia que já existe.
  const jwtSecret = generateJwtSecret();
  // conta_id = a conta no thelinkpays. Aleatório e fixo: não muda quando o
  // dono troca o endereço, e uma barbearia nova que pegar um endereço antigo
  // nunca herda a conta (nem o plano pago) de quem saiu dele.
  await run("INSERT INTO tenants (tenant_id, nome, whatsapp, conta_id) VALUES (?, ?, ?, ?)",
    [slug, opts.nomeBarbearia.trim(), digitsOnly(opts.whatsapp ?? ""), crypto.randomUUID()]);
  await run(
    "INSERT INTO tenant_contas (tenant_id, email, nome, senha_hash, google_sub) VALUES (?, ?, ?, ?, ?)",
    [slug, email, opts.nomeDono.trim(), opts.senhaHash ?? "", opts.googleSub ?? ""],
  );
  // owner_auth com pin_hash vazio: este tenant NÃO tem PIN — entra por
  // conta (Google/e-mail). O segredo JWT é o mesmo do token do app.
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

/** Confere um ID token do Google (núcleo comum, core/google.ts). */
function verificarIdTokenGoogle(c: any, idToken: string) {
  return verificarGoogle(c.env?.GOOGLE_CLIENT_ID, idToken);
}

export function registerAuthRoutes(app: any): void {
  const config = createRoute({
    method: "get",
    path: "/api/public/auth-config",
    responses: {
      200: { description: "O que está ligado", content: { "application/json": { schema: z.object({
        google_enabled: z.boolean(),
        google_client_id: z.string().nullable(),
        email_enabled: z.boolean(),
      }) } } },
    },
  });
  app.openapi(config, async (c: any) => {
    const googleId = c.env?.GOOGLE_CLIENT_ID;
    return c.json({
      google_enabled: typeof googleId === "string" && googleId.length > 0,
      // O Client ID do Google é público por design (vai no botão de login).
      google_client_id: typeof googleId === "string" && googleId.length > 0 ? googleId : null,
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
      429: { description: "Muitos cadastros deste endereço", content: { "application/json": { schema: ErrorSchema } } },
    },
  });
  app.openapi(cadastro, async (c: any) => {
    const espera = await tentar([[`comecar:${ipDoPedido(c)}`, LIMITE_CADASTRO]]);
    if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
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
      pagina_url: paginaDaLoja(criada.tenant), painel_url: `/painel?tenant=${criada.tenant}`,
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
      429: { description: "Muitas tentativas", content: { "application/json": { schema: ErrorSchema } } },
    },
  });
  app.openapi(login, async (c: any) => {
    const body = c.req.valid("json");
    const email = (body.email ?? "").trim().toLowerCase();
    const chaveConta = `senha:${email}`;
    const espera = await tentar([[chaveConta, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
    if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
    const conta = await get<{ tenant_id: string; senha_hash: string }>(
      "SELECT tenant_id, senha_hash FROM tenant_contas WHERE email = ?", [email],
    );
    if (!conta || !conta.senha_hash || !(await verifyPin(body.senha, conta.senha_hash))) {
      return c.json({ error: "E-mail ou senha incorretos." }, 401);
    }
    await limparTentativas(chaveConta);
    if (hashLegado(conta.senha_hash)) {
      await run("UPDATE tenant_contas SET senha_hash = ? WHERE email = ?", [await hashPin(body.senha), email]);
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
      409: { description: "E-mail com conta de senha: entre com e-mail e senha", content: { "application/json": { schema: z.object({ error: z.string(), codigo: z.string() }) } } },
      503: { description: "Login com Google desligado", content: { "application/json": { schema: ErrorSchema } } },
    },
  });
  app.openapi(google, async (c: any) => {
    if (typeof c.env?.GOOGLE_CLIENT_ID !== "string" || !c.env.GOOGLE_CLIENT_ID) {
      return c.json({ error: "O login com Google ainda não foi configurado — crie uma conta com e-mail e senha." }, 503);
    }
    // Cada pedido consulta o Google: entra no limite por IP do login.
    const espera = await tentar([[`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
    if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
    const body = c.req.valid("json");
    const info = await verificarIdTokenGoogle(c, body.id_token);
    if (!info) return c.json({ error: "Não consegui confirmar sua conta Google — tente de novo." }, 401);
    // Entra pela conta já ligada a este Google (google_sub), nunca só pelo e-mail.
    let conta = await get<{ tenant_id: string; email: string }>(
      "SELECT tenant_id, email FROM tenant_contas WHERE google_sub = ? AND google_sub <> ''", [info.sub],
    );
    // E o e-mail tem de ser o da conta: o código antigo gravava google_sub de
    // token sem assinatura em qualquer conta, então um id plantado sozinho
    // não prova nada.
    if (conta && conta.email.trim().toLowerCase() !== info.email.trim().toLowerCase()) {
      return c.json({
        error: "Esta conta Google não é a que está ligada a esta barbearia. Entre com e-mail e senha ou fale com o suporte.",
        codigo: "email_diferente",
      }, 409);
    }
    if (!conta) {
      const porEmail = await get<{ tenant_id: string; senha_hash: string; google_sub: string }>(
        "SELECT tenant_id, senha_hash, COALESCE(google_sub, '') AS google_sub FROM tenant_contas WHERE email = ?", [info.email],
      );
      if (!porEmail) {
        return c.json({ precisa_cadastro: true, email: info.email, nome: info.nome }, 200);
      }
      // E-mail com senha (ou ligado a outro Google): não liga nem entra.
      if (porEmail.senha_hash || porEmail.google_sub) {
        return c.json({
          error: "Este e-mail já tem conta com senha. Entre com e-mail e senha; o Google não é ligado automaticamente.",
          codigo: "conta_com_senha",
        }, 409);
      }
      // Conta sem senha e sem Google (criada pelo antigo Cloudflare Access,
      // que conferia o e-mail): liga este Google e entra.
      const ligou = await run(
        "UPDATE tenant_contas SET google_sub = ? WHERE email = ? AND senha_hash = '' AND COALESCE(google_sub, '') = ''",
        [info.sub, info.email],
      );
      if (!ligou.changes) return c.json({ error: "Não consegui ligar a conta Google — tente de novo.", codigo: "corrida" }, 409);
      conta = { tenant_id: porEmail.tenant_id, email: info.email };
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
      429: { description: "Muitos cadastros deste endereço", content: { "application/json": { schema: ErrorSchema } } },
      503: { description: "Login com Google desligado", content: { "application/json": { schema: ErrorSchema } } },
    },
  });
  app.openapi(googleCadastro, async (c: any) => {
    if (typeof c.env?.GOOGLE_CLIENT_ID !== "string" || !c.env.GOOGLE_CLIENT_ID) {
      return c.json({ error: "O login com Google ainda não foi configurado." }, 503);
    }
    const espera = await tentar([[`comecar:${ipDoPedido(c)}`, LIMITE_CADASTRO]]);
    if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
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
      pagina_url: paginaDaLoja(criada.tenant), painel_url: `/painel?tenant=${criada.tenant}`,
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
      403: { description: "Troca não permitida (já trocou, plano pago ou piloto)", content: { "application/json": { schema: ErrorSchema } } },
      409: { description: "Slug em uso", content: { "application/json": { schema: ErrorSchema } } },
    },
  });
  app.openapi(trocarSlug, async (c: any) => {
    const tenant = tenantId(c);
    const denied = await requireOwner(c, tenant);
    if (denied) return denied;
    // O piloto não troca: ficaria sem dono e sem como criar o PIN de novo.
    if (tenant === DEFAULT_TENANT) {
      return c.json({ error: "O endereço da barbearia piloto não pode ser trocado." }, 403);
    }
    const body = c.req.valid("json");
    const novo = slugifyTenant(body.novo_slug ?? "");
    if (slugReservado(novo)) {
      return c.json({ error: "Esse endereço é usado pelo próprio app — escolha outro." }, 400);
    }
    if (!isValidTenantSlug(novo)) {
      return c.json({ error: "O endereço precisa ter só letras, números e hífen (ex.: barbearia-do-carlos)." }, 400);
    }
    if (novo === tenant) return c.json({ error: "Esse já é o endereço da sua barbearia." }, 400);
    // Uma troca só, e antes do plano pago: depois disso o endereço já está
    // em cartão, anúncio e cobrança, e quem troca é o suporte.
    const atual = await get<{ slug_trocado_em: string }>(
      "SELECT slug_trocado_em FROM tenants WHERE tenant_id = ?", [tenant],
    );
    if (!atual || atual.slug_trocado_em) {
      return c.json({ error: "O endereço já foi trocado uma vez. Para trocar de novo, fale com o suporte." }, 403);
    }
    if ((await estadoDoPlano(tenant)).plano === "pago") {
      return c.json({ error: "Com o plano pago ativo, a troca de endereço é feita pelo suporte." }, 403);
    }
    // Em uso = qualquer linha de qualquer tabela para o endereço (inclusive
    // barbearia antiga sem linha em tenants). Nunca apaga dado do destino.
    if (await slugEmUso(novo)) return c.json({ error: "Esse endereço já está em uso — escolha outro." }, 409);
    // Primeiro a chave primária de `tenants`, numa instrução condicional: se
    // outra troca (desta ou de outra barbearia) chegou antes, ou o destino
    // foi pego no meio, esta falha aqui, antes de mover qualquer dado.
    // conta_id vazio (loja criada pelo código antigo) vira o slug atual,
    // que é a conta que o thelinkpays já conhece: não passa a seguir o novo.
    let moveu: { changes?: number };
    try {
      moveu = await run(
        `UPDATE tenants SET tenant_id = ?, slug_trocado_em = datetime('now'),
           conta_id = CASE WHEN conta_id = '' THEN tenant_id ELSE conta_id END
         WHERE tenant_id = ? AND slug_trocado_em = ''`,
        [novo, tenant],
      );
    } catch {
      return c.json({ error: "Esse endereço já está em uso — escolha outro." }, 409);
    }
    if (!moveu.changes) {
      return c.json({ error: "O endereço já foi trocado uma vez. Para trocar de novo, fale com o suporte." }, 403);
    }
    // O endereço agora é desta barbearia: só então apaga a linha solta de
    // plano grátis que uma visita possa ter criado nele.
    await limparLinhaSolta(novo);
    // O endereço antigo fica reservado para sempre (slugEmUso olha aqui).
    await run("INSERT OR IGNORE INTO slugs_antigos (slug, tenant_id) VALUES (?, ?)", [tenant, novo]);
    // Renomeia o tenant em TODAS as tabelas (o tenant_id é a chave de
    // isolamento; o slug é só o nome dele). O contador APT é global e não muda.
    await run("UPDATE owner_auth SET tenant_id = ? WHERE tenant_id = ?", [novo, tenant]);
    await run("UPDATE configuracoes SET tenant_id = ? WHERE tenant_id = ?", [novo, tenant]);
    for (const t of TABELAS_DO_TENANT) {
      await run(`UPDATE ${t} SET tenant_id = ? WHERE tenant_id = ?`, [novo, tenant]);
    }
    const token = await tokenParaTenant(c, novo);
    return c.json({ token: token ?? "", tenant: novo, pagina_url: paginaDaLoja(novo) }, 200);
  });
}
