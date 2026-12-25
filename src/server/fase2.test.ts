import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { before, test } from "node:test";
import { todayBusiness, shiftBusinessDate } from "../shared/business-time.ts";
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

// O PIN do piloto só é criado pelo suporte (header x-facin-suporte).
const SUPORTE = "segredo-do-suporte-fase2";
const COM_SUPORTE = { "x-facin-suporte": SUPORTE };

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

/** Cria o PIN no D1 e devolve o header de autorização do dono. */
async function setupPin(call: Awaited<ReturnType<typeof setup>>["call"], pin = "123456") {
  const res = await call("POST", "/api/owner/setup", { pin, confirmar_pin: pin }, COM_SUPORTE);
  assert.equal(res.status, 201, `setup do PIN: ${JSON.stringify(res.body)}`);
  return { Authorization: `Bearer ${res.body.token}` };
}

const BOOK = (patch: object = {}) => ({
  servico_ids: [1], profissional_id: 1, data: "2027-01-15",
  horario: "10:00", nome: "Carlos Silva", telefone: "(11) 99999-9999", ...patch,
});

function todayISO(): string {
  return todayBusiness();
}

function tomorrowISO(): string {
  return shiftBusinessDate(todayBusiness(), 1);
}

// ── 1. Autenticação ────────────────────────────────────────────────

test("auth: sem PIN, status diz que não há login e o painel fica fechado (sem modo piloto)", async (t) => {
  const { call } = await setup(t);
  const status = await call("GET", "/api/owner/status");
  assert.equal(status.status, 200);
  assert.equal(status.body.configurado, false);
  assert.equal(status.body.fonte, null);
  assert.equal((await call("POST", "/api/owner/login", { pin: "1234" })).status, 503);
  assert.equal((await call("GET", "/api/clients", undefined, { authorization: "" })).status, 401);
});

test("auth: setup só cria o PIN do piloto, só com o segredo do suporte; slug que não existe não é reservado", async (t) => {
  const { call } = await setup(t);
  // Sem o segredo (ou com o errado), nem o piloto: 404, mesmo num banco sem nenhum dono.
  assert.equal((await call("POST", "/api/owner/setup", { pin: "123456" })).status, 404);
  assert.equal((await call("POST", "/api/owner/setup", { pin: "123456" }, { "x-facin-suporte": "errado" })).status, 404);
  // Slug que ainda não existe: nem o suporte cria um PIN para ele.
  assert.equal((await call("POST", "/api/owner/setup?tenant=loja-futura", { pin: "123456" }, COM_SUPORTE)).status, 404);
  assert.equal((await call("POST", "/api/owner/setup", { pin: "123456" }, { "x-facin-tenant": "loja-futura", ...COM_SUPORTE })).status, 404);
  // PIN novo precisa de 6 a 8 dígitos.
  assert.equal((await call("POST", "/api/owner/setup", { pin: "1234" }, COM_SUPORTE)).status, 400);
  assert.equal((await call("POST", "/api/owner/setup", { pin: "123456" }, COM_SUPORTE)).status, 201);
  assert.equal((await call("POST", "/api/owner/setup?tenant=outra", { pin: "123456" }, COM_SUPORTE)).status, 404);
});

test("auth: sem FACIN_SUPORTE_TOKEN configurado, o setup não existe (404)", async (t) => {
  const { call } = await setup(t, {});
  assert.equal((await call("POST", "/api/owner/setup", { pin: "123456" })).status, 404);
  assert.equal((await call("POST", "/api/owner/setup", { pin: "123456" }, { "x-facin-suporte": "" })).status, 404);
});

test("auth: PIN errado 5 vezes bloqueia o login, mesmo com o PIN certo depois", async (t) => {
  const { call } = await setup(t);
  assert.equal((await call("POST", "/api/owner/setup", { pin: "123456" }, COM_SUPORTE)).status, 201);
  for (let i = 0; i < 5; i++) {
    assert.equal((await call("POST", "/api/owner/login", { pin: "000000" })).status, 401);
  }
  const bloqueado = await call("POST", "/api/owner/login", { pin: "123456" });
  assert.equal(bloqueado.status, 429);
  assert.match(bloqueado.body.error, /Muitas tentativas/);
});

