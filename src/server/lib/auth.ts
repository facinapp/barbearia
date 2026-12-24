/**
 * Auth do dono: JWT por tenant, segredo guardado no D1 (`owner_auth`).
 *
 * Cada tenant tem uma linha em `owner_auth` com o segredo que assina o token
 * dele (32 bytes aleatórios) e, quando o dono usa PIN, o hash do PIN. Contas
 * de e-mail/senha ou Google têm a linha com `pin_hash` vazio.
 *
 * Não existe modo aberto: sem token válido do próprio tenant, as rotas do
 * dono respondem 401. Também não existe PIN global por variável de ambiente
 * (FACIN_OWNER_PIN/FACIN_JWT_SECRET foram removidos): um PIN do Worker valeria
 * para todas as barbearias.
 *
 * Assinatura HMAC-SHA256 via WebCrypto — funciona no Workers e no Node.
 */
import { get, run } from "../db.js";
// Criptografia pura vive no núcleo comum (core/cripto.ts, sem import de
// banco) e é re-exportada aqui para as rotas continuarem importando de auth.js.
export { isValidPin, hashPin, verifyPin, hashLegado, generateJwtSecret, signOwnerToken, verifyOwnerToken } from "../core/cripto.js";
import { hashPin, verifyPin, hashLegado, generateJwtSecret, verifyOwnerToken } from "../core/cripto.js";
import { DEFAULT_TENANT } from "./tenancy.js";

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

/**
 * Primeiro PIN do tenant piloto (`default`), só numa instalação nova, quando
 * ainda não existe nenhuma linha em `owner_auth`. Barbearias de verdade nascem
 * em /comecar já com a linha criada, então nunca passam por aqui, e um slug
 * que ainda não existe não pode ser "reservado" criando um PIN para ele.
 */
export async function podeCriarPrimeiroPin(tenant: string): Promise<boolean> {
  if (tenant !== DEFAULT_TENANT) return false;
  const any = await get<{ count: number }>("SELECT COUNT(*) as count FROM owner_auth").catch(() => null);
  return (any?.count ?? 0) === 0;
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

export type OwnerAuthSource = "d1" | null;

/** "d1" quando o tenant tem linha em `owner_auth`; null quando não tem. */
export async function ownerAuthSource(_c: unknown, tenant: string): Promise<OwnerAuthSource> {
  const row = await getOwnerAuth(tenant);
  return row ? "d1" : null;
}

/** Segredo que assina os tokens do tenant (gerado na criação, no D1). */
export async function resolveOwnerSecret(_c: unknown, tenant: string): Promise<string | null> {
  const row = await getOwnerAuth(tenant);
  return row?.jwt_secret ?? null;
}

/** Confere o PIN do tenant. Um hash no formato antigo é refeito em PBKDF2. */
export async function verifyOwnerPin(_c: unknown, tenant: string, pin: string): Promise<boolean> {
  const row = await getOwnerAuth(tenant);
  if (!row || !row.pin_hash) return false;
  if (!(await verifyPin(pin, row.pin_hash))) return false;
  if (hashLegado(row.pin_hash)) {
    await run("UPDATE owner_auth SET pin_hash = ? WHERE tenant_id = ?", [await hashPin(pin), tenant]).catch(() => undefined);
  }
  return true;
}

/**
 * Guarda das rotas do dono. Retorna `null` quando autorizado, ou um
 * `Response` 401 quando não. O token só vale se foi assinado com o segredo
 * deste tenant e traz este tenant no claim.
 */
export async function requireOwner(c: {
  env?: Record<string, unknown>;
  req?: { header?: (name: string) => string | undefined };
  json?: (body: unknown, status: number) => Response;
}, tenant: string): Promise<Response | null> {
  const negado = () => (c.json
    ? c.json({ error: "Não autorizado — faça login como dono." }, 401)
    : new Response(JSON.stringify({ error: "Não autorizado." }), { status: 401 }));
  const secret = await resolveOwnerSecret(c, tenant);
  if (!secret) return negado();
  const auth = c.req?.header?.("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token || !(await verifyOwnerToken(token, secret, tenant))) return negado();
  return null;
}
