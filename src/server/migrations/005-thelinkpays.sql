-- thelinkpays (20/12/2026): conta de cobrança estável por barbearia.
--
-- O tenant_id é o slug da página pública e muda quando o dono troca o
-- endereço. A conta no thelinkpays não pode mudar junto, então fica numa
-- coluna própria, preenchida com o tenant_id da criação.
--
-- Para bancos NOVOS, schema.sql já cria a coluna. Para bancos EXISTENTES,
-- aplicar na ordem, uma instrução por vez:
--   wrangler d1 execute db-barbearia --remote --command "<instrução>"
ALTER TABLE tenants ADD COLUMN conta_id TEXT NOT NULL DEFAULT '';
UPDATE tenants SET conta_id = tenant_id WHERE conta_id = '';
