/** A request the server refused, with the status and body so callers can react to the reason. */
export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly body: unknown) {
    super(message);
    this.name = "ApiError";
  }
}

const TOKEN_KEY = "facin_owner_token";
const TENANT_KEY = "facin_tenant";

/**
 * Tenant das páginas públicas (`/<slug>` e `/<slug>/agendar`). Fica só na
 * memória: abrir a página de outra barbearia não troca o tenant salvo do
 * dono, que é o do token dele.
 */
let publicTenant: string | null = null;

export function setPublicTenant(slug: string): void {
  publicTenant = slug;
}

/** Tenant do pedido: o da página pública, ?tenant= na URL (fica salvo) ou o salvo. */
export function getTenantSlug(): string | null {
  if (publicTenant) return publicTenant;
  try {
    const fromUrl = new URLSearchParams(window.location.search).get("tenant");
    if (fromUrl) {
      localStorage.setItem(TENANT_KEY, fromUrl);
      return fromUrl;
    }
    return localStorage.getItem(TENANT_KEY);
  } catch {
    return null;
  }
}

export function setTenantSlug(slug: string): void {
  try {
    localStorage.setItem(TENANT_KEY, slug);
  } catch { /* sem storage, o tenant vai na URL */ }
}

export function clearTenantSlug(): void {
  try {
    localStorage.removeItem(TENANT_KEY);
  } catch { /* sem storage, nada para limpar */ }
}

export function getOwnerToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setOwnerToken(token: string): void {
  try {
    localStorage.setItem(TOKEN_KEY, token);
  } catch { /* sem storage, o login não persiste — o painel pede o PIN de novo */ }
}

export function clearOwnerToken(): void {
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch { /* sem storage, nada para limpar */ }
}

/** Rotas que não pedem token: a agenda pública, a auth de tenants e o próprio login. */
function needsAuth(path: string): boolean {
  if (!path.startsWith("/api/")) return false;
  if (path.startsWith("/api/public/")) return false;
  if (path.startsWith("/api/auth/")) return false;
  if (path === "/api/owner/login" || path === "/api/owner/setup" || path === "/api/owner/status") return false;
  return true;
}

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  if (body) {
    headers["Content-Type"] = "application/json";
  }
  // O tenant viaja no header em TODA chamada de API: é ele que isola uma
  // barbearia da outra dentro do mesmo Worker (staging). O servidor valida
  // o token do dono contra esse tenant — token de outro tenant dá 401.
  const tenant = getTenantSlug();
  if (tenant) headers["x-facin-tenant"] = tenant;
  if (needsAuth(path)) {
    const token = getOwnerToken();
    if (token) headers["Authorization"] = `Bearer ${token}`;
  }
  const opts: RequestInit = { method, headers };
  if (body) {
    opts.body = JSON.stringify(body);
  }
  let r: Response;
  try {
    r = await fetch(path, opts);
  } catch {
    throw new Error("Não consegui falar com o servidor. Confira a conexão e tente de novo.");
  }
  const text = await r.text();
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("Não consegui falar com o servidor. Confira a conexão e tente de novo.");
  }
  if (!r.ok) {
    const raw = (data as { error?: string }).error;
    throw new ApiError(raw || "Não consegui concluir o pedido. Tente de novo.", r.status, data);
  }
  return data as T;
}
