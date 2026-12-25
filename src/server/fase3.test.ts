import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { before, test } from "node:test";
import { comoDono } from "./test-helpers.ts";

// Fase 3 — mesmo padrão de harness da fase 2 (bundle das rotas reais).
const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve("vite"))("esbuild");
let bundle: string;
let scenario = 0;
before(async () => {
  const result = await build({
    entryPoints: [new URL("./index.ts", import.meta.url).pathname],
    bundle: true, platform: "node", format: "esm", write: false,
  });
  bundle = `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`;
});

const SUPORTE = "segredo-do-suporte-fase3";

async function setup(t: { after: (fn: () => void) => void }, extraEnv: Record<string, string> = { FACIN_SUPORTE_TOKEN: SUPORTE }) {
  const { default: app } = await import(`${bundle}#${scenario++}`);
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(readFileSync(new URL("./schema.sql", import.meta.url), "utf8"));
  const env = {
    ...extraEnv,
    STORAGE: { async query(sql: string, params: any[] = []) {
      const stmt = db.prepare(sql);
      if (stmt.columns().length) return { rows: stmt.all(...params) };
      const result = stmt.run(...params);
      return { rows: [], meta: { changes: result.changes, last_row_id: Number(result.lastInsertRowid) } };
    } },
  };
  const call = async (method: string, path: string, body?: object, headers?: Record<string, string>) => {
    const response = await app.request(path, {
      method, headers: { "content-type": "application/json", ...(await comoDono(db, path, headers)) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }, env);
    return { status: response.status, body: await response.json() };
  };
  return { db, call };
}

const BOOK = (patch: object = {}) => ({
  servico_ids: [1], profissional_id: 1, data: "2027-01-15",
  horario: "10:00", nome: "Carlos Silva", telefone: "(11) 99999-9999", ...patch,
});

function horariosAbertos(): Record<string, { aberto: boolean; inicio: string; fim: string }> {
  const h: Record<string, { aberto: boolean; inicio: string; fim: string }> = {};
  for (let d = 0; d <= 6; d++) h[String(d)] = { aberto: true, inicio: "09:00", fim: "18:00" };
  return h;
}

// ── 1. Fila manual de WhatsApp ─────────────────────────────────────

test("fila: agendar cria 1 confirmação + 1 lembrete por janela, com hora certa e link wa.me", async (t) => {
  const { db, call } = await setup(t);
  const criado = await call("POST", "/api/public/agendamentos", BOOK());
  assert.equal(criado.status, 201, JSON.stringify(criado.body));
  // Janelas padrão: 1 dia (1440) e 2h (120) antes de 2027-01-15 10:00.
  const rows = db.prepare("SELECT tipo, janela_min, enviar_apos, status FROM lembretes_fila ORDER BY tipo, janela_min").all() as { tipo: string; janela_min: number | null; enviar_apos: string; status: string }[];
  assert.equal(rows.length, 3);
  const conf = rows.find((r) => r.tipo === "confirmacao")!;
  assert.equal(conf.status, "pendente");
  const lemb1d = rows.find((r) => r.janela_min === 1440)!;
  assert.equal(lemb1d.enviar_apos, "2027-01-14T10:00");
  const lemb2h = rows.find((r) => r.janela_min === 120)!;
  assert.equal(lemb2h.enviar_apos, "2027-01-15T08:00");

  const fila = await call("GET", "/api/lembretes");
  assert.equal(fila.status, 200);
  assert.equal(fila.body.whatsapp_manual, true);
  assert.equal(fila.body.confirmacoes.length, 1);
  assert.equal(fila.body.lembretes.length, 2);
  assert.ok(fila.body.confirmacoes[0].whatsapp_link.startsWith("https://wa.me/5511999999999?text="));
  assert.match(fila.body.confirmacoes[0].mensagem, /Olá, Carlos!/);
  assert.match(fila.body.confirmacoes[0].mensagem, /confirmado/);

  // Gerar de novo não duplica (idempotência da fila).
  const gerar = await call("POST", "/api/lembretes/gerar", {});
  assert.equal(gerar.status, 200);
  const rows2 = db.prepare("SELECT COUNT(*) as n FROM lembretes_fila").get() as { n: number };
  assert.equal(rows2.n, 3);
});

test("fila: marcar confirmação como enviada confirma o agendamento; cancelar cancela a fila", async (t) => {
  const { call } = await setup(t);
  const criado = await call("POST", "/api/public/agendamentos", BOOK());
  assert.equal(criado.status, 201);
  const fila = await call("GET", "/api/lembretes");
  const conf = fila.body.confirmacoes[0];
  assert.equal((await call("POST", `/api/lembretes/${conf.id}/enviado`, {})).status, 200);
  const detalhe = await call("GET", "/api/appointments/1");
  assert.equal(detalhe.body.appointment.status, "confirmed");
  const filaDepois = await call("GET", "/api/lembretes");
  assert.equal(filaDepois.body.enviados.length, 1);

  // Cancelar o agendamento cancela os lembretes pendentes.
  const criado2 = await call("POST", "/api/public/agendamentos", BOOK({ horario: "11:00", telefone: "(11) 98888-1111", nome: "Outro" }));
  assert.equal(criado2.status, 201);
  const cod2: string = criado2.body.appointment.identifier;
  assert.equal((await call("POST", `/api/public/agendamentos/${cod2}/cancelar`, { telefone: "(11) 98888-1111" })).status, 200);
  const fila2 = await call("GET", "/api/lembretes");
  assert.equal(fila2.body.lembretes.filter((f: { identifier: string }) => f.identifier === cod2).length, 0);
});

test("fila: opt-out não gera linha nenhuma; janela configurável muda a fila", async (t) => {
  const { db, call } = await setup(t);
  // Cliente 1 (João Silva, seed) com opt-out.
  assert.equal((await call("PUT", "/api/clients/1", { nao_receber_whatsapp: 1 })).status, 200);
  const criado = await call("POST", "/api/public/agendamentos", BOOK({ telefone: "(11) 99999-0001", nome: "João Silva" }));
  assert.equal(criado.status, 201);
  const n = db.prepare("SELECT COUNT(*) as n FROM lembretes_fila").get() as { n: number };
  assert.equal(n.n, 0);

  // Só a janela de 30 min: 1 confirmação + 1 lembrete.
  await call("PUT", "/api/settings", { lembrete_janelas: [30] });
  const criado2 = await call("POST", "/api/public/agendamentos", BOOK({ horario: "11:00", telefone: "(11) 98888-2222", nome: "Novo" }));
  assert.equal(criado2.status, 201);
  const rows = db.prepare("SELECT janela_min FROM lembretes_fila WHERE tipo = 'lembrete'").all() as { janela_min: number }[];
  assert.deepEqual(rows.map((r) => r.janela_min), [30]);
  // Janela inválida é recusada.
  assert.equal((await call("PUT", "/api/settings", { lembrete_janelas: [5] })).status, 400);
  assert.equal((await call("PUT", "/api/settings", { lembrete_janelas: [30, 120, 1440, 60] })).status, 400);
});

// ── 2. Sinal via Pix ───────────────────────────────────────────────

test("sinal: fixo sem chave Pix não quebra o agendamento (isento); com chave, gera Pix do sinal e confirma à mão", async (t) => {
  const { call } = await setup(t);
  await call("PUT", "/api/settings", { sinal_tipo: "fixo", sinal_valor: 20 });
  const semPix = await call("POST", "/api/public/agendamentos", BOOK());
  assert.equal(semPix.status, 201, JSON.stringify(semPix.body));
  assert.equal(semPix.body.sinal_valor, 20);
  assert.equal(semPix.body.sinal_status, "isento");
  assert.equal(semPix.body.sinal_indisponivel, true);
  assert.equal(semPix.body.pix_copia_cola, null);
  // Sem sinal aguardando, confirmar dá 400.
  assert.equal((await call("POST", "/api/appointments/1/sinal-confirmado", {})).status, 400);

  const { call: callPix } = await setup(t, { FACIN_PIX_CHAVE: "123e4567-e89b-12d3-a456-426614174000" });
  await callPix("PUT", "/api/settings", { sinal_tipo: "percentual", sinal_valor: 50 });
  const comPix = await callPix("POST", "/api/public/agendamentos", BOOK());
  assert.equal(comPix.status, 201, JSON.stringify(comPix.body));
  assert.equal(comPix.body.sinal_valor, 25); // 50% de R$ 50
  assert.equal(comPix.body.sinal_status, "aguardando");
  assert.equal(comPix.body.sinal_indisponivel, false);
  assert.ok(typeof comPix.body.pix_copia_cola === "string" && comPix.body.pix_copia_cola.startsWith("000201"));
  assert.equal((await callPix("POST", "/api/appointments/1/sinal-confirmado", {})).status, 200);
  const detalhe = await callPix("GET", "/api/appointments/1");
  assert.equal(detalhe.body.appointment.sinal_status, "confirmado");
  assert.equal((await callPix("POST", "/api/appointments/1/sinal-confirmado", {})).status, 400);
});

// ── 3. Clube de assinaturas ────────────────────────────────────────

test("clube: a agenda aberta não usa a cortesia; o dono aplica no painel até os cortes inclusos", async (t) => {
  const { call } = await setup(t);
  await call("PUT", "/api/settings", { clube_ativo: true, clube_nome: "Clube do Corte", clube_preco: 99, clube_cortes_mes: 2 });
  await call("PUT", "/api/clients/1", { assinante_clube: 1 });
  // Cliente 1 é o João Silva, telefone (11) 99999-0001 no seed. Quem sabe o
  // telefone dele agenda, mas paga normal: a cortesia não sai sozinha.
  const b1 = await call("POST", "/api/public/agendamentos", BOOK({ telefone: "(11) 99999-0001", nome: "João Silva" }));
  assert.equal(b1.status, 201, JSON.stringify(b1.body));
  assert.equal(b1.body.total_price, 50);
  assert.equal(b1.body.clube_cortesia, false);
  // O dono confere a pessoa e aplica a cortesia.
  const c1 = await call("POST", "/api/appointments/1/cortesia-clube");
  assert.equal(c1.status, 200, JSON.stringify(c1.body));
  assert.equal((await call("GET", "/api/appointments/1")).body.appointment.total_price, 0);
  assert.equal((await call("PUT", "/api/appointments/1", { status: "completed", forma_pagamento: "pix" })).status, 200);
  const b2 = await call("POST", "/api/public/agendamentos", BOOK({ data: "2027-01-16", telefone: "(11) 99999-0001", nome: "João Silva" }));
  assert.equal((await call("POST", "/api/appointments/2/cortesia-clube")).status, 200);
  assert.equal(b2.status, 201);
  // Terceiro corte no mês: cortesia esgotada, a rota recusa e cobra R$ 50.
  const b3 = await call("POST", "/api/public/agendamentos", BOOK({ data: "2027-01-18", telefone: "(11) 99999-0001", nome: "João Silva" }));
  assert.equal(b3.status, 201, JSON.stringify(b3.body));
  assert.equal((await call("POST", "/api/appointments/3/cortesia-clube")).status, 400);
  assert.equal((await call("GET", "/api/appointments/3")).body.appointment.total_price, 50);
  // Cliente que não é assinante nunca ganha cortesia.
  const b4 = await call("POST", "/api/public/agendamentos", BOOK({ data: "2027-01-19", telefone: "(11) 98888-1234", nome: "Avulso" }));
  assert.equal(b4.status, 201);
  assert.equal((await call("POST", "/api/appointments/4/cortesia-clube")).status, 400);
  // Uso do clube no mês corrente (hoje é 2026-12; os agendamentos de
  // teste são de 2027-01, então o mês corrente está zerado — o controle
  // de uso já foi provado acima pelo 3º agendamento).
  const uso = await call("GET", "/api/clients/1/clube");
  assert.equal(uso.body.usados, 0);
  assert.equal(uso.body.restantes, 2);
  // Pagamento do clube registrado à mão.
  const pag = await call("POST", "/api/clients/1/clube-pagamento", { forma_pagamento: "pix" });
  assert.equal(pag.status, 201);
  assert.equal(pag.body.valor, 99);
  assert.equal(pag.body.mes, "2026-12");
});

// ── 4. Venda de produtos ───────────────────────────────────────────

test("vendas: baixa o estoque, soma no caixa e recusa acima do estoque", async (t) => {
  const { db, call } = await setup(t);
  const { todayBusiness } = await import("../shared/business-time.ts");
  const hojeISO = todayBusiness();
  const criado = await call("POST", "/api/appointments", {
    client_id: 1, staff_id: 1, scheduled_date: hojeISO, start_time: "10:00", service_ids: [1],
  });
  assert.equal(criado.status, 201);
  const id = criado.body.appointment.id;
  // Venda de produtos é recurso do plano pago: no grátis, recusa sem mexer no estoque.
  const gratis = await call("POST", `/api/appointments/${id}/vendas`, { produto_id: 1, quantidade: 1, forma_pagamento: "pix" });
  assert.equal(gratis.status, 402);
  assert.equal(gratis.body.codigo, "recurso_do_plano_pago");
  db.prepare("INSERT INTO tenant_plano (tenant_id, plano, origem) VALUES ('default', 'pago', 'manual')").run();
  // Pomada: estoque 25, R$ 29,90.
  const venda = await call("POST", `/api/appointments/${id}/vendas`, { produto_id: 1, quantidade: 2, forma_pagamento: "dinheiro" });
  assert.equal(venda.status, 201, JSON.stringify(venda.body));
  assert.equal(venda.body.venda.total, 59.8);
  assert.equal(venda.body.venda.estoque_restante, 23);
  const estoque = db.prepare("SELECT stock FROM products WHERE id = 1").get() as { stock: number };
  assert.equal(estoque.stock, 23);
  // Acima do estoque é recusado e o estoque não muda.
  assert.equal((await call("POST", `/api/appointments/${id}/vendas`, { produto_id: 1, quantidade: 100, forma_pagamento: "pix" })).status, 400);
  const estoque2 = db.prepare("SELECT stock FROM products WHERE id = 1").get() as { stock: number };
  assert.equal(estoque2.stock, 23);
  // Detalhe mostra a venda; caixa do dia soma as vendas.
  const detalhe = await call("GET", `/api/appointments/${id}`);
  assert.equal(detalhe.body.appointment.vendas.length, 1);
  const caixa = await call("GET", "/api/caixa-do-dia");
  assert.equal(caixa.body.vendas_hoje.quantidade, 1);
  assert.equal(caixa.body.vendas_hoje.valor, 59.8);
});

// ── 5. Retorno ─────────────────────────────────────────────────────

test("retorno: quem não aparece há 30+ dias entra na lista; quem voltou recentemente, não", async (t) => {
  const { call } = await setup(t);
  // Cliente 1 com visita concluída em 2026-11-01 (35 dias antes de 06/12).
  const antigo = await call("POST", "/api/appointments", {
    client_id: 1, staff_id: 1, scheduled_date: "2026-11-01", start_time: "10:00", service_ids: [1],
  });
  assert.equal((await call("PUT", `/api/appointments/${antigo.body.appointment.id}`, { status: "completed", forma_pagamento: "pix" })).status, 200);
  // Cliente 2 com visita concluída ontem.
  const ontem = new Date();
  ontem.setDate(ontem.getDate() - 1);
  const ontemISO = `${ontem.getFullYear()}-${String(ontem.getMonth() + 1).padStart(2, "0")}-${String(ontem.getDate()).padStart(2, "0")}`;
  const recente = await call("POST", "/api/appointments", {
    client_id: 2, staff_id: 1, scheduled_date: ontemISO, start_time: "10:00", service_ids: [1],
  });
  assert.equal((await call("PUT", `/api/appointments/${recente.body.appointment.id}`, { status: "completed", forma_pagamento: "pix" })).status, 200);
  const lista = await call("GET", "/api/retencao/retorno");
  assert.equal(lista.status, 200);
  assert.equal(lista.body.retorno_dias, 30);
  assert.deepEqual(lista.body.clientes.map((c: { client_id: number }) => c.client_id), [1]);
  assert.ok(lista.body.clientes[0].whatsapp_link.startsWith("https://wa.me/"));
  assert.match(lista.body.clientes[0].mensagem, /João/);
});

// ── 6. Cadastro de tenants (e-mail/senha) + isolamento ─────────────

test("auth: cadastro por e-mail/senha cria tenant isolado com seed próprio; login funciona; slug troca", async (t) => {
  const { call } = await setup(t);
  const cadastro = await call("POST", "/api/auth/cadastro", {
    nome_barbearia: "Barbearia do Zé", nome_dono: "Zé Silva",
    email: "ze@barbearia.com", senha: "segredo123", whatsapp: "(11) 97777-6666",
  });
  assert.equal(cadastro.status, 201, JSON.stringify(cadastro.body));
  assert.equal(cadastro.body.tenant, "barbearia-do-ze");
  assert.equal(cadastro.body.pagina_url, "/barbearia-do-ze");
  const auth = { Authorization: `Bearer ${cadastro.body.token}`, "x-facin-tenant": "barbearia-do-ze" };
  // Seed próprio do tenant: 6 serviços, 4 profissionais, 0 clientes.
  const servicos = await call("GET", "/api/public/servicos", undefined, { "x-facin-tenant": "barbearia-do-ze" });
  assert.equal(servicos.body.services.length, 6);
  const loja = await call("GET", "/api/public/loja", undefined, { "x-facin-tenant": "barbearia-do-ze" });
  assert.equal(loja.body.loja.nome, "Barbearia do Zé");
  const clientes = await call("GET", "/api/clients", undefined, auth);
  assert.equal(clientes.body.total, 0);
  // O tenant piloto não vê os dados do novo tenant: o token do novo tenant
  // com o header do piloto dá 401, e sem token o piloto fica bloqueado
  // (regra da fase 2: havendo PIN/conta em algum tenant, o modo piloto fecha).
  const tokenOutroTenant = await call("GET", "/api/clients", undefined, { Authorization: `Bearer ${cadastro.body.token}` });
  assert.equal(tokenOutroTenant.status, 401);
  assert.equal((await call("GET", "/api/clients", undefined, { authorization: "" })).status, 401);

  // E-mail duplicado e senha curta são recusados; login errado dá 401.
  assert.equal((await call("POST", "/api/auth/cadastro", {
    nome_barbearia: "Outra", nome_dono: "Outro", email: "ze@barbearia.com", senha: "segredo123",
  })).status, 409);
  assert.equal((await call("POST", "/api/auth/cadastro", {
    nome_barbearia: "Outra", nome_dono: "Outro", email: "outra@barbearia.com", senha: "curta",
  })).status, 400);
  assert.equal((await call("POST", "/api/auth/login", { email: "ze@barbearia.com", senha: "errada123" })).status, 401);
  const login = await call("POST", "/api/auth/login", { email: "ze@barbearia.com", senha: "segredo123" });
  assert.equal(login.status, 200);
  assert.equal(login.body.tenant, "barbearia-do-ze");

  // Troca de slug: os dados seguem o tenant; o slug antigo fica vazio.
  const troca = await call("POST", "/api/tenants/slug", { novo_slug: "ze-barbearia" }, auth);
  assert.equal(troca.status, 200, JSON.stringify(troca.body));
  assert.equal(troca.body.pagina_url, "/ze-barbearia");
  const servicosNovo = await call("GET", "/api/public/servicos", undefined, { "x-facin-tenant": "ze-barbearia" });
  assert.equal(servicosNovo.body.services.length, 6);
  // O endereço antigo fica sem barbearia: a rota aberta responde 404.
  const servicosAntigo = await call("GET", "/api/public/servicos", undefined, { "x-facin-tenant": "barbearia-do-ze" });
  assert.equal(servicosAntigo.status, 404);
  // Slug em uso e slug inválido são recusados.
  const authNovo = { Authorization: `Bearer ${troca.body.token}`, "x-facin-tenant": "ze-barbearia" };
  assert.equal((await call("POST", "/api/tenants/slug", { novo_slug: "default" }, authNovo)).status, 400);
  // Uma troca só: a segunda é recusada e fica com o suporte.
  const segunda = await call("POST", "/api/tenants/slug", { novo_slug: "ze-cortes" }, authNovo);
  assert.equal(segunda.status, 403);
});

test("auth: com plano pago, a troca de endereço fica com o suporte", async (t) => {
  const { db, call } = await setup(t);
  const cadastro = await call("POST", "/api/auth/cadastro", {
    nome_barbearia: "Barbearia Paga", nome_dono: "Dono", email: "dono@paga.com", senha: "segredo123",
  });
  assert.equal(cadastro.status, 201);
  db.prepare("INSERT INTO tenant_plano (tenant_id, plano) VALUES (?, 'pago')").run(cadastro.body.tenant);
  const auth = { Authorization: `Bearer ${cadastro.body.token}`, "x-facin-tenant": cadastro.body.tenant };
  assert.equal((await call("POST", "/api/tenants/slug", { novo_slug: "paga-nova" }, auth)).status, 403);
});

test("auth: cadastro tem limite por IP (5 por hora)", async (t) => {
  const { call } = await setup(t);
  const ip = { "cf-connecting-ip": "203.0.113.9" };
  for (let i = 0; i < 5; i++) {
    const r = await call("POST", "/api/auth/cadastro", {
      nome_barbearia: `Barbearia ${i}`, nome_dono: "Dono", email: `dono${i}@x.com`, senha: "segredo123",
    }, ip);
    assert.equal(r.status, 201, JSON.stringify(r.body));
  }
  const sexto = await call("POST", "/api/auth/cadastro", {
    nome_barbearia: "Barbearia 6", nome_dono: "Dono", email: "dono6@x.com", senha: "segredo123",
  }, ip);
  assert.equal(sexto.status, 429);
  // Outro IP continua cadastrando.
  const outroIp = await call("POST", "/api/auth/cadastro", {
    nome_barbearia: "Barbearia 7", nome_dono: "Dono", email: "dono7@x.com", senha: "segredo123",
  }, { "cf-connecting-ip": "203.0.113.10" });
  assert.equal(outroIp.status, 201);
});

test("auth: senha errada 5 vezes bloqueia o e-mail; senha antiga em sha256 vira pbkdf2 no login", async (t) => {
  const { db, call } = await setup(t);
  const cadastro = await call("POST", "/api/auth/cadastro", {
    nome_barbearia: "Barbearia Senha", nome_dono: "Dono", email: "s@x.com", senha: "segredo123",
  });
  assert.equal(cadastro.status, 201);
  const salvo = db.prepare("SELECT senha_hash FROM tenant_contas WHERE email = 's@x.com'").get() as { senha_hash: string };
  assert.ok(salvo.senha_hash.startsWith("pbkdf2$"));
  // Simula uma conta antiga (sal$sha256 de "segredo123" com sal "ab").
  const legado = "ab$" + (await import("node:crypto")).createHash("sha256").update("ab:segredo123").digest("hex");
  db.prepare("UPDATE tenant_contas SET senha_hash = ? WHERE email = 's@x.com'").run(legado);
  assert.equal((await call("POST", "/api/auth/login", { email: "s@x.com", senha: "segredo123" })).status, 200);
  const migrado = db.prepare("SELECT senha_hash FROM tenant_contas WHERE email = 's@x.com'").get() as { senha_hash: string };
  assert.ok(migrado.senha_hash.startsWith("pbkdf2$"));
  for (let i = 0; i < 5; i++) {
    assert.equal((await call("POST", "/api/auth/login", { email: "s@x.com", senha: "errada123" })).status, 401);
  }
  assert.equal((await call("POST", "/api/auth/login", { email: "s@x.com", senha: "segredo123" })).status, 429);
});

test("auth: config diz o que está ligado; Google desligado sem Client ID; PIN do piloto continua", async (t) => {
  const { call } = await setup(t);
  const cfg = await call("GET", "/api/public/auth-config");
  assert.equal(cfg.body.google_enabled, false);
  assert.equal("access_enabled" in cfg.body, false);
  assert.equal(cfg.body.email_enabled, true);
  assert.equal((await call("POST", "/api/auth/google", { id_token: "qualquer" })).status, 503);
  // PIN do piloto: setup + login seguem funcionando.
  const setupPin = await call("POST", "/api/owner/setup", { pin: "123456", confirmar_pin: "123456" }, { "x-facin-suporte": SUPORTE });
  assert.equal(setupPin.status, 201);
  const login = await call("POST", "/api/owner/login", { pin: "123456" });
  assert.equal(login.status, 200);
  const status = await call("GET", "/api/owner/status");
  assert.equal(status.body.pin, true);
});
