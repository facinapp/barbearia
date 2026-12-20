/**
 * Tenancy facin — nível 2 (dentro do produto).
 *
 * Nível 1 é duro e não está aqui: 1 subdomínio = 1 produto = 1 Worker + 1 D1.
 * `barbearia.facin.app` só enxerga o D1 `db-barbearia`; o token de uma
 * barbearia nunca abre a mecânica, porque nem o banco é o mesmo.
 *
 * Nível 2 é este arquivo: dentro do D1 do produto, cada barbearia cliente é
 * um `tenant_id`, e TODA query é filtrada por ele. O tenant do pedido vem,
 * nesta ordem:
 *   1. variável de contexto `tenantId` (definida pelo middleware);
 *   2. parâmetro `?tenant=` da URL (cadastro e vitrine no staging, onde
 *      várias barbearias dividem o mesmo Worker workers.dev);
 *   3. header `x-facin-tenant` (painel do dono e testes multi-tenant);
 *   4. variável de ambiente `FACIN_TENANT_ID` (um tenant por deploy);
 *   5. `default` — o tenant do piloto, dono único.
 *
 * O `?tenant=` / header NÃO abrem dados do dono sozinhos: as rotas do dono
 * exigem o token JWT, e o token carrega o tenant — `verifyOwnerToken`
 * recusa token de outro tenant. O que o parâmetro alcança sem token são
 * só as rotas públicas (serviços, preços, horários), que já são públicas
 * por natureza. Em produção, com 1 Worker por subdomínio de barbearia, o
 * `FACIN_TENANT_ID` do deploy volta a ser o tenant canônico; o parâmetro
 * segue como conveniência do staging e deve ser ignorado quando o Worker
 * servir um único tenant por subdomínio (ver plano, seção 12).
 */

import { slugReservado } from "../../shared/rotas.ts";

export const DEFAULT_TENANT = "default";

const TENANT_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export function resolveTenantId(c: {
  env?: Record<string, unknown>;
  req?: { header?: (name: string) => string | undefined; query?: (name: string) => string | undefined | null };
  get?: (key: string) => unknown;
}): string {
  try {
    const fromContext = c.get?.("tenantId");
    if (typeof fromContext === "string" && TENANT_RE.test(fromContext)) return fromContext;
  } catch { /* contexto sem tenant — segue para as outras fontes */ }
  try {
    const fromQuery = c.req?.query?.("tenant");
    if (typeof fromQuery === "string" && TENANT_RE.test(fromQuery)) return fromQuery;
  } catch { /* sem query — segue */ }
  const fromHeader = c.req?.header?.("x-facin-tenant");
  if (typeof fromHeader === "string" && TENANT_RE.test(fromHeader)) return fromHeader;
  const fromEnv = c.env?.FACIN_TENANT_ID;
  if (typeof fromEnv === "string" && TENANT_RE.test(fromEnv)) return fromEnv;
  return DEFAULT_TENANT;
}

/** Atalho usado dentro dos handlers: o tenant do pedido atual. */
export function tenantId(c: Parameters<typeof resolveTenantId>[0]): string {
  return resolveTenantId(c);
}

/** Nome do produto a partir do host (`barbearia.facin.app` -> `barbearia`). */
export function productFromHost(host: string | undefined): string {
  if (!host) return "barbearia";
  const clean = host.split(":")[0].toLowerCase();
  if (clean.endsWith(".facin.app")) return clean.slice(0, -".facin.app".length) || "barbearia";
  return "barbearia";
}

/**
 * Slug de tenant a partir do nome da barbearia: minúsculas, sem acento,
 * só [a-z0-9-], no máximo 32 caracteres. "Barbearia do Carlos" ->
 * "barbearia-do-carlos". Devolve "" quando não sobra nada válido.
 */
export function slugifyTenant(nome: string): string {
  const slug = (nome ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)
    .replace(/-+$/, "");
  return slug;
}

/** Slug que pode virar endereço público (`/<slug>`): formato válido e não é rota do app. */
export function isValidTenantSlug(slug: string): boolean {
  return TENANT_RE.test(slug ?? "") && !slugReservado(slug);
}