test("auth: criar PIN bloqueia o painel sem token; token abre; PIN errado dá 401", async (t) => {
  const { call } = await setup(t);
  const statusAntes = await call("GET", "/api/owner/status");
  assert.equal(statusAntes.body.configurado, false);

  const setupRes = await call("POST", "/api/owner/setup", { pin: "123456", confirmar_pin: "123456" }, COM_SUPORTE);
  assert.equal(setupRes.status, 201);
  assert.ok(typeof setupRes.body.token === "string" && setupRes.body.token.length > 20);

  const statusDepois = await call("GET", "/api/owner/status");
  assert.equal(statusDepois.body.configurado, true);
  assert.equal(statusDepois.body.fonte, "d1");

  // Segundo setup é recusado — o PIN só é criado uma vez.
  assert.equal((await call("POST", "/api/owner/setup", { pin: "999999" }, COM_SUPORTE)).status, 409);
  // PIN curto também (o piloto já tem PIN).
  assert.equal((await call("POST", "/api/owner/setup", { pin: "12" }, COM_SUPORTE)).status, 409);

  // Sem token, tudo do dono é 401 — leitura e escrita.
  const anon = { authorization: "" };
  assert.equal((await call("GET", "/api/clients", undefined, anon)).status, 401);
  assert.equal((await call("GET", "/api/stats", undefined, anon)).status, 401);
  assert.equal((await call("GET", "/api/caixa-do-dia", undefined, anon)).status, 401);
  assert.equal((await call("POST", "/api/clients", { name: "X", phone: "(11) 99999-9999" }, anon)).status, 401);
  // A agenda pública continua aberta sem token.
  assert.equal((await call("GET", "/api/public/servicos")).status, 200);
  assert.equal((await call("GET", "/api/public/loja")).status, 200);

  // PIN errado não entra; PIN certo entra.
  assert.equal((await call("POST", "/api/owner/login", { pin: "999999" })).status, 401);
  const login = await call("POST", "/api/owner/login", { pin: "123456" });
  assert.equal(login.status, 200);
  const auth = { Authorization: `Bearer ${login.body.token}` };
  assert.equal((await call("GET", "/api/clients", undefined, auth)).status, 200);
  assert.equal((await call("GET", "/api/owner/me", undefined, auth)).status, 200);
  // Token adulterado não abre.
  const bad = { Authorization: `Bearer ${login.body.token.slice(0, -2)}xx` };
  assert.equal((await call("GET", "/api/clients", undefined, bad)).status, 401);
  // Token de outro tenant não abre.
  const outro = { Authorization: `Bearer ${login.body.token}`, "x-facin-tenant": "outra-loja" };
  assert.equal((await call("GET", "/api/clients", undefined, outro)).status, 401);
});

test("auth: PIN no ambiente não vale mais (seria o mesmo PIN para todas as barbearias)", async (t) => {
  const { call } = await setup(t, { FACIN_OWNER_PIN: "4321", FACIN_JWT_SECRET: "segredo-de-teste-bem-longo" });
  const status = await call("GET", "/api/owner/status");
  assert.equal(status.body.configurado, false);
  assert.equal(status.body.fonte, null);
  assert.equal((await call("POST", "/api/owner/login", { pin: "4321" })).status, 503);
  assert.equal((await call("GET", "/api/clients", undefined, { authorization: "" })).status, 401);
});

test("auth: PIN é guardado como hash, nunca em texto claro", async (t) => {
  const { db, call } = await setup(t);
  await setupPin(call, "123456");
  const row = db.prepare("SELECT pin_hash, jwt_secret FROM owner_auth WHERE tenant_id = 'default'").get() as { pin_hash: string; jwt_secret: string };
  assert.ok(row);
  assert.ok(!row.pin_hash.includes("123456"), "o hash não pode conter o PIN");
  assert.ok(row.pin_hash.startsWith("pbkdf2$100000$"), "formato pbkdf2$iterações$sal$hash");
  assert.ok(row.jwt_secret.length >= 32, "segredo gerado pelo servidor");
});

// ── 2. Configurações ───────────────────────────────────────────────

