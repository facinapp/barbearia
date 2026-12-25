import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { before, test } from "node:test";
import { comoDono } from "./test-helpers.ts";

// Rodada 2 da revisão independente (revisao-independente/barbearia.md):
// cada teste prova um achado e falha no código de antes da correção.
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

const SUPORTE = "segredo-do-suporte-r2";

async function setup(t: { after: (fn: () => void) => void }, extraEnv: Record<string, unknown> = { FACIN_SUPORTE_TOKEN: SUPORTE }, schema?: string) {
  const { default: app } = await import(`${bundle}#${scenario++}`);
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(schema ?? readFileSync(new URL("./schema.sql", import.meta.url), "utf8"));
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
    const response = await app.request(`https://barbearia.facin.app${path}`, {
      method, headers: { "content-type": "application/json", ...(await comoDono(db, path, headers)) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }, env);
    return { status: response.status, body: await response.json().catch(() => null) };
  };
  return { db, call };
}

let emails = 0;
async function criarBarbearia(call: Awaited<ReturnType<typeof setup>>["call"], nome: string) {
  const r = await call("POST", "/api/auth/cadastro", {
    nome_barbearia: nome, nome_dono: "Dono", email: `r2-${++emails}@teste.com`, senha: "segredo123",
  }, { "cf-connecting-ip": `203.0.113.${emails}` });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const tenant: string = r.body.tenant;
  return { tenant, auth: { Authorization: `Bearer ${r.body.token}`, "x-facin-tenant": tenant } };
}

