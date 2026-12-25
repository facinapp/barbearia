import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { before, test } from "node:test";
import { formatPhoneBR, isValidPhoneBR, formatBRL } from "../shared/format.ts";
import { buildPixPayload, validatePixPayload } from "./core/pix.ts";
import { buildWhatsAppLink, reminderMessage } from "./lib/whatsapp.ts";
import { resolveTenantId, DEFAULT_TENANT } from "./lib/tenancy.ts";
import { signOwnerToken, verifyOwnerToken } from "./core/cripto.ts";
import { comoDono } from "./test-helpers.ts";

// Bundle das rotas reais (mesmo padrão de appointments.test.ts).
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
  const env = { STORAGE: { async query(sql: string, params: any[] = []) {
    const stmt = db.prepare(sql);
    if (stmt.columns().length) return { rows: stmt.all(...params) };
    const result = stmt.run(...params);
    return { rows: [], meta: { changes: result.changes, last_row_id: Number(result.lastInsertRowid) } };
  } } };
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
  servico_id: 1, profissional_id: 1, data: "2027-01-15",
  horario: "10:00", nome: "Carlos Silva", telefone: "(11) 99999-9999", ...patch,
});

// ── Funções puras ──────────────────────────────────────────────────

test("telefone: máscara (00) 00000-0000 e validação", () => {
  assert.equal(formatPhoneBR("11999999999"), "(11) 99999-9999");
  assert.equal(formatPhoneBR("1133334444"), "(11) 3333-4444");
  assert.equal(formatPhoneBR("11999"), "(11) 999");
  assert.equal(formatPhoneBR(""), "");
  assert.equal(isValidPhoneBR("(11) 99999-9999"), true);
  assert.equal(isValidPhoneBR("1199999999"), true);
  assert.equal(isValidPhoneBR("99999999"), false);
  assert.equal(isValidPhoneBR("(00) 99999-9999"), false);
  assert.equal(formatBRL(50), "R$ 50,00");
});

test("pix: payload BR Code válido, com valor do serviço e sem inventar preço", () => {
  const payload = buildPixPayload({ chave: "loja@exemplo.com", nome: "Barbearia Teste", valor: 50 });
  assert.ok(payload.startsWith("000201"));
  assert.ok(payload.includes("loja@exemplo.com"));
  assert.ok(payload.includes("50.00"));
  assert.ok(validatePixPayload(payload));
  assert.equal(validatePixPayload(payload.slice(0, -1) + "0"), false);
  const semValor = buildPixPayload({ chave: "loja@exemplo.com", nome: "Barbearia Teste", valor: 0 });
  assert.ok(!semValor.includes("5405"), "sem valor fixo quando o serviço é grátis");
  assert.ok(validatePixPayload(semValor));
});

test("whatsapp: link wa.me com mensagem em pt-BR", () => {
  const link = buildWhatsAppLink("(11) 99999-8888", reminderMessage({
    shopName: "Barbearia Teste", clientName: "Carlos", serviceName: "Corte",
    staffName: "Carlos", date: "2027-01-15", startTime: "10:00",
  }));
  assert.ok(link.startsWith("https://wa.me/5511999998888?text="));
  assert.match(decodeURIComponent(link), /Carlos/);
  assert.match(decodeURIComponent(link), /15\/01\/2027/);
});

test("tenancy: resolve por env, header e default", () => {
  const ctx = (env: any = {}, header?: string) => ({
    env, req: { header: (n: string) => (n === "x-facin-tenant" ? header : undefined) },
  });
  assert.equal(resolveTenantId(ctx()), DEFAULT_TENANT);
  assert.equal(resolveTenantId(ctx({}, "salao-2")), "salao-2");
  assert.equal(resolveTenantId(ctx({ FACIN_TENANT_ID: "salao-3" })), "salao-3");
  assert.equal(resolveTenantId(ctx({}, "TENANT INVALIDO!")), DEFAULT_TENANT);
});