test("settings: salva, lê e alimenta a agenda pública (domingo fechado)", async (t) => {
  const { call } = await setup(t);
  const salvo = await call("PUT", "/api/settings", {
    nome: "Barbearia do Carlos", whatsapp: "(11) 98888-7777", endereco: "Rua A, 123",
    antecedencia_minima_min: 120, intervalo_min: 30,
    horarios: {
      "0": { aberto: false, inicio: "09:00", fim: "18:00" },
      "1": { aberto: true, inicio: "09:00", fim: "18:00" },
      "2": { aberto: true, inicio: "09:00", fim: "18:00" },
      "3": { aberto: true, inicio: "09:00", fim: "18:00" },
      "4": { aberto: true, inicio: "09:00", fim: "18:00" },
      "5": { aberto: true, inicio: "09:00", fim: "18:00" },
      "6": { aberto: true, inicio: "09:00", fim: "18:00" },
    },
  });
  assert.equal(salvo.status, 200);
  assert.equal(salvo.body.settings.nome, "Barbearia do Carlos");
  assert.equal(salvo.body.settings.whatsapp, "11988887777");

  const loja = await call("GET", "/api/public/loja");
  assert.equal(loja.body.loja.nome, "Barbearia do Carlos");
  assert.equal(loja.body.loja.endereco, "Rua A, 123");

  // 2027-01-17 é domingo: fechado, sem horários, e agendar dá 400.
  const disp = await call("GET", "/api/public/disponibilidade?data=2027-01-17&servico_ids=1");
  assert.equal(disp.body.fechado, true);
  assert.deepEqual(disp.body.slots, []);
  assert.equal((await call("POST", "/api/public/agendamentos", BOOK({ data: "2027-01-17" }))).status, 400);

  // Horário inválido é recusado.
  const ruim = await call("PUT", "/api/settings", {
    horarios: {
      "0": { aberto: false, inicio: "09:00", fim: "18:00" },
      "1": { aberto: true, inicio: "18:00", fim: "09:00" },
      "2": { aberto: true, inicio: "09:00", fim: "18:00" },
      "3": { aberto: true, inicio: "09:00", fim: "18:00" },
      "4": { aberto: true, inicio: "09:00", fim: "18:00" },
      "5": { aberto: true, inicio: "09:00", fim: "18:00" },
      "6": { aberto: true, inicio: "09:00", fim: "18:00" },
    },
  });
  assert.equal(ruim.status, 400);
});

test("settings: expediente e intervalo mudam a grade; antecedência mínima barra o dia", async (t) => {
  const { call } = await setup(t);
  const horarios: Record<string, { aberto: boolean; inicio: string; fim: string }> = {};
  for (let d = 0; d <= 6; d++) horarios[String(d)] = { aberto: true, inicio: "10:00", fim: "12:00" };
  await call("PUT", "/api/settings", { intervalo_min: 60, antecedencia_minima_min: 1440, horarios });
  // 2027-01-15 é sexta: expediente 10:00–12:00, passo de 1h, serviço de 60 min.
  const disp = await call("GET", "/api/public/disponibilidade?data=2027-01-15&servico_ids=1");
  assert.deepEqual(disp.body.slots.map((s: { horario: string }) => s.horario), ["10:00", "11:00"]);
  // Antecedência de 1 dia: hoje não agenda (qualquer horário de hoje dá 400),
  // amanhã agenda normal.
  assert.equal((await call("POST", "/api/public/agendamentos", BOOK({ data: todayISO(), horario: "10:00" }))).status, 400);
  const amanha = await call("POST", "/api/public/agendamentos", BOOK({ data: tomorrowISO(), horario: "10:00" }));
  assert.equal(amanha.status, 201, JSON.stringify(amanha.body));
});

test("settings: folga fixa tira o profissional da agenda naquele dia", async (t) => {
  const { call } = await setup(t);
  // 2027-01-15 é sexta (dia 5). Profissional 1 de folga às sextas.
  const folga = await call("POST", "/api/settings/folgas", { staff_id: 1, dia_semana: 5 });
  assert.equal(folga.status, 201);
  const disp1 = await call("GET", "/api/public/disponibilidade?data=2027-01-15&profissional_id=1&servico_ids=1");
  assert.equal(disp1.body.fechado, true);
  // "Qualquer profissional" ainda tem horário (os outros 3 trabalham).
  const disp0 = await call("GET", "/api/public/disponibilidade?data=2027-01-15&servico_ids=1");
  assert.ok(disp0.body.slots.some((s: { disponivel: boolean }) => s.disponivel));
  // Agendar com o profissional de folga dá 400.
  assert.equal((await call("POST", "/api/public/agendamentos", BOOK({ profissional_id: 1 }))).status, 400);
  // Remover a folga devolve o profissional à agenda.
  const lista = await call("GET", "/api/settings/folgas?staff_id=1");
  assert.equal(lista.body.folgas.length, 1);
  assert.equal((await call("DELETE", `/api/settings/folgas/${lista.body.folgas[0].id}`)).status, 200);
  const disp2 = await call("GET", "/api/public/disponibilidade?data=2027-01-15&profissional_id=1&servico_ids=1");
  assert.equal(disp2.body.fechado, undefined);
  assert.ok(disp2.body.slots.length > 0);
});

// ── 3. /agendar: múltiplos serviços + qualquer profissional ───────

