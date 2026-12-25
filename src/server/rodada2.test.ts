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

async function setup(t: { after: (fn: () => void) => void }, extraEnv: Record<string, unknown> = {}, schema?: string) {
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
  for (let i = 0; i < 12; i++) {
    const hora = String(9 + Math.floor(i / 2)).padStart(2, "0") + (i % 2 ? ":30" : ":00");
    const r = await call("POST", "/api/public/agendamentos", {
      servico_ids: [servico], profissional_id: 0, data, horario: hora, nome: `Falso ${i}`, telefone: `(11) 9${String(70000000 + i)}`,
    }, h);
    status.push(r.status);
  }
  assert.equal(status.filter((s) => s === 201).length, 10, status.join(","));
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
  for (let i = 0; i < 11; i++) {
    const r = await call("POST", "/api/public/meus-agendamentos", { telefone: "(11) 95555-4444", codigo: `APT-${900 + i}` }, h);
    status.push(r.status);
  }
  assert.deepEqual(status.slice(0, 10), Array(10).fill(404));
  assert.equal(status[10], 429);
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
