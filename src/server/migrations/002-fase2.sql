-- Fase 2 (06/12/2026): auth do dono no D1, configurações, folgas,
-- comissão por profissional e forma de pagamento no agendamento.
--
-- Para bancos NOVOS, schema.sql já cria tudo. Para bancos EXISTENTES
-- (staging/produção), aplicar estas instruções na ordem, uma por vez,
-- via `wrangler d1 execute --remote --command "<instrução>"` ou
-- `cf_d1.py query <uuid> "<instrução>"`. O erro "duplicate column name"
-- numa instrução ALTER significa que ela já foi aplicada — pode ignorar.
CREATE TABLE IF NOT EXISTS owner_auth (
  tenant_id TEXT PRIMARY KEY,
  pin_hash TEXT NOT NULL,
  jwt_secret TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS configuracoes (
  tenant_id TEXT PRIMARY KEY,
  nome TEXT NOT NULL DEFAULT '',
  whatsapp TEXT NOT NULL DEFAULT '',
  endereco TEXT NOT NULL DEFAULT '',
  antecedencia_minima_min INTEGER NOT NULL DEFAULT 60,
  intervalo_min INTEGER NOT NULL DEFAULT 30,
  horarios TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS folgas_profissional (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  dia_semana INTEGER NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_configuracoes_tenant ON configuracoes(tenant_id);
CREATE INDEX IF NOT EXISTS idx_folgas_tenant_staff ON folgas_profissional(tenant_id, staff_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_folgas_unica ON folgas_profissional(tenant_id, staff_id, dia_semana);
ALTER TABLE staff ADD COLUMN comissao_percent REAL NOT NULL DEFAULT 0;
ALTER TABLE appointments ADD COLUMN forma_pagamento TEXT DEFAULT '';
ALTER TABLE appointments ADD COLUMN comissao_valor REAL NOT NULL DEFAULT 0;
