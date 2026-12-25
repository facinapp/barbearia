import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { before, test } from "node:test";
import { avaliarPlano, inicioDoProximoMes, mesDoNegocio, planoPadrao } from "./lib/plano-regras.ts";
import { CARENCIA_HORAS, TETO_GRATIS_MES } from "./lib/plano-config.ts";
import { comoDono } from "./test-helpers.ts";

// Onda PLG: plano por barbearia, uso mensal de agendamentos concluídos e
// soft-paywall. Mesmo harness das outras fases (bundle das rotas reais).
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

const SUPORTE = "segredo-do-suporte";
const B = "barbearia-b";
const HORA = 60 * 60 * 1000;

async function setup(t: { after: (fn: () => void) => void }, extraEnv: Record<string, string> = {}) {
  const { default: app } = await import(`${bundle}#${scenario++}`);
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(readFileSync(new URL("./schema.sql", import.meta.url), "utf8"));
  const env = {
    FACIN_SUPORTE_TOKEN: SUPORTE,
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
  // Primeira chamada semeia o tenant piloto.
  await call("GET", "/api/plano");
  return { db, call };
}

let seq = 0;
function inserirAgendamentos(db: DatabaseSync, tenant: string, quantos: number): number[] {
  let cliente = db.prepare("SELECT id FROM clients WHERE tenant_id = ? LIMIT 1").get(tenant) as { id: number } | undefined;
  if (!cliente) {
    const r = db.prepare("INSERT INTO clients (tenant_id, name, phone) VALUES (?, 'Cliente', '(11) 98888-7777')").run(tenant);
    cliente = { id: Number(r.lastInsertRowid) };
  }
  const ids: number[] = [];
  for (let i = 0; i < quantos; i++) {
    const r = db.prepare(
      "INSERT INTO appointments (tenant_id, identifier, client_id, scheduled_date, start_time, end_time, total_price, status) VALUES (?, ?, ?, '2026-12-10', '09:00', '09:30', 50, 'confirmed')",
    ).run(tenant, `PLG-${tenant}-${++seq}`, cliente.id);
    ids.push(Number(r.lastInsertRowid));
  }
  return ids;
}

const concluir = { status: "completed", forma_pagamento: "pix" };
const doTenant = (tenant: string) => ({ "x-facin-tenant": tenant });
const novoAgendamento = (patch: object = {}) => ({
  client_id: 1, staff_id: 1, scheduled_date: "2027-01-15", start_time: "10:00", service_ids: [1], allow_conflict: true, ...patch,
});
const BOOK = (horario: string) => ({
  servico_ids: [1], profissional_id: 1, data: "2027-01-15",
  horario, nome: "Carlos Silva", telefone: "(11) 99999-9999",
});

async function atingirTeto(db: DatabaseSync, call: Awaited<ReturnType<typeof setup>>["call"], tenant = "default") {
  const ids = inserirAgendamentos(db, tenant, TETO_GRATIS_MES);
  for (const id of ids) {
    const r = await call("PUT", `/api/appointments/${id}`, concluir, doTenant(tenant));
    assert.equal(r.status, 200, JSON.stringify(r.body));
  }
}

function encerrarCarencia(db: DatabaseSync, tenant = "default") {
  db.prepare("UPDATE tenant_plano SET carencia_inicio = ? WHERE tenant_id = ?")
    .run(new Date(Date.now() - (CARENCIA_HORAS + 1) * HORA).toISOString(), tenant);
}

// ── Regras puras ─────────────────────────────────────────────────────

test("plano: o mês é o do relógio de São Paulo, não o de UTC", () => {
  assert.equal(mesDoNegocio(new Date("2026-12-01T02:59:59Z")), "2026-11");
  assert.equal(mesDoNegocio(new Date("2026-12-01T03:00:00Z")), "2026-12");
  assert.equal(inicioDoProximoMes("2026-12"), "2027-01-01");
  assert.equal(inicioDoProximoMes("2027-01"), "2027-02-01");
});

test("plano: estados do grátis (livre, perto, carência, pausado) e pago sem teto", () => {
  const now = new Date("2026-12-15T15:00:00Z");
  const mes = mesDoNegocio(now);
  const base = planoPadrao("default");
  assert.equal(avaliarPlano({ plano: base, uso: 10, now }).estado, "livre");
  assert.equal(avaliarPlano({ plano: base, uso: 48, now }).estado, "perto_do_teto");

  const emCarencia = avaliarPlano({
    plano: { ...base, carencia_mes: mes, carencia_inicio: new Date(now.getTime() - HORA).toISOString() }, uso: 60, now,
  });
  assert.equal(emCarencia.estado, "carencia");
  assert.equal(emCarencia.pode_criar_agendamento, true);
  assert.equal(emCarencia.carencia?.horas_restantes, CARENCIA_HORAS - 1);

  const pausado = avaliarPlano({
    plano: { ...base, carencia_mes: mes, carencia_inicio: new Date(now.getTime() - 73 * HORA).toISOString() }, uso: 61, now,
  });
  assert.equal(pausado.estado, "pausado");
  assert.equal(pausado.pode_criar_agendamento, false);

  // Carência de um mês anterior não vale para o mês novo.
  const velha = avaliarPlano({
    plano: { ...base, carencia_mes: "2026-11", carencia_inicio: "2026-11-02T10:00:00.000Z" }, uso: 60, now,
  });
  assert.equal(velha.estado, "carencia");

  const pago = avaliarPlano({ plano: { ...base, plano: "pago", usuarios_extras: 2 }, uso: 5000, now });
  assert.equal(pago.estado, "pago");
  assert.equal(pago.teto, null);
  assert.equal(pago.pode_criar_agendamento, true);
  assert.equal(pago.acessos_painel, 3);
  assert.equal(avaliarPlano({ plano: base, uso: 0, now }).acessos_painel, 1);
});

// ── Contador ─────────────────────────────────────────────────────────

test("contador: só a conclusão conta, uma vez por agendamento", async (t) => {
  const { db, call } = await setup(t);
  const criado = await call("POST", "/api/appointments", novoAgendamento());
  assert.equal(criado.status, 201, JSON.stringify(criado.body));
  const id = criado.body.appointment.id;
  assert.equal((await call("GET", "/api/plano")).body.plano.uso, 0, "criar não conta");

  await call("PUT", `/api/appointments/${id}`, { status: "in_progress" });
  assert.equal((await call("GET", "/api/plano")).body.plano.uso, 0, "atendimento em andamento não conta");

  assert.equal((await call("PUT", `/api/appointments/${id}`, concluir)).status, 200);
  assert.equal((await call("GET", "/api/plano")).body.plano.uso, 1);

  // Salvar de novo como concluído, reabrir e concluir outra vez: segue 1.
  await call("PUT", `/api/appointments/${id}`, { ...concluir, notes: "corte + barba" });
  await call("PUT", `/api/appointments/${id}`, { status: "confirmed" });
  await call("PUT", `/api/appointments/${id}`, concluir);
  assert.equal((await call("GET", "/api/plano")).body.plano.uso, 1);
  const linhas = db.prepare("SELECT COUNT(*) as n FROM uso_mensal WHERE tenant_id = 'default'").get() as { n: number };
  assert.equal(linhas.n, 1);

  // Cancelar outro agendamento não conta.
  const outro = await call("POST", "/api/appointments", novoAgendamento({ start_time: "11:00" }));
  await call("PUT", `/api/appointments/${outro.body.appointment.id}`, { status: "cancelled" });
  assert.equal((await call("GET", "/api/plano")).body.plano.uso, 1);
});

test("contador: a virada do mês zera o uso", async (t) => {
  const { db, call } = await setup(t);
  for (const id of inserirAgendamentos(db, "default", 3)) await call("PUT", `/api/appointments/${id}`, concluir);
  const antes = (await call("GET", "/api/plano")).body.plano;
  assert.equal(antes.uso, 3);
  assert.equal(antes.mes, mesDoNegocio());

  // Os 3 concluídos passam a ser do mês anterior: o mês corrente começa do zero.
  db.prepare("UPDATE uso_mensal SET mes = '2000-01' WHERE tenant_id = 'default'").run();
  const depois = (await call("GET", "/api/plano")).body.plano;
  assert.equal(depois.uso, 0);
  assert.equal(depois.estado, "livre");
  assert.equal(depois.reinicia_em, inicioDoProximoMes(mesDoNegocio()));
});

// ── Soft-paywall ─────────────────────────────────────────────────────

test("teto: ao atingir 60 abre a carência de 72h sem bloquear nada", async (t) => {
  const { db, call } = await setup(t);
  await atingirTeto(db, call);
  const plano = (await call("GET", "/api/plano")).body.plano;
  assert.equal(plano.uso, TETO_GRATIS_MES);
  assert.equal(plano.estado, "carencia");
  assert.equal(plano.pode_criar_agendamento, true);
  const inicio = new Date(plano.carencia.inicio).getTime();
  assert.equal(new Date(plano.carencia.fim).getTime() - inicio, CARENCIA_HORAS * HORA);
  // A carência abriu no momento da conclusão que atingiu o teto.
  const linha = db.prepare("SELECT carencia_mes FROM tenant_plano WHERE tenant_id = 'default'").get() as { carencia_mes: string };
  assert.equal(linha.carencia_mes, mesDoNegocio());

  // Tudo segue funcionando: painel e agenda online criam normalmente.
  assert.equal((await call("POST", "/api/appointments", novoAgendamento())).status, 201);
  assert.equal((await call("POST", "/api/public/agendamentos", BOOK("14:00"))).status, 201);
  assert.equal((await call("GET", "/api/public/loja")).body.loja.agenda_online_pausada, false);

  // Novas conclusões durante a carência não reiniciam o prazo.
  const [extra] = inserirAgendamentos(db, "default", 1);
  await call("PUT", `/api/appointments/${extra}`, concluir);
  const depois = (await call("GET", "/api/plano")).body.plano;
  assert.equal(depois.uso, TETO_GRATIS_MES + 1);
  assert.equal(depois.carencia.inicio, plano.carencia.inicio);
});

test("fim da carência: pausa só NOVOS agendamentos; caixa, agenda e atendimentos seguem", async (t) => {
  const { db, call } = await setup(t);
  await atingirTeto(db, call);
  const [emAndamento, marcado, aCancelar] = inserirAgendamentos(db, "default", 3);
  encerrarCarencia(db);

  const plano = (await call("GET", "/api/plano")).body.plano;
  assert.equal(plano.estado, "pausado");
  assert.equal(plano.pode_criar_agendamento, false);

  const painel = await call("POST", "/api/appointments", novoAgendamento());
  assert.equal(painel.status, 402);
  assert.equal(painel.body.codigo, "limite_do_plano");
  assert.match(painel.body.error, /A agenda já marcada, o caixa e os atendimentos seguem normais/);
  const publico = await call("POST", "/api/public/agendamentos", BOOK("15:00"));
  assert.equal(publico.status, 402);
  assert.equal(publico.body.codigo, "agenda_pausada");
  assert.match(publico.body.error, /WhatsApp/);
  assert.equal((await call("GET", "/api/public/loja")).body.loja.agenda_online_pausada, true);

  // Nunca trava: atender, concluir, remarcar, cancelar, caixa e leitura.
  assert.equal((await call("PUT", `/api/appointments/${emAndamento}`, { status: "in_progress" })).status, 200);
  assert.equal((await call("PUT", `/api/appointments/${emAndamento}`, concluir)).status, 200);
  assert.equal((await call("PUT", `/api/appointments/${marcado}`, { start_time: "16:00", allow_conflict: true })).status, 200);
  assert.equal((await call("PUT", `/api/appointments/${aCancelar}`, { status: "cancelled" })).status, 200);
  assert.equal((await call("GET", "/api/caixa-do-dia")).status, 200);
  assert.equal((await call("GET", "/api/appointments")).status, 200);
  assert.equal((await call("GET", "/api/clients")).status, 200);
  assert.equal((await call("GET", `/api/appointments/${marcado}`)).status, 200);
  assert.equal((await call("GET", "/api/public/servicos")).status, 200);

  // Ativar o pago pelo suporte destrava na hora.
  const ativado = await call("POST", "/api/suporte/plano", { plano: "pago", ativado_por: "Suporte facin" }, { "x-facin-suporte": SUPORTE });
  assert.equal(ativado.status, 200, JSON.stringify(ativado.body));
  assert.equal((await call("POST", "/api/appointments", novoAgendamento())).status, 201);
});

test("pago: nunca bloqueia, mesmo muito acima do teto do grátis", async (t) => {
  const { db, call } = await setup(t);
  db.prepare("INSERT INTO tenant_plano (tenant_id, plano, carencia_mes, carencia_inicio) VALUES ('default', 'pago', ?, ?)")
    .run(mesDoNegocio(), new Date(Date.now() - 500 * HORA).toISOString());
  await atingirTeto(db, call);
  for (const id of inserirAgendamentos(db, "default", 20)) await call("PUT", `/api/appointments/${id}`, concluir);
  const plano = (await call("GET", "/api/plano")).body.plano;
  assert.equal(plano.estado, "pago");
  assert.equal(plano.uso, TETO_GRATIS_MES + 20);
  assert.equal(plano.teto, null);
  assert.equal(plano.pode_criar_agendamento, true);
  assert.equal((await call("POST", "/api/appointments", novoAgendamento())).status, 201);
  assert.equal((await call("POST", "/api/public/agendamentos", BOOK("09:00"))).status, 201);
});

// ── Isolamento entre barbearias ──────────────────────────────────────

test("isolamento: o uso e a pausa da barbearia A não aparecem nem afetam a B", async (t) => {
  const { db, call } = await setup(t);
  await call("GET", "/api/plano", undefined, doTenant(B));
  db.prepare("INSERT OR IGNORE INTO tenants (tenant_id) VALUES (?)").run(B);
  await atingirTeto(db, call);
  encerrarCarencia(db);
  assert.equal((await call("GET", "/api/plano")).body.plano.estado, "pausado");

  const planoB = (await call("GET", "/api/plano", undefined, doTenant(B))).body.plano;
  assert.equal(planoB.uso, 0);
  assert.equal(planoB.estado, "livre");
  assert.equal((await call("GET", "/api/public/loja", undefined, doTenant(B))).body.loja.agenda_online_pausada, false);

  // B conclui: conta só para B; o id de um agendamento de A não conclui nada em B.
  const [idB] = inserirAgendamentos(db, B, 1);
  assert.equal((await call("PUT", `/api/appointments/${idB}`, concluir, doTenant(B))).status, 200);
  const idA = (db.prepare("SELECT id FROM appointments WHERE tenant_id = 'default' AND status = 'confirmed' LIMIT 1").get() as { id: number } | undefined)?.id
    ?? inserirAgendamentos(db, "default", 1)[0];
  assert.equal((await call("PUT", `/api/appointments/${idA}`, concluir, doTenant(B))).status, 404);
  assert.equal((await call("GET", "/api/plano", undefined, doTenant(B))).body.plano.uso, 1);
  assert.equal((await call("GET", "/api/plano")).body.plano.uso, TETO_GRATIS_MES);

  // Ativar o pago em B não destrava A.
  await call("POST", "/api/suporte/plano", { plano: "pago", ativado_por: "Suporte" }, { ...doTenant(B), "x-facin-suporte": SUPORTE });
  assert.equal((await call("GET", "/api/plano", undefined, doTenant(B))).body.plano.estado, "pago");
  assert.equal((await call("GET", "/api/plano")).body.plano.estado, "pausado");
  const usoA = db.prepare("SELECT COUNT(*) as n FROM uso_mensal WHERE tenant_id = 'default'").get() as { n: number };
  assert.equal(usoA.n, TETO_GRATIS_MES);
});

// ── Marca facin e ativação manual ────────────────────────────────────

test("marca: aparece no grátis e some no pago", async (t) => {
  const { call } = await setup(t);
  assert.equal((await call("GET", "/api/public/loja")).body.loja.marca_facin, true);
  await call("POST", "/api/suporte/plano", { plano: "pago", ativado_por: "Suporte" }, { "x-facin-suporte": SUPORTE });
  assert.equal((await call("GET", "/api/public/loja")).body.loja.marca_facin, false);
  await call("POST", "/api/suporte/plano", { plano: "gratis", ativado_por: "Suporte" }, { "x-facin-suporte": SUPORTE });
  assert.equal((await call("GET", "/api/public/loja")).body.loja.marca_facin, true);
});

test("suporte: ativação manual exige o segredo e fica registrada no banco", async (t) => {
  const { db, call } = await setup(t);
  const corpo = { plano: "pago", ativado_por: "Ana (suporte)", observacao: "Pix recebido à mão", usuarios_extras: 2 };
  assert.equal((await call("POST", "/api/suporte/plano", corpo)).status, 401);
  assert.equal((await call("POST", "/api/suporte/plano", corpo, { "x-facin-suporte": "errado" })).status, 401);
  assert.equal((await call("POST", "/api/suporte/plano", corpo, { ...doTenant("nao-existe"), "x-facin-suporte": SUPORTE })).status, 404);

  const ok = await call("POST", "/api/suporte/plano", corpo, { "x-facin-suporte": SUPORTE });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.plano.plano, "pago");
  assert.equal(ok.body.plano.acessos_painel, 3);
  const row = db.prepare("SELECT plano, origem, ativado_por, observacao, ativado_em FROM tenant_plano WHERE tenant_id = 'default'").get() as Record<string, string>;
  assert.equal(row.plano, "pago");
  assert.equal(row.origem, "manual");
  assert.equal(row.ativado_por, "Ana (suporte)");
  assert.equal(row.observacao, "Pix recebido à mão");
  assert.ok(row.ativado_em);

  // GET /api/plano nunca devolve preço.
  const plano = await call("GET", "/api/plano");
  assert.equal(JSON.stringify(plano.body).includes("29.9"), false);
  assert.equal("preco" in plano.body.plano, false);
});

test("suporte: sem segredo configurado, a ativação fica desligada", async (t) => {
  const { call } = await setup(t, { FACIN_SUPORTE_TOKEN: "" });
  const r = await call("POST", "/api/suporte/plano", { plano: "pago", ativado_por: "x" }, { "x-facin-suporte": "" });
  assert.equal(r.status, 503);
});
