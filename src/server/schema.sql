-- Clients (customers who book appointments)
CREATE TABLE IF NOT EXISTS clients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  name TEXT NOT NULL,
  email TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  nao_receber_whatsapp INTEGER NOT NULL DEFAULT 0,
  assinante_clube INTEGER NOT NULL DEFAULT 0,
  clube_desde TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

-- Staff members (stylists, therapists, technicians, etc.)
CREATE TABLE IF NOT EXISTS staff (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  name TEXT NOT NULL,
  email TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  title TEXT DEFAULT '',
  color TEXT NOT NULL DEFAULT '#7c3aed',
  active INTEGER NOT NULL DEFAULT 1,
  comissao_percent REAL NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);

-- Services offered (haircut, massage, manicure, etc.)
CREATE TABLE IF NOT EXISTS services (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  duration INTEGER NOT NULL DEFAULT 60,
  price REAL NOT NULL DEFAULT 0,
  color TEXT NOT NULL DEFAULT '#6b7280',
  category TEXT DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now'))
);

-- Appointments (bookings)
CREATE TABLE IF NOT EXISTS appointments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  identifier TEXT NOT NULL UNIQUE,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  staff_id INTEGER REFERENCES staff(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'booked',
  scheduled_date TEXT NOT NULL DEFAULT (date('now')),
  start_time TEXT NOT NULL DEFAULT '09:00',
  end_time TEXT NOT NULL DEFAULT '10:00',
  total_price REAL NOT NULL DEFAULT 0,
  forma_pagamento TEXT DEFAULT '',
  comissao_valor REAL NOT NULL DEFAULT 0,
  sinal_valor REAL NOT NULL DEFAULT 0,
  sinal_status TEXT NOT NULL DEFAULT '',
  sinal_pix TEXT DEFAULT '',
  clube_cortesia INTEGER NOT NULL DEFAULT 0,
  notes TEXT DEFAULT '',
  is_recurring INTEGER NOT NULL DEFAULT 0,
  recurrence_interval TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

-- Services included in an appointment (many-to-many)
CREATE TABLE IF NOT EXISTS appointment_services (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  appointment_id INTEGER NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
  service_id INTEGER NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  price REAL NOT NULL DEFAULT 0,
  duration INTEGER NOT NULL DEFAULT 60
);

-- Appointment notes / activity log
CREATE TABLE IF NOT EXISTS appointment_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  appointment_id INTEGER NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);

-- Blocked time slots (breaks, days off, lunch, etc.)
CREATE TABLE IF NOT EXISTS blocked_slots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  blocked_date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  reason TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);

-- Products (inventory: shampoo, creams, tools, etc.)
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  name TEXT NOT NULL,
  brand TEXT DEFAULT '',
  category TEXT DEFAULT '',
  sku TEXT DEFAULT '',
  price REAL NOT NULL DEFAULT 0,
  cost REAL NOT NULL DEFAULT 0,
  stock INTEGER NOT NULL DEFAULT 0,
  low_stock_alert INTEGER NOT NULL DEFAULT 5,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

-- Mensagens por WhatsApp (disparo manual via wa.me — o app nunca envia
-- sozinho; o dono toca e o WhatsApp abre no celular dele, com a mensagem
-- pronta). Uma mensagem + um envio por cliente, com status próprio.
CREATE TABLE IF NOT EXISTS mensagens_agendadas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  mensagem TEXT NOT NULL,
  agendar_para TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'para_enviar',
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS mensagem_envios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  mensagem_id INTEGER NOT NULL REFERENCES mensagens_agendadas(id) ON DELETE CASCADE,
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'para_enviar',
  enviado_em TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);