test("agendar: vários serviços somam duração e preço", async (t) => {
  const { call } = await setup(t);
  // Seed: serviço 1 = 60 min / R$ 50; serviço 2 = 30 min / R$ 35.
  const res = await call("POST", "/api/public/agendamentos", BOOK({ servico_ids: [1, 2], horario: "10:00" }));
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.equal(res.body.total_price, 85);
  assert.equal(res.body.appointment.end_time, "11:30");
  assert.deepEqual(res.body.servicos.map((s: { id: number }) => s.id), [1, 2]);
  const detalhe = await call("GET", "/api/appointments/1");
  assert.equal(detalhe.body.appointment.appointment_services.length, 2);
});

test("agendar: qualquer profissional aloca quem está livre; sem ninguém livre dá 409", async (t) => {
  const { call } = await setup(t);
  const primeiro = await call("POST", "/api/public/agendamentos", BOOK({ profissional_id: 1, horario: "10:00" }));
  assert.equal(primeiro.status, 201);
  assert.equal(primeiro.body.profissional_nome, "Carlos");
  const qualquer = await call("POST", "/api/public/agendamentos", BOOK({ profissional_id: 0, horario: "10:00", telefone: "(11) 98888-1111", nome: "Outro Cliente" }));
  assert.equal(qualquer.status, 201);
  assert.equal(qualquer.body.profissional_nome, "Rafael");
  // Ocupa os outros dois no mesmo horário.
  assert.equal((await call("POST", "/api/public/agendamentos", BOOK({ profissional_id: 3, horario: "10:00", telefone: "(11) 98888-2222", nome: "Terceiro" }))).status, 201);
  assert.equal((await call("POST", "/api/public/agendamentos", BOOK({ profissional_id: 4, horario: "10:00", telefone: "(11) 98888-3333", nome: "Quarto" }))).status, 201);
  const semNinguem = await call("POST", "/api/public/agendamentos", BOOK({ profissional_id: null, horario: "10:00", telefone: "(11) 98888-4444", nome: "Quinto" }));
  assert.equal(semNinguem.status, 409);
  // Disponibilidade "qualquer profissional" mostra o horário ocupado.
  const disp = await call("GET", "/api/public/disponibilidade?data=2027-01-15&servico_ids=1");
  const slot10 = disp.body.slots.find((s: { horario: string }) => s.horario === "10:00");
  assert.equal(slot10.disponivel, false);
});

// ── 4. Meus horários: buscar, cancelar e remarcar ─────────────────

test("meus horários: buscar pelo WhatsApp + código, cancelar e remarcar", async (t) => {
  const { call } = await setup(t);
  const criado = await call("POST", "/api/public/agendamentos", BOOK());
  assert.equal(criado.status, 201);
  const cod1: string = criado.body.appointment.identifier;
  assert.match(cod1, /^APT-1-[2-9A-HJ-NP-Z]{6}$/);

  // Telefone errado não encontra; certo encontra com os serviços.
  assert.equal((await call("POST", "/api/public/meus-agendamentos", { telefone: "(11) 98888-0000", codigo: cod1 })).status, 404);
  const achado = await call("POST", "/api/public/meus-agendamentos", { telefone: "(11) 99999-9999", codigo: cod1.toLowerCase() });
  assert.equal(achado.status, 200);
  assert.equal(achado.body.appointment.servicos.length, 1);
  assert.equal(achado.body.appointment.staff_name, "Carlos");

  // Cancelar e confirmar que cancelou; cancelar de novo dá 400.
  assert.equal((await call("POST", `/api/public/agendamentos/${cod1}/cancelar`, { telefone: "(11) 99999-9999" })).status, 200);
  const depois = await call("POST", "/api/public/meus-agendamentos", { telefone: "(11) 99999-9999", codigo: cod1 });
  assert.equal(depois.body.appointment.status, "cancelled");
  assert.equal((await call("POST", `/api/public/agendamentos/${cod1}/cancelar`, { telefone: "(11) 99999-9999" })).status, 400);
  // Cancelado não remarca.
  assert.equal((await call("POST", `/api/public/agendamentos/${cod1}/remarcar`, { telefone: "(11) 99999-9999", data: "2027-01-16", horario: "14:00" })).status, 400);

  // Novo agendamento remarca para outro dia e mantém o profissional.
  const criado2 = await call("POST", "/api/public/agendamentos", BOOK({ horario: "11:00" }));
  const cod2: string = criado2.body.appointment.identifier;
  assert.match(cod2, /^APT-2-[2-9A-HJ-NP-Z]{6}$/);
  const remarcado = await call("POST", `/api/public/agendamentos/${cod2}/remarcar`, { telefone: "(11) 99999-9999", data: "2027-01-16", horario: "14:00" });
  assert.equal(remarcado.status, 200, JSON.stringify(remarcado.body));
  assert.equal(remarcado.body.appointment.scheduled_date, "2027-01-16");
  assert.equal(remarcado.body.appointment.start_time, "14:00");
  assert.equal(remarcado.body.profissional_nome, "Carlos");
  // Remarcar para domingo (fechado) dá 400.
  assert.equal((await call("POST", `/api/public/agendamentos/${cod2}/remarcar`, { telefone: "(11) 99999-9999", data: "2027-01-17", horario: "14:00" })).status, 400);
});

