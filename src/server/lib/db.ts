/**
 * Acesso ao D1 — re-exporta o binding do Clawnify e soma o filtro de tenant.
 *
 * Toda query de negócio passa por aqui ou pelos módulos de rotas, sempre com
 * `tenant_id = ?`. O alias do filtro é o alias da tabela na query.
 */
export { initDB, query, get, run } from "@clawnify/db";

/** Fragmento `alias.tenant_id = ?` para compor o WHERE com o tenant do pedido. */
export function tenantClause(alias: string): string {
  return `${alias}.tenant_id = ?`;
}
