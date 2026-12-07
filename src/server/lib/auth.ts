/**
 * Auth do dono — JWT por produto, segredo nunca compartilhado entre subdomínios.
 *
 * Duas fontes de credencial, nesta ordem:
 *   1. Ambiente — `FACIN_OWNER_PIN` (texto) + `FACIN_JWT_SECRET`. É o caminho
 *      de produção quando o dono já tem PIN e segredo definidos no Worker.
 *   2. D1 — tabela `owner_auth` (uma linha por tenant). É o caminho da
 *      primeira entrada: sem PIN configurado em lugar nenhum, a tela de
 *      login oferece "Criar PIN de acesso". O PIN é guardado SÓ como hash
 *      (sal aleatório + SHA-256, formato `sal$hash`), nunca em texto claro,
 *      e o segredo JWT é gerado pelo servidor (32 bytes aleatórios).
 *
 * Sem credencial em nenhuma das fontes, as rotas do dono operam em modo
 * piloto (sem bloqueio) — é assim que o piloto roda local e em staging
 * até o dono criar o PIN. A partir do momento em que o PIN existe
 * (ambiente ou D1), TODAS as rotas do dono exigem o token.
 *
 * Assinatura HMAC-SHA256 via WebCrypto — funciona no Workers e no Node.
 */
import { get, run } from "../db.js";
import { verifyAccessRequest } from "./access.js";
// Criptografia pura vive em owner-crypto.ts (sem import de banco) —
// re-exportada aqui para as rotas continuarem importando de auth.js.
export { isValidPin, hashPin, verifyPin, generateJwtSecret, signOwnerToken, verifyOwnerToken } from "./owner-crypto.js";
import { hashPin, verifyPin, generateJwtSecret, signOwnerToken, verifyOwnerToken } from "./owner-crypto.js";

export interface OwnerAuthRow {
  tenant_id: string;
  pin_hash: string;
  jwt_secret: string;
}

export async function getOwnerAuth(tenant: string): Promise<OwnerAuthRow | null> {
  try {
    const row = await get<OwnerAuthRow>("SELECT tenant_id, pin_hash, jwt_secret FROM owner_auth WHERE tenant_id = ?", [tenant]);
    return row ?? null;
  } catch {
    return null;
  }
}

/** Cria a credencial do dono no D1. Retorna null se já existir uma. */
export async function createOwnerAuth(tenant: string, pin: string): Promise<OwnerAuthRow | null> {
  const existing = await getOwnerAuth(tenant);
  if (existing) return null;
  const row: OwnerAuthRow = { tenant_id: tenant, pin_hash: await hashPin(pin), jwt_secret: generateJwtSecret() };
  await run(
    "INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, ?, ?)",
    [row.tenant_id, row.pin_hash, row.jwt_secret],
  );
  return row;
}

export type OwnerAuthSource = "env" | "d1" | null;

/**
 * De onde vem a credencial do dono neste ambiente/tenant.
 * "env" quando PIN + segredo estão nas variáveis do Worker; "d1" quando a
 * linha existe no banco; null quando nada foi configurado (modo piloto).
 */
export async function ownerAuthSource(c: { env?: Record<string, unknown> }, tenant: string): Promise<OwnerAuthSource> {
  const pin = c.env?.FACIN_OWNER_PIN;
  const secret = c.env?.FACIN_JWT_SECRET;
  if (typeof pin === "string" && pin.length > 0 && typeof secret === "string" && secret.length > 0) return "env";
  const row = await getOwnerAuth(tenant);
  return row ? "d1" : null;
}

/** Segredo que assina os tokens: do ambiente, ou o gerado na primeira entrada (D1). */
export async function resolveOwnerSecret(c: { env?: Record<string, unknown> }, tenant: string): Promise<string | null> {
  const secret = c.env?.FACIN_JWT_SECRET;
  if (typeof secret === "string" && secret.length > 0) return secret;
  const row = await getOwnerAuth(tenant);
  return row?.jwt_secret ?? null;
}

/** Confere o PIN contra a fonte configurada (texto no ambiente, hash no D1). */
export async function verifyOwnerPin(c: { env?: Record<string, unknown> }, tenant: string, pin: string): Promise<boolean> {
  const envPin = c.env?.FACIN_OWNER_PIN;
  const envSecret = c.env?.FACIN_JWT_SECRET;
  if (typeof envPin === "string" && envPin.length > 0 && typeof envSecret === "string" && envSecret.length > 0) {
    return pin === envPin;
  }
  const row = await getOwnerAuth(tenant);
  if (!row) return false;
  return verifyPin(pin, row.pin_hash);
}

/**
 * Guarda das rotas do dono. Retorna `null` quando autorizado, ou um
 * `Response` 401/503 quando não. Sem credencial configurada em nenhuma
 * fonte, retorna `null` (modo piloto — ver o cabeçalho deste arquivo).
 */
export async function requireOwner(c: {
  env?: Record<string, unknown>;
  req?: { header?: (name: string) => string | undefined };
  json?: (body: unknown, status: number) => Response;
}, tenant: string): Promise<Response | null> {
  // Cloudflare Access (plano A do Google): JWT do Access válido para o
  // e-mail da conta deste tenant vale como login do dono. Sem as vars do
  // Access, verifyAccessRequest devolve null e nada muda.
  try {
    const claims = await verifyAccessRequest(c);
    if (claims) {
      const conta = await get<{ tenant_id: string }>(
        "SELECT tenant_id FROM tenant_contas WHERE email = ?",
        [claims.email.toLowerCase()],
      ).catch(() => null);
      if (conta && conta.tenant_id === tenant) return null;
    }
  } catch { /* Access inválido — cai para o token do app / PIN */ }
  const secret = await resolveOwnerSecret(c, tenant);
  if (!secret) {
    // Modo piloto SÓ quando ninguém configurou auth neste produto. Se
    // algum tenant já tem PIN, um tenant sem PIN não fica aberto — um
    // token de outro tenant não pode abrir os dados dele.
    const any = await get<{ count: number }>("SELECT COUNT(*) as count FROM owner_auth").catch(() => null);
    if ((any?.count ?? 0) > 0) {
      return c.json
        ? c.json({ error: "Não autorizado — faça login como dono." }, 401)
        : new Response(JSON.stringify({ error: "Não autorizado." }), { status: 401 });
    }
    return null;
  }
  const auth = c.req?.header?.("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token || !(await verifyOwnerToken(token, secret, tenant))) {
    return c.json
      ? c.json({ error: "Não autorizado — faça login como dono." }, 401)
      : new Response(JSON.stringify({ error: "Não autorizado." }), { status: 401 });
  }
  return null;
}
