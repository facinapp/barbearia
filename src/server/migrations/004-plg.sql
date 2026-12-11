-- Onda PLG (11/12/2026): plano por barbearia (grátis/pago, ativação manual)
-- e uso mensal de agendamentos concluídos, base do soft-paywall.
--
-- Para bancos NOVOS, schema.sql já cria tudo. Para bancos EXISTENTES
-- (staging/produção), aplicar estas instruções na ordem, uma por vez,
-- via `wrangler d1 execute --remote --command "<instrução>"` ou
-- `cf_d1.py query <uuid> "<instrução>"`. Todas usam IF NOT EXISTS: rodar
-- de novo não muda nada. Nenhuma barbearia existente perde acesso: sem
-- linha em tenant_plano vale o grátis, com o uso do mês começando em zero.
-- Plano por barbearia (PLG). Sem linha = plano grátis. Ativação do pago é
-- MANUAL (suporte), registrada aqui; não há gateway nem cobrança automática.
CREATE TABLE IF NOT EXISTS tenant_plano (
  tenant_id TEXT PRIMARY KEY,
  plano TEXT NOT NULL DEFAULT 'gratis' CHECK (plano IN ('gratis', 'pago')),
  ativado_em TEXT NOT NULL DEFAULT '',
  origem TEXT NOT NULL DEFAULT 'manual',
  ativado_por TEXT NOT NULL DEFAULT '',
  observacao TEXT NOT NULL DEFAULT '',
  usuarios_extras INTEGER NOT NULL DEFAULT 0,
  unidades_extras INTEGER NOT NULL DEFAULT 0,
  carencia_inicio TEXT NOT NULL DEFAULT '',
  carencia_mes TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

-- Uso mensal da métrica do plano: uma linha por agendamento CONCLUÍDO.
-- O índice único torna a contagem idempotente; o mês é o do relógio da
-- barbearia (America/Sao_Paulo), gravado no momento da conclusão.
CREATE TABLE IF NOT EXISTS uso_mensal (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  metrica TEXT NOT NULL,
  registro_id INTEGER NOT NULL,
  mes TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_uso_mensal_registro ON uso_mensal(tenant_id, metrica, registro_id);
CREATE INDEX IF NOT EXISTS idx_uso_mensal_mes ON uso_mensal(tenant_id, metrica, mes);