// ── 5. Financeiro e comissões ──────────────────────────────────────

test("financeiro: concluir sem forma de pagamento é rejeitado; comissão é calculada e travada", async (t) => {
  const { call } = await setup(t);
  const hoje = todayISO();
  // Profissional 1 com 20% de comissão.
  assert.equal((await call("PUT", "/api/staff/1", { comissao_percent: 20 })).status, 200);
  const criado = await call("POST", "/api/appointments", {
    client_id: 1, staff_id: 1, scheduled_date: hoje, start_time: "10:00", service_ids: [1],
  });
  assert.equal(criado.status, 201);
  const id = criado.body.appointment.id;
  assert.equal(criado.body.appointment.total_price, 50);

  // Sem forma de pagamento não conclui.
  assert.equal((await call("PUT", `/api/appointments/${id}`, { status: "completed" })).status, 400);
  // Forma inválida também não.
  assert.equal((await call("PUT", `/api/appointments/${id}`, { status: "completed", forma_pagamento: "boleto" })).status, 400);
  // Com Pix conclui e trava a comissão (20% de R$ 50 = R$ 10).
  assert.equal((await call("PUT", `/api/appointments/${id}`, { status: "completed", forma_pagamento: "pix" })).status, 200);
  const detalhe = await call("GET", `/api/appointments/${id}`);
  assert.equal(detalhe.body.appointment.forma_pagamento, "pix");
  assert.equal(detalhe.body.appointment.comissao_valor, 10);

  // Segundo atendimento, em dinheiro, com outro profissional sem comissão.
  const criado2 = await call("POST", "/api/appointments", {
    client_id: 2, staff_id: 2, scheduled_date: hoje, start_time: "11:00", service_ids: [1],
  });
  assert.equal((await call("PUT", `/api/appointments/${criado2.body.appointment.id}`, { status: "completed", forma_pagamento: "dinheiro" })).status, 200);
  const detalhe2 = await call("GET", `/api/appointments/${criado2.body.appointment.id}`);
  assert.equal(detalhe2.body.appointment.comissao_valor, 0);

  // Caixa do dia: por forma de pagamento e comissões por barbeiro.
  const caixa = await call("GET", "/api/caixa-do-dia");
  assert.equal(caixa.body.valor_concluido, 100);
  const porForma = new Map(caixa.body.por_forma_pagamento.map((f: { forma_pagamento: string; valor: number }) => [f.forma_pagamento, f.valor]));
  assert.equal(porForma.get("pix"), 50);
  assert.equal(porForma.get("dinheiro"), 50);
  const comissoes = new Map(caixa.body.comissoes.map((c: { staff_name: string; comissao: number }) => [c.staff_name, c.comissao]));
  assert.equal(comissoes.get("Carlos"), 10);
  assert.equal(comissoes.get("Rafael"), 0);
});

test("financeiro: comissão acima de 100% é recusada; tenant não vê o caixa do outro", async (t) => {
  const { call } = await setup(t);
  assert.equal((await call("PUT", "/api/staff/1", { comissao_percent: 150 })).status, 400);
  assert.equal((await call("POST", "/api/staff", { name: "Novo", phone: "(11) 99999-0000", comissao_percent: 101 })).status, 400);
  // Outro tenant não vê os agendamentos nem as configurações deste.
  const outro = { "x-facin-tenant": "outra-loja" };
  const lista = await call("GET", "/api/appointments", undefined, outro);
  assert.equal(lista.body.total, 0);
  const cfgOutro = await call("GET", "/api/settings", undefined, outro);
  assert.equal(cfgOutro.body.settings.nome, "");
  await call("PUT", "/api/settings", { nome: "Loja B" }, outro);
  const cfgDefault = await call("GET", "/api/settings");
  assert.equal(cfgDefault.body.settings.nome, "");
});
