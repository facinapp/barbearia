-- Segurança antes da venda no thelinkpays (20/12/2026).
--
-- Para bancos NOVOS, schema.sql já cria tudo. Para bancos EXISTENTES,
-- aplicar na ordem, uma instrução por vez:
--   wrangler d1 execute db-barbearia --remote --command "<instrução>"
--
-- O que muda:
--  - Pix por barbearia (antes vinha de FACIN_PIX_* do Worker, igual para
--    todas as barbearias). Quem usava o Pix do Worker no tenant piloto
--    continua com ele; as outras barbearias cadastram o próprio Pix.
--  - Troca de endereço registrada (só uma vez, antes de pagar).
--  - Tabela de tentativas para o limite de login e de cadastro.
--  - conta_id dos tenants novos passa a ser aleatório (feito no código;
--    os existentes continuam com o valor atual, que nenhum tenant novo
--    consegue mais repetir).
ALTER TABLE configuracoes ADD COLUMN pix_chave TEXT NOT NULL DEFAULT '';
ALTER TABLE configuracoes ADD COLUMN pix_nome TEXT NOT NULL DEFAULT '';
ALTER TABLE configuracoes ADD COLUMN pix_cidade TEXT NOT NULL DEFAULT '';
ALTER TABLE tenants ADD COLUMN slug_trocado_em TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS tentativas_login (chave TEXT PRIMARY KEY, tentativas INTEGER NOT NULL DEFAULT 0, janela_inicio INTEGER NOT NULL DEFAULT 0, bloqueado_ate INTEGER NOT NULL DEFAULT 0);
