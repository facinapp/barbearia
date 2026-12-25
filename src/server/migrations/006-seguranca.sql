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
--  - Barbearia antiga com acesso (owner_auth) e sem linha em `tenants` ganha
--    a linha (conta_id = tenant_id, a mesma conta que o main usa). Sem ela,
--    as rotas abertas respondem 404 e o endereço podia ser tomado.
--    Rodar DEPOIS da 005 (precisa de conta_id) e do ALTER de slug_trocado_em.
--  - Endereços antigos (`slugs_antigos`): depois de uma troca, o slug de
--    antes fica reservado para sempre (rodada 3). Última instrução do
--    arquivo: conferir com
--    SELECT name FROM sqlite_master WHERE name = 'slugs_antigos'.
--  - conta_id dos tenants novos passa a ser aleatório (feito no código;
--    os existentes continuam com o valor atual, que nenhum tenant novo
--    consegue mais repetir).
ALTER TABLE configuracoes ADD COLUMN pix_chave TEXT NOT NULL DEFAULT '';
ALTER TABLE configuracoes ADD COLUMN pix_nome TEXT NOT NULL DEFAULT '';
ALTER TABLE configuracoes ADD COLUMN pix_cidade TEXT NOT NULL DEFAULT '';
ALTER TABLE tenants ADD COLUMN slug_trocado_em TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS tentativas_login (chave TEXT PRIMARY KEY, tentativas INTEGER NOT NULL DEFAULT 0, janela_inicio INTEGER NOT NULL DEFAULT 0, bloqueado_ate INTEGER NOT NULL DEFAULT 0);
INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp, conta_id, slug_trocado_em) SELECT tenant_id, '', '', tenant_id, '' FROM owner_auth WHERE tenant_id NOT IN (SELECT tenant_id FROM tenants);
CREATE TABLE IF NOT EXISTS slugs_antigos (slug TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, trocado_em TEXT DEFAULT (datetime('now')));