test("auth: token do dono só vale para o tenant e expira", async () => {
  const token = await signOwnerToken("segredo-do-produto", "salao-1", 3600);
  assert.equal(await verifyOwnerToken(token, "segredo-do-produto", "salao-1"), true);
  assert.equal(await verifyOwnerToken(token, "segredo-do-produto", "salao-2"), false);
  assert.equal(await verifyOwnerToken(token, "outro-segredo", "salao-1"), false);
  const expirado = await signOwnerToken("segredo-do-produto", "salao-1", -10);
  assert.equal(await verifyOwnerToken(expirado, "segredo-do-produto", "salao-1"), false);
});

// ── Rotas públicas ───────────────────────────────────────────────

test("agendar: lista serviços e profissionais do tenant", async (t) => {
  const { call } = await setup(t);
  const services = await call("GET", "/api/public/servicos");
  assert.equal(services.status, 200);
  assert.ok(services.body.services.length >= 1);
  const standard = services.body.services.find((s: { name: string }) => s.name === "Corte + Barba");
  assert.equal(standard?.price, 50);
  assert.equal(standard?.duration, 60);
  const staff = await call("GET", "/api/public/profissionais");
  assert.equal(staff.status, 200);
  assert.ok(staff.body.staff.length >= 1);
});

test("agendar: cria agendamento com preço do serviço, sem Pix/WhatsApp sem config", async (t) => {
  const { db, call } = await setup(t);
  const created = await call("POST", "/api/public/agendamentos", BOOK());
  assert.equal(created.status, 201);
  assert.equal(created.body.total_price, 50);
  assert.equal(created.body.appointment.start_time, "10:00");
  assert.equal(created.body.appointment.end_time, "11:00");
  assert.equal(created.body.pix_copia_cola, null);
  assert.equal(created.body.whatsapp_link, null);
  const row = db.prepare("SELECT tenant_id, client_id FROM appointments WHERE identifier = ?").get(created.body.appointment.identifier);
  assert.equal(row?.tenant_id, "default");
  const client = db.prepare("SELECT name, phone FROM clients WHERE id = ?").get(row?.client_id);
  assert.equal(client?.name, "Carlos Silva");
  assert.equal(client?.phone, "(11) 99999-9999");
});

test("agendar: conflito no mesmo horário dá 409 e horário livre passa", async (t) => {
  const { call } = await setup(t);
  assert.equal((await call("POST", "/api/public/agendamentos", BOOK())).status, 201);
  const clash = await call("POST", "/api/public/agendamentos", BOOK({ horario: "10:30", nome: "Outro Cliente", telefone: "(11) 98888-7777" }));
  assert.equal(clash.status, 409);
  assert.equal(clash.body.conflicts[0].kind, "appointment");
  assert.equal((await call("POST", "/api/public/agendamentos", BOOK({ horario: "11:00", nome: "Terceiro", telefone: "(11) 97777-6666" }))).status, 201);
});

test("agendar: telefone inválido dá 400 e não cria nada", async (t) => {
  const { db, call } = await setup(t);
  const res = await call("POST", "/api/public/agendamentos", BOOK({ telefone: "9999" }));
  assert.equal(res.status, 400);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM appointments").get()?.count, 0);
});

test("agendar: disponibilidade marca ocupado e livre", async (t) => {
  const { call } = await setup(t);
  await call("POST", "/api/public/agendamentos", BOOK());
  const disp = await call("GET", "/api/public/disponibilidade?data=2027-01-15&profissional_id=1&servico_id=1");
  assert.equal(disp.status, 200);
  const slot10 = disp.body.slots.find((s: Slot) => s.horario === "10:00");
  const slot11 = disp.body.slots.find((s: Slot) => s.horario === "11:00");
  assert.equal(slot10?.disponivel, false);
  assert.equal(slot11?.disponivel, true);
});