-- Auth do dono (fase 2) — uma linha por tenant. O PIN vive SÓ como hash
-- (sal$sha256) e o segredo JWT é gerado pelo servidor na primeira entrada.
-- Quando FACIN_OWNER_PIN + FACIN_JWT_SECRET existem no ambiente, o ambiente
-- manda e esta tabela nem é consultada.
CREATE TABLE IF NOT EXISTS owner_auth (
  tenant_id TEXT PRIMARY KEY,
  pin_hash TEXT NOT NULL,
  jwt_secret TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

-- Configurações da barbearia (fase 2) — uma linha por tenant. `horarios`
-- é JSON: { "0": { "aberto": false, "inicio": "09:00", "fim": "18:00" },
-- ... "6": {...} }, dia 0 = domingo. Sem linha, valem os padrões
-- (seg–sáb 09:00–18:00, domingo fechado, antecedência 60 min, intervalo 30).
CREATE TABLE IF NOT EXISTS configuracoes (
  tenant_id TEXT PRIMARY KEY,
  nome TEXT NOT NULL DEFAULT '',
  whatsapp TEXT NOT NULL DEFAULT '',
  endereco TEXT NOT NULL DEFAULT '',
  antecedencia_minima_min INTEGER NOT NULL DEFAULT 60,
  intervalo_min INTEGER NOT NULL DEFAULT 30,
  horarios TEXT NOT NULL DEFAULT '{}',
  lembrete_janelas TEXT NOT NULL DEFAULT '[1440,120]',
  retorno_dias INTEGER NOT NULL DEFAULT 30,
  sinal_tipo TEXT NOT NULL DEFAULT 'nenhum',
  sinal_valor REAL NOT NULL DEFAULT 0,
  clube_nome TEXT NOT NULL DEFAULT '',
  clube_preco REAL NOT NULL DEFAULT 0,
  clube_cortes_mes INTEGER NOT NULL DEFAULT 0,
  clube_ativo INTEGER NOT NULL DEFAULT 0,
  -- Pix da PRÓPRIA barbearia (nunca da facin): sem chave, sem Pix na agenda.
  pix_chave TEXT NOT NULL DEFAULT '',
  pix_nome TEXT NOT NULL DEFAULT '',
  pix_cidade TEXT NOT NULL DEFAULT '',
  updated_at TEXT DEFAULT (datetime('now'))
);

-- Folgas fixas por profissional (fase 2): dia da semana (0 = domingo)
-- em que o profissional nunca atende. Bloqueios de data única continuam
-- em blocked_slots.
CREATE TABLE IF NOT EXISTS folgas_profissional (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  staff_id INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  dia_semana INTEGER NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);

-- Fila de WhatsApp MANUAL (fase 3) — o app NUNCA envia sozinho. Cada
-- linha é um toque do dono: "Confirmar no WhatsApp" / "Enviar no WhatsApp",
-- que abre o wa.me no celular dele com a mensagem pronta. `tipo` =
-- confirmacao (o agendamento acabou de ser criado) ou lembrete (uma janela
-- antes do horário, ex. 1 dia / 2h). A unicidade (tenant, agendamento, tipo,
-- janela) é a idempotência da fila: gerar 2x não duplica. `status` =
-- pendente | enviado | cancelado | ignorado_optout.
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

-- Venda de produtos no atendimento (fase 3): uma linha por produto vendido,
-- com o preço travado na venda. A baixa de estoque acontece na venda — nunca
-- abaixo de zero (o servidor recusa quando não há estoque).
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

-- Pagamento do clube registrado à mão (fase 3): sem cobrança recorrente
-- automática. `mes` é AAAA-MM, o mês que o pagamento cobre.
CREATE TABLE IF NOT EXISTS clube_pagamentos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  mes TEXT NOT NULL DEFAULT '',
  valor REAL NOT NULL DEFAULT 0,
  forma_pagamento TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);

-- Registro de barbearias cadastradas (fase 3): um tenant por linha, criado
-- pelo cadastro público. O isolamento continua sendo o tenant_id em todas
-- as tabelas; esta tabela só registra quem existe e quando entrou.
CREATE TABLE IF NOT EXISTS tenants (
  tenant_id TEXT PRIMARY KEY,
  nome TEXT NOT NULL DEFAULT '',
  whatsapp TEXT NOT NULL DEFAULT '',
  -- Conta no thelinkpays: id aleatório gerado na criação. Não muda com o slug
  -- e nunca se repete (tenants antigos guardam o slug da criação).
  conta_id TEXT NOT NULL DEFAULT '',
  -- Quando o dono trocou o endereço (só pode uma vez, antes de pagar).
  slug_trocado_em TEXT NOT NULL DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);

-- Contas de dono por tenant (fase 3, correção 3): login com Google ou
-- e-mail/senha. `senha_hash` usa o mesmo formato sal$sha256 do PIN (nunca
-- em texto claro); `google_sub` é o identificador estável da conta Google.
-- Uma conta por tenant nesta fase (o dono). O login por PIN da fase 2
-- continua existindo para o tenant piloto (owner_auth).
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