function diaUtil(diasAFrente = 3): string {
  const d = new Date(Date.now() + diasAFrente * 24 * 3600 * 1000);
  while (d.getUTCDay() === 0) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

async function servicoEStaff(call: Awaited<ReturnType<typeof setup>>["call"], tenant: string) {
  const servicos = await call("GET", "/api/public/servicos", undefined, { "x-facin-tenant": tenant });
  const staff = await call("GET", "/api/public/profissionais", undefined, { "x-facin-tenant": tenant });
  return { servico: servicos.body.services[0].id as number, staff: staff.body.staff[0].id as number };
}

// ── A1: 409 público sem nome de cliente ────────────────────────────

test("A1: horário ocupado na agenda aberta não devolve o nome de quem está nele", async (t) => {
  const { call } = await setup(t);
  const a = await criarBarbearia(call, "Barbearia Nome");
  const { servico, staff } = await servicoEStaff(call, a.tenant);
  const data = diaUtil();
  const h = { "x-facin-tenant": a.tenant, "cf-connecting-ip": "192.0.2.10" };
  const primeiro = await call("POST", "/api/public/agendamentos", {
    servico_ids: [servico], profissional_id: staff, data, horario: "10:00", nome: "Fulano Secreto da Silva", telefone: "(11) 97777-1111",
  }, h);
  assert.equal(primeiro.status, 201, JSON.stringify(primeiro.body));
  // Um bloqueio com motivo pessoal também não aparece.
  const bloqueio = await call("POST", "/api/blocked-slots", {
    staff_id: staff, blocked_date: data, start_time: "14:00", end_time: "15:00", reason: "Consulta no cardiologista",
  }, a.auth);
  assert.equal(bloqueio.status, 201, JSON.stringify(bloqueio.body));
  for (const horario of ["10:00", "14:00"]) {
    const r = await call("POST", "/api/public/agendamentos", {
      servico_ids: [servico], profissional_id: staff, data, horario, nome: "Curioso", telefone: "(11) 97777-2222",
    }, h);
    assert.equal(r.status, 409);
    const texto = JSON.stringify(r.body);
    assert.doesNotMatch(texto, /Fulano|Secreto|cardiologista/);
  }
});

// ── M1: nota em agendamento de outra barbearia ─────────────────────

test("M1: dono não grava nota no agendamento de outra barbearia, e as leituras filtram o tenant", async (t) => {
  const { db, call } = await setup(t);
  const a = await criarBarbearia(call, "Barbearia A Notas");
  const b = await criarBarbearia(call, "Barbearia B Notas");
  const cliente = db.prepare("INSERT INTO clients (tenant_id, name, phone) VALUES (?, 'Cliente B', '11988887777')").run(b.tenant);
  const apt = db.prepare(
    "INSERT INTO appointments (tenant_id, identifier, client_id, scheduled_date, start_time, end_time) VALUES (?, 'APT-M1', ?, '2027-01-15', '10:00', '10:30')",
  ).run(b.tenant, Number(cliente.lastInsertRowid));
  const aptId = Number(apt.lastInsertRowid);
  const injecao = await call("POST", `/api/appointments/${aptId}/notes`, { content: "nota de A" }, a.auth);
  assert.equal(injecao.status, 404);
  // Uma nota antiga já injetada (antes da correção) não aparece para B.
  db.prepare("INSERT INTO appointment_notes (tenant_id, appointment_id, content) VALUES (?, ?, 'nota antiga de A')").run(a.tenant, aptId);
  const detalhe = await call("GET", `/api/appointments/${aptId}`, undefined, b.auth);
  assert.equal(detalhe.status, 200);
  assert.deepEqual(detalhe.body.appointment.appointment_notes, []);
  const ficha = await call("GET", `/api/clients/${Number(cliente.lastInsertRowid)}`, undefined, b.auth);
  assert.equal(ficha.status, 200);
  assert.equal(ficha.body.appointments[0].latest_note, null);
  // A própria B grava e lê normal.
  assert.equal((await call("POST", `/api/appointments/${aptId}/notes`, { content: "nota de B" }, b.auth)).status, 201);
  const depois = await call("GET", `/api/appointments/${aptId}`, undefined, b.auth);
  assert.deepEqual(depois.body.appointment.appointment_notes.map((n: { content: string }) => n.content), ["nota de B"]);
});

// ── M2: limites nas rotas abertas ──────────────────────────────────

test("M2: agendar pela rota aberta tem limite por IP e barbearia (LIMITE_PUBLICO)", async (t) => {
  const { call } = await setup(t);
  const a = await criarBarbearia(call, "Barbearia Spam");
  const { servico } = await servicoEStaff(call, a.tenant);
  const data = diaUtil(4);
  const h = { "x-facin-tenant": a.tenant, "cf-connecting-ip": "192.0.2.20" };
  const status: number[] = [];
  // LIMITE_PUBLICO: 30 por hora. 4 profissionais, um horário por hora (9h às 16h).
  for (let i = 0; i < 32; i++) {
    const hora = String(9 + Math.floor(i / 4)).padStart(2, "0") + ":00";
    const r = await call("POST", "/api/public/agendamentos", {
      servico_ids: [servico], profissional_id: 0, data, horario: hora, nome: `Falso ${i}`, telefone: `(11) 9${String(70000000 + i)}`,
    }, h);
    status.push(r.status);
  }
  assert.equal(status.filter((s) => s === 201).length, 30, status.join(","));
  assert.equal(status.at(-1), 429);
  // Outro IP continua agendando (sem teto por barbearia).
  const outro = await call("POST", "/api/public/agendamentos", {
    servico_ids: [servico], profissional_id: 0, data, horario: "16:00", nome: "Cliente real", telefone: "(11) 96666-5555",
  }, { "x-facin-tenant": a.tenant, "cf-connecting-ip": "192.0.2.21" });
  assert.equal(outro.status, 201, JSON.stringify(outro.body));
});

test("M2: buscar, cancelar e remarcar por código têm limite por IP (LIMITE_CONSULTA)", async (t) => {
  const { call } = await setup(t);
  const a = await criarBarbearia(call, "Barbearia Codigo");
  const { servico, staff } = await servicoEStaff(call, a.tenant);
  const data = diaUtil(5);
  const criado = await call("POST", "/api/public/agendamentos", {
    servico_ids: [servico], profissional_id: staff, data, horario: "11:00", nome: "Vítima", telefone: "(11) 95555-4444",
  }, { "x-facin-tenant": a.tenant, "cf-connecting-ip": "192.0.2.30" });
  assert.equal(criado.status, 201);
  const h = { "x-facin-tenant": a.tenant, "cf-connecting-ip": "192.0.2.31" };
  const status: number[] = [];
  // LIMITE_CONSULTA: 20 em 15 min, por IP e barbearia.
  for (let i = 0; i < 21; i++) {
    const r = await call("POST", "/api/public/meus-agendamentos", { telefone: "(11) 95555-4444", codigo: `APT-${900 + i}-ABCDEF` }, h);
    status.push(r.status);
  }
  assert.deepEqual(status.slice(0, 20), Array(20).fill(404));
  assert.equal(status[20], 429);
  // Bloqueado, nem o código certo cancela nem remarca deste IP.
  const codigo = criado.body.appointment.identifier;
  assert.equal((await call("POST", `/api/public/agendamentos/${codigo}/cancelar`, { telefone: "(11) 95555-4444" }, h)).status, 429);
  assert.equal((await call("POST", `/api/public/agendamentos/${codigo}/remarcar`, {
    telefone: "(11) 95555-4444", data, horario: "15:00",
  }, h)).status, 429);
});

// ── M3: barbearia inventada não chega na cobrança ──────────────────

test("M3: rota aberta de barbearia que não existe é 404 e não cria linha nem chama a cobrança", async (t) => {
  const chamadas: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL | Request) => {
    chamadas.push(String(url));
    return new Response(JSON.stringify({ account: "x", plan: "free", limits: { agendamentos_mes: 60 } }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  t.after(() => { globalThis.fetch = original; });
  const { db, call } = await setup(t, { THELINKPAYS_SECRET: "tlp_sk_teste", THELINKPAYS_URL: "https://thelinkpays.com" });
  for (let i = 0; i < 5; i++) {
    const h = { "x-facin-tenant": `fantasma-${i}` };
    assert.equal((await call("GET", "/api/public/loja", undefined, h)).status, 404);
    assert.equal((await call("GET", "/api/public/servicos", undefined, h)).status, 404);
    assert.equal((await call("POST", "/api/public/agendamentos", {
      servico_ids: [1], profissional_id: 0, data: diaUtil(), horario: "10:00", nome: "Ninguém", telefone: "(11) 94444-3333",
    }, h)).status, 404);
  }
  assert.equal(chamadas.filter((u) => u.includes("/api/sdk/")).length, 0, chamadas.join("\n"));
  const linhas = db.prepare("SELECT COUNT(*) AS n FROM tenant_plano WHERE tenant_id LIKE 'fantasma-%'").get() as { n: number };
  assert.equal(linhas.n, 0);
  // O piloto `default` e uma barbearia de verdade continuam abertos.
  assert.equal((await call("GET", "/api/public/loja")).status, 200);
  const real = await criarBarbearia(call, "Barbearia Real");
  assert.equal((await call("GET", "/api/public/loja", undefined, { "x-facin-tenant": real.tenant })).status, 200);
  assert.ok(chamadas.some((u) => u.includes("/api/sdk/")), "a barbearia real consulta a cobrança (o falso pega a chamada)");
  // auth-config não depende de tenant.
  assert.equal((await call("GET", "/api/public/auth-config", undefined, { "x-facin-tenant": "fantasma-9" })).status, 200);
});

// ── M5: status do agendamento é lista fechada ─────────────────────

test("M5: status inventado é recusado; só 'completed' conclui e conta no plano", async (t) => {
  const { db, call } = await setup(t);
  const a = await criarBarbearia(call, "Barbearia Status");
  const cliente = db.prepare("INSERT INTO clients (tenant_id, name, phone) VALUES (?, 'C', '11988887777')").run(a.tenant);
  const apt = db.prepare(
    "INSERT INTO appointments (tenant_id, identifier, client_id, scheduled_date, start_time, end_time, total_price) VALUES (?, 'APT-M5', ?, '2027-01-15', '10:00', '10:30', 50)",
  ).run(a.tenant, Number(cliente.lastInsertRowid));
  const id = Number(apt.lastInsertRowid);
  assert.equal((await call("PUT", `/api/appointments/${id}`, { status: "concluido" }, a.auth)).status, 400);
  assert.equal((db.prepare("SELECT status FROM appointments WHERE id = ?").get(id) as { status: string }).status, "booked");
  for (const status of ["confirmed", "in_progress", "no_show", "booked"]) {
    assert.equal((await call("PUT", `/api/appointments/${id}`, { status }, a.auth)).status, 200, status);
  }
  assert.equal((await call("PUT", `/api/appointments/${id}`, { status: "completed", forma_pagamento: "pix" }, a.auth)).status, 200);
  const uso = db.prepare("SELECT COUNT(*) AS n FROM uso_mensal WHERE tenant_id = ?").get(a.tenant) as { n: number };
  assert.equal(uso.n, 1);
});

// ── A3: banco sem a migração falha alto ───────────────────────────

test("A3: sem as colunas pix_* (migração 006 não aplicada) a vitrine dá erro, não mostra configurações padrão", async (t) => {
  // schema.sql atual menos o que a 006 acrescenta em configuracoes.
  const schema = readFileSync(new URL("./schema.sql", import.meta.url), "utf8");
  const { db, call } = await setup(t, {}, schema);
  db.exec("ALTER TABLE configuracoes DROP COLUMN pix_chave; ALTER TABLE configuracoes DROP COLUMN pix_nome; ALTER TABLE configuracoes DROP COLUMN pix_cidade;");
  db.prepare("INSERT INTO tenants (tenant_id, nome, whatsapp, conta_id) VALUES ('navalha', 'Navalha', '11999990000', 'navalha')").run();
  db.prepare("INSERT INTO configuracoes (tenant_id, nome, whatsapp) VALUES ('navalha', 'Navalha', '11999990000')").run();
  const original = console.error;
  console.error = () => {};
  try {
    const r = await call("GET", "/api/public/loja", undefined, { "x-facin-tenant": "navalha" });
    assert.notEqual(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.status, 500);
  } finally {
    console.error = original;
  }
});

// ── Logins com tentar (conta antes de conferir) ───────────────────

test("limite: 30 PINs errados em paralelo passam no máximo 5 da porta", async (t) => {
  const { call } = await setup(t);
  const setupPin = await call("POST", "/api/owner/setup", { pin: "482193" }, { "x-facin-suporte": SUPORTE });
  assert.equal(setupPin.status, 201, JSON.stringify(setupPin.body));
  const respostas = await Promise.all(Array.from({ length: 30 }, (_, i) =>
    call("POST", "/api/owner/login", { pin: String(100000 + i) }, { "cf-connecting-ip": `198.18.0.${i + 1}` })));
  const passaram = respostas.filter((r) => r.status !== 429);
  assert.ok(passaram.length <= 5, `passaram ${passaram.length}`);
  // Bloqueado, nem o PIN certo entra.
  assert.equal((await call("POST", "/api/owner/login", { pin: "482193" }, { "cf-connecting-ip": "198.18.1.1" })).status, 429);
});

test("limite: 30 senhas erradas em paralelo passam no máximo 5 da porta", async (t) => {
  const { call } = await setup(t);
  await criarBarbearia(call, "Barbearia Senha");
  const email = `r2-${emails}@teste.com`;
  const respostas = await Promise.all(Array.from({ length: 30 }, (_, i) =>
    call("POST", "/api/auth/login", { email, senha: `errada-${i}` }, { "cf-connecting-ip": `198.18.2.${i + 1}` })));
  assert.ok(respostas.filter((r) => r.status !== 429).length <= 5);
  assert.equal((await call("POST", "/api/auth/login", { email, senha: "segredo123" }, { "cf-connecting-ip": "198.18.3.1" })).status, 429);
});

// ── Google só pelo google_sub ─────────────────────────────────────

function googleFalso(t: { after: (fn: () => void) => void }, contas: Record<string, { email: string; sub: string }>) {
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL | Request) => {
    const token = new URL(String(url)).searchParams.get("id_token") ?? "";
    const conta = contas[token];
    if (!conta) return new Response("{}", { status: 400 });
    return new Response(JSON.stringify({
      aud: "cliente-teste", iss: "accounts.google.com", email_verified: "true",
      exp: String(Math.floor(Date.now() / 1000) + 600), email: conta.email, sub: conta.sub, name: "Pessoa",
    }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  t.after(() => { globalThis.fetch = original; });
}

test("Google: e-mail com conta de senha não entra nem liga (409); conta ligada entra pelo google_sub", async (t) => {
  googleFalso(t, {
    vitima: { email: "vitima@exemplo.com", sub: "sub-vitima" },
    nova: { email: "nova@exemplo.com", sub: "sub-nova" },
    trocou: { email: "outro-email@exemplo.com", sub: "sub-nova" },
  });
  const { db, call } = await setup(t, { GOOGLE_CLIENT_ID: "cliente-teste" });
  // Alguém cadastrou com senha o e-mail da vítima (o cadastro não confirma e-mail).
  const intruso = await call("POST", "/api/auth/cadastro", {
    nome_barbearia: "Barbearia Intrusa", nome_dono: "Intruso", email: "vitima@exemplo.com", senha: "segredo123",
  }, { "cf-connecting-ip": "198.18.4.1" });
  assert.equal(intruso.status, 201);
  const r = await call("POST", "/api/auth/google", { id_token: "vitima" });
  assert.equal(r.status, 409);
  assert.equal(r.body.codigo, "conta_com_senha");
  assert.equal(r.body.token, undefined);
  const linha = db.prepare("SELECT google_sub FROM tenant_contas WHERE email = 'vitima@exemplo.com'").get() as { google_sub: string };
  assert.equal(linha.google_sub, "");
  // Cadastro pelo Google e entrada depois pelo mesmo Google (sub e e-mail).
  const cad = await call("POST", "/api/auth/google/cadastro", { id_token: "nova", nome_barbearia: "Barbearia Google" }, { "cf-connecting-ip": "198.18.4.2" });
  assert.equal(cad.status, 201, JSON.stringify(cad.body));
  const entra = await call("POST", "/api/auth/google", { id_token: "nova" });
  assert.equal(entra.status, 200);
  assert.equal(entra.body.tenant, cad.body.tenant);
  // Mesmo sub com outro e-mail (rodada 3): não entra.
  const trocou = await call("POST", "/api/auth/google", { id_token: "trocou" });
  assert.equal(trocou.status, 409);
  assert.equal(trocou.body.codigo, "email_diferente");
  assert.equal(trocou.body.token, undefined);
});

// ── Endereço em uso: qualquer tabela conta ────────────────────────

function criarOrfa(db: DatabaseSync, slug: string) {
  // Barbearia antiga: acesso e clientes, sem linha em tenants.
  db.prepare("INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, '', ?)").run(slug, `segredo-orfa-${slug}`);
  db.prepare("INSERT INTO clients (tenant_id, name, phone) VALUES (?, 'Cliente Antigo', '11977776666')").run(slug);
}

test("endereço em uso: troca para o slug de uma barbearia sem linha em tenants é 409 e não mexe nos dados dela", async (t) => {
  const { db, call } = await setup(t);
  criarOrfa(db, "navalha-antiga");
  const nova = await criarBarbearia(call, "Barbearia Nova Troca");
  const troca = await call("POST", "/api/tenants/slug", { novo_slug: "navalha-antiga" }, nova.auth);
  assert.equal(troca.status, 409, JSON.stringify(troca.body));
  const auth = db.prepare("SELECT jwt_secret FROM owner_auth WHERE tenant_id = 'navalha-antiga'").get() as { jwt_secret: string };
  assert.equal(auth.jwt_secret, "segredo-orfa-navalha-antiga");
  const clientes = db.prepare("SELECT name FROM clients WHERE tenant_id = 'navalha-antiga'").all() as { name: string }[];
  assert.deepEqual(clientes.map((c) => c.name), ["Cliente Antigo"]);
  // A nova continua no endereço dela, com os dados dela.
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM services WHERE tenant_id = ?").get(nova.tenant) as { n: number }).n > 0, true);
});

test("endereço em uso: cadastro com o nome de uma barbearia sem linha em tenants nunca cai no endereço dela", async (t) => {
  const { db, call } = await setup(t);
  criarOrfa(db, "navalha-antiga");
  const r = await call("POST", "/api/auth/cadastro", {
    nome_barbearia: "Navalha Antiga", nome_dono: "Outro Dono", email: "outro@teste.com", senha: "segredo123",
  }, { "cf-connecting-ip": "198.18.5.1" });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.tenant, "navalha-antiga-2");
  const auth = db.prepare("SELECT jwt_secret FROM owner_auth WHERE tenant_id = 'navalha-antiga'").get() as { jwt_secret: string };
  assert.equal(auth.jwt_secret, "segredo-orfa-navalha-antiga");
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM tenant_contas WHERE tenant_id = 'navalha-antiga'").get() as { n: number }).n, 0);
});

test("endereço livre com só a linha solta de plano grátis: troca passa e apaga só essa linha", async (t) => {
  const { db, call } = await setup(t);
  db.prepare("INSERT INTO tenant_plano (tenant_id, plano) VALUES ('endereco-solto', 'gratis')").run();
  const nova = await criarBarbearia(call, "Barbearia Solta");
  const troca = await call("POST", "/api/tenants/slug", { novo_slug: "endereco-solto" }, nova.auth);
  assert.equal(troca.status, 200, JSON.stringify(troca.body));
  // Plano pago num endereço é sempre "em uso".
  db.prepare("INSERT INTO tenant_plano (tenant_id, plano) VALUES ('endereco-pago', 'pago')").run();
  const outra = await criarBarbearia(call, "Barbearia Outra");
  assert.equal((await call("POST", "/api/tenants/slug", { novo_slug: "endereco-pago" }, outra.auth)).status, 409);
});

test("migração 006: barbearia com owner_auth e sem linha em tenants ganha a linha (conta_id = tenant_id)", async (t) => {
  const { db, call } = await setup(t);
  criarOrfa(db, "navalha-antiga");
  const sql = readFileSync(new URL("./migrations/006-seguranca.sql", import.meta.url), "utf8")
    .split("\n").find((l) => l.startsWith("INSERT OR IGNORE INTO tenants"));
  assert.ok(sql, "a 006 cria as linhas que faltam em tenants");
  db.exec(sql!);
  db.exec(sql!); // pode rodar de novo
  const row = db.prepare("SELECT conta_id FROM tenants WHERE tenant_id = 'navalha-antiga'").get() as { conta_id: string };
  assert.equal(row.conta_id, "navalha-antiga");
  assert.equal((await call("GET", "/api/public/loja", undefined, { "x-facin-tenant": "navalha-antiga" })).status, 200);
});

// ── Baixos: B6 (página com teto) e B7 (apagar o que não existe) ────

test("B6/B7: lista com limit gigante devolve no máximo 200; apagar agendamento alheio é 404", async (t) => {
  const { db, call } = await setup(t);
  const a = await criarBarbearia(call, "Barbearia Pagina");
  const b = await criarBarbearia(call, "Barbearia Alheia");
  const ins = db.prepare("INSERT INTO clients (tenant_id, name, phone) VALUES (?, ?, '11911112222')");
  for (let i = 0; i < 205; i++) ins.run(a.tenant, `Cliente ${i}`);
  const lista = await call("GET", "/api/clients?limit=100000", undefined, a.auth);
  assert.equal(lista.status, 200);
  assert.equal(lista.body.clients.length, 200);
  const cliente = db.prepare("INSERT INTO clients (tenant_id, name, phone) VALUES (?, 'B', '11933334444')").run(b.tenant);
  const apt = db.prepare(
    "INSERT INTO appointments (tenant_id, identifier, client_id, scheduled_date, start_time, end_time) VALUES (?, 'APT-B7', ?, '2027-01-15', '10:00', '10:30')",
  ).run(b.tenant, Number(cliente.lastInsertRowid));
  assert.equal((await call("DELETE", `/api/appointments/${Number(apt.lastInsertRowid)}`, undefined, a.auth)).status, 404);
  assert.ok(db.prepare("SELECT id FROM appointments WHERE id = ?").get(Number(apt.lastInsertRowid)));
});
