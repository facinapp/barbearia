/** A request the server refused, with the status and body so callers can react to the reason. */
export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly body: unknown) {
    super(message);
    this.name = "ApiError";
  }
}

const TOKEN_KEY = "facin_owner_token";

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

/** Rotas que não pedem token: a agenda pública e o próprio login. */
function needsAuth(path: string): boolean {
  if (!path.startsWith("/api/")) return false;
  if (path.startsWith("/api/public/")) return false;
  if (path === "/api/owner/login" || path === "/api/owner/setup" || path === "/api/owner/status") return false;
  return true;
}

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  if (body) {
    headers["Content-Type"] = "application/json";
  }
  if (needsAuth(path)) {
    const token = getOwnerToken();
    if (token) headers["Authorization"] = `Bearer ${token}`;
  }
  const opts: RequestInit = { method, headers };
  if (body) {
    opts.body = JSON.stringify(body);
  }
  const r = await fetch(path, opts);
  const text = await r.text();
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`Erro do servidor: ${r.status} ${r.statusText}`);
  }
  if (!r.ok) throw new ApiError((data as { error?: string }).error || "Falha na requisição", r.status, data);
  return data as T;
}
