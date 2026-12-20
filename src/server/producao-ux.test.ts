/**
 * Correções de produção (revisão UX 09/12/2026) — fluxos que não podem
 * regredir: cadastro/login no painel do próprio tenant, agenda = lista,
 * fuso America/Sao_Paulo, busca de clientes, ações de status.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { before, test } from "node:test";
import { todayBusiness, shiftBusinessDate } from "../shared/business-time.ts";
import { clientMatchesSearch, foldAccents, formatPhoneBR } from "../shared/format.ts";
import { comoDono } from "./test-helpers.ts";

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

async function setup(t: { after: (fn: () => void) => void }) {
  const { default: app } = await import(`${bundle}#${scenario++}`);
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(readFileSync(new URL("./schema.sql", import.meta.url), "utf8"));
  const env = {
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

test("fluxo: cadastro, login, painel do próprio tenant; sair e entrar de novo", async (t) => {
  const { call } = await setup(t);
  const cadastro = await call("POST", "/api/auth/cadastro", {
    nome_barbearia: "Navalha Fina",
    nome_dono: "Tales Operações",
    email: "tales@navalha.com",
    senha: "senhaforte1",
    whatsapp: "(11) 98888-7777",
  });
  assert.equal(cadastro.status, 201, JSON.stringify(cadastro.body));
  assert.equal(cadastro.body.tenant, "navalha-fina");
  assert.equal(cadastro.body.painel_url, "/painel?tenant=navalha-fina");
  assert.equal(cadastro.body.pagina_url, "/navalha-fina");

  const auth1 = {
    Authorization: `Bearer ${cadastro.body.token}`,
    "x-facin-tenant": cadastro.body.tenant,
  };
  const me1 = await call("GET", "/api/owner/me", undefined, auth1);
  assert.equal(me1.status, 200);
  assert.equal(me1.body.ok, true);
  assert.equal(me1.body.tenant, "navalha-fina");

  const status = await call("GET", "/api/owner/status", undefined, { "x-facin-tenant": "navalha-fina" });
  assert.equal(status.status, 200);
  assert.equal(status.body.configurado, true);
  assert.equal(status.body.pin, false);

  const stats = await call("GET", "/api/stats", undefined, auth1);
  assert.equal(stats.status, 200);
  assert.equal(stats.body.staff, 4);
  assert.equal(stats.body.services, 6);

  const loja = await call("GET", "/api/public/loja", undefined, { "x-facin-tenant": "navalha-fina" });
  assert.equal(loja.body.loja.nome, "Navalha Fina");

  // "Sair e entrar de novo" com e-mail/senha.
  const login = await call("POST", "/api/auth/login", {
    email: "tales@navalha.com", senha: "senhaforte1",
  });
  assert.equal(login.status, 200, JSON.stringify(login.body));
  assert.equal(login.body.tenant, "navalha-fina");
  const auth2 = {
    Authorization: `Bearer ${login.body.token}`,
    "x-facin-tenant": login.body.tenant,
  };
  const me2 = await call("GET", "/api/owner/me", undefined, auth2);
  assert.equal(me2.status, 200);
  assert.equal(me2.body.tenant, "navalha-fina");
  const caixa = await call("GET", "/api/caixa-do-dia", undefined, auth2);
  assert.equal(caixa.status, 200);
  assert.equal(caixa.body.data, todayBusiness());
});

test("agenda e lista leem a mesma fonte; caixa isola o tenant", async (t) => {
  const { call } = await setup(t);
  const a = await call("POST", "/api/auth/cadastro", {
    nome_barbearia: "Corte A", nome_dono: "Ana", email: "ana@corte.com", senha: "senhaforte1",
  });
  const b = await call("POST", "/api/auth/cadastro", {
    nome_barbearia: "Corte B", nome_dono: "Bruno", email: "bruno@corte.com", senha: "senhaforte1",
  });
  assert.equal(a.status, 201);
  assert.equal(b.status, 201);
  const authA = { Authorization: `Bearer ${a.body.token}`, "x-facin-tenant": a.body.tenant };
  const authB = { Authorization: `Bearer ${b.body.token}`, "x-facin-tenant": b.body.tenant };

  const hoje = todayBusiness();
  // Abre o expediente do tenant A para o dia de hoje (qualquer weekday).
  const settings = await call("GET", "/api/settings", undefined, authA);
  const horarios = { ...settings.body.settings.horarios };
  for (let d = 0; d <= 6; d++) horarios[String(d)] = { aberto: true, inicio: "09:00", fim: "20:00" };
  await call("PUT", "/api/settings", {
    ...settings.body.settings,
    antecedencia_minima_min: 0,
    horarios,
  }, authA);

  const staffA = await call("GET", "/api/staff/all", undefined, authA);
  const servicesA = await call("GET", "/api/services", undefined, authA);
  const cliente = await call("POST", "/api/clients", {
    name: "José Antônio", phone: "11987654321",
  }, authA);
  assert.equal(cliente.status, 201, JSON.stringify(cliente.body));
  assert.equal(cliente.body.client.phone, "(11) 98765-4321");

  const apt = await call("POST", "/api/appointments", {
    client_id: cliente.body.client.id,
    staff_id: staffA.body.staff[0].id,
    scheduled_date: hoje,
    start_time: "10:00",
    service_ids: [servicesA.body.services[0].id],
  }, authA);
  assert.equal(apt.status, 201, JSON.stringify(apt.body));

  const lista = await call("GET", `/api/appointments?date=${hoje}`, undefined, authA);
  assert.equal(lista.status, 200);
  assert.equal(lista.body.total, 1);
  assert.equal(lista.body.appointments[0].id, apt.body.appointment.id);

  const cal = await call("GET", `/api/calendar?start=${hoje}&end=${hoje}`, undefined, authA);
  assert.equal(cal.status, 200);
  assert.equal(cal.body.appointments.length, 1);
  assert.equal(cal.body.appointments[0].id, apt.body.appointment.id);
  assert.equal(cal.body.appointments[0].scheduled_date, hoje);

  // Tenant B não vê o agendamento nem no caixa.
  const caixaB = await call("GET", "/api/caixa-do-dia", undefined, authB);
  assert.equal(caixaB.status, 200);
  assert.equal(caixaB.body.quantidade, 0);
  assert.equal(caixaB.body.proximos.length, 0);
  const calB = await call("GET", `/api/calendar?start=${hoje}&end=${hoje}`, undefined, authB);
  assert.equal(calB.body.appointments.length, 0);

  // Ações: confirmar → concluir alimenta valor e comissão.
  const id = apt.body.appointment.id;
  assert.equal((await call("PUT", `/api/appointments/${id}`, { status: "confirmed" }, authA)).status, 200);
  const done = await call("PUT", `/api/appointments/${id}`, {
    status: "completed", forma_pagamento: "pix",
  }, authA);
  assert.equal(done.status, 200, JSON.stringify(done.body));
  const detalhe = await call("GET", `/api/appointments/${id}`, undefined, authA);
  assert.equal(detalhe.body.appointment.status, "completed");
  assert.ok(detalhe.body.appointment.total_price > 0);
  const caixaA = await call("GET", "/api/caixa-do-dia", undefined, authA);
  assert.equal(caixaA.body.valor_concluido, detalhe.body.appointment.total_price);
  assert.ok(caixaA.body.comissoes.length >= 1);
});

test("busca de clientes: sem acento e trecho de telefone", async (t) => {
  const { call } = await setup(t);
  const cadastro = await call("POST", "/api/auth/cadastro", {
    nome_barbearia: "Busca Teste", nome_dono: "Dono", email: "busca@teste.com", senha: "senhaforte1",
  });
  const auth = {
    Authorization: `Bearer ${cadastro.body.token}`,
    "x-facin-tenant": cadastro.body.tenant,
  };
  await call("POST", "/api/clients", { name: "José Antônio", phone: "(11) 98765-4321" }, auth);
  await call("POST", "/api/clients", { name: "Maria Souza", phone: "(21) 99888-1111" }, auth);

  const porNome = await call("GET", "/api/clients?search=jose", undefined, auth);
  assert.equal(porNome.status, 200);
  assert.equal(porNome.body.total, 1);
  assert.equal(porNome.body.clients[0].name, "José Antônio");

  const porAcento = await call("GET", "/api/clients?search=Antônio", undefined, auth);
  assert.equal(porAcento.body.total, 1);

  const porFone = await call("GET", "/api/clients?search=8765", undefined, auth);
  assert.equal(porFone.body.total, 1);
  assert.equal(porFone.body.clients[0].phone, "(11) 98765-4321");

  assert.equal(foldAccents("José"), "jose");
  assert.equal(clientMatchesSearch({ name: "José", phone: "(11) 98765-4321" }, "8765"), true);
  assert.equal(formatPhoneBR("11987654321"), "(11) 98765-4321");
});

test("disponibilidade responde rápido com ocupação em lote", async (t) => {
  const { call } = await setup(t);
  const amanha = shiftBusinessDate(todayBusiness(), 1);
  const started = Date.now();
  const disp = await call(
    "GET",
    `/api/public/disponibilidade?data=${amanha}&servico_ids=1`,
  );
  const elapsed = Date.now() - started;
  assert.equal(disp.status, 200, JSON.stringify(disp.body));
  assert.ok(Array.isArray(disp.body.slots));
  assert.ok(elapsed < 2000, `disponibilidade levou ${elapsed}ms`);
});