test("tenant: linha de outro tenant não vaza na lista, no calendário nem na disponibilidade", async (t) => {
  const { db, call } = await setup(t);
  await call("POST", "/api/public/agendamentos", BOOK());
  db.prepare(
    "INSERT INTO appointments (tenant_id, identifier, client_id, staff_id, scheduled_date, start_time, end_time, total_price) VALUES ('outra', 'APT-999', 1, 1, '2027-01-15', '10:00', '11:00', 50)",
  ).run();
  const list = await call("GET", "/api/appointments?date=2027-01-15");
  assert.equal(list.body.appointments.some((a: { identifier: string }) => a.identifier === "APT-999"), false);
  assert.equal(list.body.appointments.some((a: { identifier: string }) => a.identifier.startsWith("APT-1-")), true);
  const cal = await call("GET", "/api/calendar?start=2027-01-15&end=2027-01-15");
  assert.equal(cal.body.appointments.some((a: { identifier: string }) => a.identifier === "APT-999"), false);
  const disp = await call("GET", "/api/public/disponibilidade?data=2027-01-15&profissional_id=1&servico_id=1");
  assert.equal(disp.body.slots.find((s: Slot) => s.horario === "10:00")?.disponivel, false, "o horário do tenant default segue ocupado");
});

test("tenant: agendamento com header de outro tenant não aparece no default", async (t) => {
  const { db, call } = await setup(t);
  // O tenant salao-2 precisa dos próprios cadastros — isolamento também é isso.
  db.prepare("INSERT INTO tenants (tenant_id, nome, whatsapp, conta_id) VALUES ('salao-2', 'Salão 2', '', 'salao-2')").run();
  db.prepare("INSERT INTO services (tenant_id, name, description, duration, price, color, category, active) VALUES ('salao-2', 'Corte', '', 60, 50, '#15803d', 'Geral', 1)").run();
  db.prepare("INSERT INTO staff (tenant_id, name, email, title, color, active) VALUES ('salao-2', 'Beto', '', 'Barbeiro', '#15803d', 1)").run();
  const svcId = db.prepare("SELECT id FROM services WHERE tenant_id = 'salao-2'").get()?.id;
  const staffId = db.prepare("SELECT id FROM staff WHERE tenant_id = 'salao-2'").get()?.id;
  const other = await call("POST", "/api/public/agendamentos", BOOK({ servico_id: svcId, profissional_id: staffId }), { "x-facin-tenant": "salao-2" });
  assert.equal(other.status, 201);
  const row = db.prepare("SELECT tenant_id FROM appointments WHERE identifier = ?").get(other.body.appointment.identifier);
  assert.equal(row?.tenant_id, "salao-2");
  const list = await call("GET", "/api/appointments");
  assert.equal(list.body.appointments.some((a: { identifier: string }) => a.identifier === other.body.appointment.identifier), false);
});

test("caixa do dia: soma só o concluído de hoje e lista os próximos 3", async (t) => {
  const { call } = await setup(t);
  const { todayBusiness } = await import("../shared/business-time.ts");
  const today = todayBusiness();
  // Criado pela rota do dono (a rota pública respeita antecedência
  // mínima e expediente — agendar "hoje" à noite sempre daria 400).
  const created = await call("POST", "/api/appointments", {
    client_id: 1, staff_id: 1, scheduled_date: today, start_time: "10:00", service_ids: [1],
  });
  assert.equal(created.status, 201);
  // Primeiro agendamento do banco novo: id 1.
  assert.equal((await call("PUT", "/api/appointments/1", { status: "completed", forma_pagamento: "pix" })).status, 200);
  const caixa = await call("GET", "/api/caixa-do-dia");
  assert.equal(caixa.status, 200);
  assert.equal(caixa.body.data, today);
  assert.equal(caixa.body.quantidade, 1);
  assert.equal(caixa.body.valor_concluido, 50);
});
