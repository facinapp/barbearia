-- Fase 3 (06/12/2026): WhatsApp MANUAL (fila de confirmação/lembrete, sem
-- API e sem envio automático), retenção (sinal via Pix, clube, venda de
-- produtos, retorno) e cadastro de barbearias (tenants).
--
-- Para bancos NOVOS, schema.sql já cria tudo. Para bancos EXISTENTES
-- (staging/produção), aplicar estas instruções na ordem, uma por vez,
-- via `wrangler d1 execute --remote --command "<instrução>"` ou
-- `cf_d1.py query <uuid> "<instrução>"`. O erro "duplicate column name"
-- numa instrução ALTER significa que ela já foi aplicada — pode ignorar.
CREATE TABLE IF NOT EXISTS lembretes_fila (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  appointment_id INTEGER NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL DEFAULT 'lembrete',
  janela_min INTEGER,
  mensagem TEXT NOT NULL DEFAULT '',
  enviar_apos TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pendente',
  enviado_em TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_lembretes_fila_unico
  ON lembretes_fila(tenant_id, appointment_id, tipo, janela_min);
CREATE INDEX IF NOT EXISTS idx_lembretes_fila_tenant ON lembretes_fila(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_lembretes_fila_apt ON lembretes_fila(appointment_id);
CREATE TABLE IF NOT EXISTS vendas_produtos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  appointment_id INTEGER NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  quantidade INTEGER NOT NULL DEFAULT 1,
  preco_unitario REAL NOT NULL DEFAULT 0,
  forma_pagamento TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_vendas_tenant ON vendas_produtos(tenant_id, appointment_id);
CREATE TABLE IF NOT EXISTS clube_pagamentos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  mes TEXT NOT NULL DEFAULT '',
  valor REAL NOT NULL DEFAULT 0,
  forma_pagamento TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_clube_pagamentos_tenant ON clube_pagamentos(tenant_id, client_id);
CREATE TABLE IF NOT EXISTS tenant_contas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  nome TEXT NOT NULL DEFAULT '',
  senha_hash TEXT NOT NULL DEFAULT '',
  google_sub TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_tenant_contas_tenant ON tenant_contas(tenant_id);
CREATE INDEX IF NOT EXISTS idx_tenant_contas_google ON tenant_contas(google_sub);
CREATE TABLE IF NOT EXISTS tenants (
  tenant_id TEXT PRIMARY KEY,
  nome TEXT NOT NULL DEFAULT '',
  whatsapp TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);
ALTER TABLE clients ADD COLUMN nao_receber_whatsapp INTEGER NOT NULL DEFAULT 0;
ALTER TABLE clients ADD COLUMN assinante_clube INTEGER NOT NULL DEFAULT 0;
ALTER TABLE clients ADD COLUMN clube_desde TEXT DEFAULT '';
ALTER TABLE appointments ADD COLUMN sinal_valor REAL NOT NULL DEFAULT 0;
ALTER TABLE appointments ADD COLUMN sinal_status TEXT NOT NULL DEFAULT '';
ALTER TABLE appointments ADD COLUMN sinal_pix TEXT DEFAULT '';
ALTER TABLE appointments ADD COLUMN clube_cortesia INTEGER NOT NULL DEFAULT 0;
ALTER TABLE configuracoes ADD COLUMN lembrete_janelas TEXT NOT NULL DEFAULT '[1440,120]';
ALTER TABLE configuracoes ADD COLUMN retorno_dias INTEGER NOT NULL DEFAULT 30;
ALTER TABLE configuracoes ADD COLUMN sinal_tipo TEXT NOT NULL DEFAULT 'nenhum';
ALTER TABLE configuracoes ADD COLUMN sinal_valor REAL NOT NULL DEFAULT 0;
ALTER TABLE configuracoes ADD COLUMN clube_nome TEXT NOT NULL DEFAULT '';
ALTER TABLE configuracoes ADD COLUMN clube_preco REAL NOT NULL DEFAULT 0;
ALTER TABLE configuracoes ADD COLUMN clube_cortes_mes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE configuracoes ADD COLUMN clube_ativo INTEGER NOT NULL DEFAULT 0;