-- Auto-incrementing identifier counter
CREATE TABLE IF NOT EXISTS _meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
-- Seed rows (the _meta counter rows and the example staff / services /
-- clients / products) moved into the app: see src/server/seed.ts. Clawnify
-- applies this file as DDL only, so any INSERT here fails the whole deploy.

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

-- Indexes
CREATE INDEX IF NOT EXISTS idx_appointments_client ON appointments(client_id);
CREATE INDEX IF NOT EXISTS idx_appointments_staff ON appointments(staff_id);
CREATE INDEX IF NOT EXISTS idx_appointments_date ON appointments(scheduled_date);
CREATE INDEX IF NOT EXISTS idx_appointments_status ON appointments(status);
CREATE INDEX IF NOT EXISTS idx_appointment_services_apt ON appointment_services(appointment_id);
CREATE INDEX IF NOT EXISTS idx_appointment_notes_apt ON appointment_notes(appointment_id);
CREATE INDEX IF NOT EXISTS idx_blocked_slots_staff ON blocked_slots(staff_id);
CREATE INDEX IF NOT EXISTS idx_blocked_slots_date ON blocked_slots(blocked_date);
CREATE INDEX IF NOT EXISTS idx_clients_name ON clients(name);
CREATE INDEX IF NOT EXISTS idx_clients_tenant ON clients(tenant_id);
CREATE INDEX IF NOT EXISTS idx_staff_tenant ON staff(tenant_id);
CREATE INDEX IF NOT EXISTS idx_services_tenant ON services(tenant_id);
CREATE INDEX IF NOT EXISTS idx_appointments_tenant_date ON appointments(tenant_id, scheduled_date);
CREATE INDEX IF NOT EXISTS idx_appointment_services_tenant ON appointment_services(tenant_id);
CREATE INDEX IF NOT EXISTS idx_appointment_notes_tenant ON appointment_notes(tenant_id);
CREATE INDEX IF NOT EXISTS idx_blocked_slots_tenant ON blocked_slots(tenant_id, blocked_date);
CREATE INDEX IF NOT EXISTS idx_products_tenant ON products(tenant_id);
CREATE INDEX IF NOT EXISTS idx_products_category ON products(category);
CREATE INDEX IF NOT EXISTS idx_services_category ON services(category);
CREATE INDEX IF NOT EXISTS idx_mensagens_tenant ON mensagens_agendadas(tenant_id);
CREATE INDEX IF NOT EXISTS idx_mensagem_envios_tenant ON mensagem_envios(tenant_id);
CREATE INDEX IF NOT EXISTS idx_mensagem_envios_mensagem ON mensagem_envios(mensagem_id);
CREATE INDEX IF NOT EXISTS idx_configuracoes_tenant ON configuracoes(tenant_id);
CREATE INDEX IF NOT EXISTS idx_lembretes_fila_tenant ON lembretes_fila(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_lembretes_fila_apt ON lembretes_fila(appointment_id);
CREATE INDEX IF NOT EXISTS idx_vendas_tenant ON vendas_produtos(tenant_id, appointment_id);
CREATE INDEX IF NOT EXISTS idx_clube_pagamentos_tenant ON clube_pagamentos(tenant_id, client_id);
CREATE INDEX IF NOT EXISTS idx_folgas_tenant_staff ON folgas_profissional(tenant_id, staff_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_folgas_unica ON folgas_profissional(tenant_id, staff_id, dia_semana);

-- Limite de tentativas (login por PIN/senha e cadastro). Uma linha por
-- chave ("pin:<tenant>", "senha:<email>", "ip:<ip>", "comecar:<ip>").
-- Tempos em milissegundos desde 1970.
CREATE TABLE IF NOT EXISTS tentativas_login (
  chave TEXT PRIMARY KEY,
  tentativas INTEGER NOT NULL DEFAULT 0,
  janela_inicio INTEGER NOT NULL DEFAULT 0,
  bloqueado_ate INTEGER NOT NULL DEFAULT 0
);

-- Endereços que uma barbearia já usou e trocou (um por troca). Ficam
-- reservados para sempre: cadastro e troca de endereço tratam o slug como
-- "em uso", e as rotas abertas respondem 404 nele (não há linha em tenants).
-- Cartão, QR e links antigos nunca abrem a agenda nem o Pix de outra loja.
CREATE TABLE IF NOT EXISTS slugs_antigos (
  slug TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  trocado_em TEXT DEFAULT (datetime('now'))
);
