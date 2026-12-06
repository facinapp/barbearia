/**
 * Auth do dono — JWT por produto, segredo nunca compartilhado entre subdomínios.
 *
 * O segredo vive em `FACIN_JWT_SECRET` (um por Worker/produto) e o PIN do dono
 * em `FACIN_OWNER_PIN`. Sem segredo configurado, as rotas do dono operam em
 * modo piloto (sem bloqueio) — é assim que o piloto roda local e em staging.
 * Em produção o segredo DEVE estar configurado; sem ele, `requireOwner`
 * continua aberto e isso está documentado no README.
 *
 * Assinatura HMAC-SHA256 via WebCrypto — funciona no Workers e no Node.
 */

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64urlDecode(input: string): Uint8Array {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(padded + "=".repeat((4 - (padded.length % 4)) % 4));
  return Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
}

async function hmac(secret: string, data: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
  return new Uint8Array(sig);
}

export async function signOwnerToken(secret: string, tenant: string, expiresInSeconds = 8 * 3600): Promise<string> {
  const header = base64url(new TextEncoder().encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const payload = base64url(new TextEncoder().encode(JSON.stringify({
    sub: "owner", tenant, exp: Math.floor(Date.now() / 1000) + expiresInSeconds,
  })));
  const signature = base64url(await hmac(secret, `${header}.${payload}`));
  return `${header}.${payload}.${signature}`;
}

export async function verifyOwnerToken(token: string, secret: string, tenant: string): Promise<boolean> {
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [header, payload, signature] = parts;
  const expected = base64url(await hmac(secret, `${header}.${payload}`));
  if (expected.length !== signature.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  if (diff !== 0) return false;
  try {
    const data = JSON.parse(new TextDecoder().decode(base64urlDecode(payload))) as { tenant?: string; exp?: number };
    if (data.tenant !== tenant) return false;
    if (typeof data.exp !== "number" || data.exp * 1000 < Date.now()) return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * Guarda das rotas do dono. Retorna `null` quando autorizado, ou um
 * `Response` 401/503 quando não. Sem `FACIN_JWT_SECRET`, retorna `null`
 * (modo piloto — ver o cabeçalho deste arquivo).
 */
export async function requireOwner(c: {
  env?: Record<string, unknown>;
  req?: { header?: (name: string) => string | undefined };
  json?: (body: unknown, status: number) => Response;
}, tenant: string): Promise<Response | null> {
  const secret = c.env?.FACIN_JWT_SECRET;
  if (typeof secret !== "string" || secret.length === 0) return null;
  const auth = c.req?.header?.("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token || !(await verifyOwnerToken(token, secret, tenant))) {
    return c.json
      ? c.json({ error: "Não autorizado — faça login como dono." }, 401)
      : new Response(JSON.stringify({ error: "Não autorizado." }), { status: 401 });
  }
  return null;
}
