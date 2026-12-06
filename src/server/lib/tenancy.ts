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
 *   2. variável de ambiente `FACIN_TENANT_ID` (um tenant por deploy);
 *   3. header `x-facin-tenant` (local / testes multi-tenant);
 *   4. `default` — o tenant do piloto, dono único.
 *
 * O header existe para testes e desenvolvimento local. Em produção, com um
 * Worker por tenant, o `FACIN_TENANT_ID` do deploy manda.
 */

export const DEFAULT_TENANT = "default";

const TENANT_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export function resolveTenantId(c: {
  env?: Record<string, unknown>;
  req?: { header?: (name: string) => string | undefined };
  get?: (key: string) => unknown;
}): string {
  try {
    const fromContext = c.get?.("tenantId");
    if (typeof fromContext === "string" && TENANT_RE.test(fromContext)) return fromContext;
  } catch { /* contexto sem tenant — segue para as outras fontes */ }
  const fromEnv = c.env?.FACIN_TENANT_ID;
  if (typeof fromEnv === "string" && TENANT_RE.test(fromEnv)) return fromEnv;
  const fromHeader = c.req?.header?.("x-facin-tenant");
  if (typeof fromHeader === "string" && TENANT_RE.test(fromHeader)) return fromHeader;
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
