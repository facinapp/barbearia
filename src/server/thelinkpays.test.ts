import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { before, test } from "node:test";
import { superficieDoEndereco, slugReservado } from "../shared/rotas.ts";
import { comoDono } from "./test-helpers.ts";

// thelinkpays + multi-tenant por endereço. O SDK oficial está em
// core/thelinkpays-sdk.ts; aqui ele é trocado, no bundle, por um SDK falso
// com a mesma interface (createThelinkpays), controlado pelo teste.
const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve("vite"))("esbuild");

interface FakeTlp {
  free: boolean | undefined;
  limits: Record<string, number | null>;
  allowed: boolean | null;
  falhar: boolean;
  chamadas: { account: string; metric: string; used: number }[];
  upgrades: { account: string; returnUrl: string }[];
  refreshes: string[];
}
const fake = (): FakeTlp => (globalThis as any).__fakeTlp;

const SDK_FALSO = `
export function createThelinkpays(opcoes) {
  if (!opcoes.secret.startsWith("tlp_sk_")) throw Object.assign(new Error("chave"), { code: "APP_KEY_INVALID" });
  const f = () => globalThis.__fakeTlp;
  return {
    async canUse(account, metric, used) {
      f().chamadas.push({ account, metric, used });
      if (f().falhar) throw new Error("thelinkpays fora do ar");
      const pago = f().free === false;
      const limit = pago ? null : (f().limits[metric] ?? null);
      const allowed = f().allowed ?? (limit === null || used < limit);
      return { allowed, limit, plan: { account, plan: pago ? "paid" : "free", state: null, validUntil: null, limits: pago ? null : f().limits } };
    },
    async upgradeUrl(account, returnUrl) {
      f().upgrades.push({ account, returnUrl });
      return "https://thelinkpays.com/u/teste-" + account;
    },
    refresh(account) { f().refreshes.push(account); },
    async plan(account) { return { account, plan: "free", state: null, validUntil: null, limits: f().limits }; },
  };
}`;

let bundle: string;
let scenario = 0;
before(async () => {
  const result = await build({
    entryPoints: [new URL("./index.ts", import.meta.url).pathname],
    bundle: true, platform: "node", format: "esm", write: false,
    plugins: [{
      name: "sdk-falso",
      setup(b: any) {
        b.onLoad({ filter: /thelinkpays-sdk\.ts$/ }, () => ({ contents: SDK_FALSO, loader: "js" }));
      },
    }],
  });
  bundle = `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`;
});

async function setup(t: { after: (fn: () => void) => void }, extraEnv: Record<string, string> = { THELINKPAYS_SECRET: "tlp_sk_teste" }) {
  (globalThis as any).__fakeTlp = {
    free: true, limits: { agendamentos_mes: 2 }, allowed: null, falhar: false, chamadas: [], upgrades: [], refreshes: [],
  } satisfies FakeTlp;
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
    const response = await app.request(`https://barbearia.facin.app${path}`, {
      method, headers: { "content-type": "application/json", ...(await comoDono(db, path, headers)) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }, env);
    return { status: response.status, body: await response.json() };
  };
  return { db, call };
}

async function criarBarbearia(call: Awaited<ReturnType<typeof setup>>["call"], nome = "Navalha de Ouro") {
  const r = await call("POST", "/api/auth/cadastro", {
    nome_barbearia: nome, nome_dono: "Dono Teste", email: `${Math.random().toString(36).slice(2)}@teste.com`, senha: "segredo123",
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const tenant: string = r.body.tenant;
  return { tenant, auth: { Authorization: `Bearer ${r.body.token}`, "x-facin-tenant": tenant } };
}

function contaDe(db: DatabaseSync, tenant: string): string {
  const row = db.prepare("SELECT conta_id FROM tenants WHERE tenant_id = ?").get(tenant) as { conta_id: string } | undefined;
  assert.ok(row?.conta_id, "o tenant precisa ter conta_id");
  return row!.conta_id;
}

let seq = 0;
async function concluirAgendamentos(db: DatabaseSync, call: Awaited<ReturnType<typeof setup>>["call"], tenant: string, auth: Record<string, string>, quantos: number) {
  const cliente = db.prepare("INSERT INTO clients (tenant_id, name, phone) VALUES (?, 'Cliente', '(11) 98888-7777')").run(tenant);
  for (let i = 0; i < quantos; i++) {
    const r = db.prepare(
      "INSERT INTO appointments (tenant_id, identifier, client_id, scheduled_date, start_time, end_time, total_price, status) VALUES (?, ?, ?, '2026-12-10', '09:00', '09:30', 50, 'confirmed')",
    ).run(tenant, `TLP-${++seq}`, Number(cliente.lastInsertRowid));
    const put = await call("PUT", `/api/appointments/${Number(r.lastInsertRowid)}`, { status: "completed", forma_pagamento: "pix" }, auth);
    assert.equal(put.status, 200, JSON.stringify(put.body));
  }
}

// ── Endereços ──────────────────────────────────────────────────────

test("rotas: /comecar, /<slug>, /<slug>/agendar e /p/<slug> antigo", () => {
  assert.deepEqual(superficieDoEndereco("/"), { tipo: "landing", modo: "entrar" });
  assert.deepEqual(superficieDoEndereco("/comecar"), { tipo: "landing", modo: "criar" });
  assert.deepEqual(superficieDoEndereco("/navalha-de-ouro"), { tipo: "vitrine", slug: "navalha-de-ouro" });
  assert.deepEqual(superficieDoEndereco("/navalha-de-ouro/agendar"), { tipo: "agendar", slug: "navalha-de-ouro" });
  assert.deepEqual(superficieDoEndereco("/agendar"), { tipo: "agendar", slug: null });
  assert.deepEqual(superficieDoEndereco("/p/navalha-de-ouro"), { tipo: "redirecionar", para: "/navalha-de-ouro" });
  assert.deepEqual(superficieDoEndereco("/painel"), { tipo: "painel" });
  assert.deepEqual(superficieDoEndereco("/appointments/12"), { tipo: "painel" });
  assert.deepEqual(superficieDoEndereco("/plano"), { tipo: "painel" });
  assert.equal(slugReservado("comecar"), true);
  assert.equal(slugReservado("navalha"), false);
});

test("cadastro: nome igual a uma rota do app ganha sufixo; trocar o slug para rota do app é recusado", async (t) => {
  const { call } = await setup(t, {});
  const { tenant, auth } = await criarBarbearia(call, "Plano");
  assert.equal(tenant, "plano-2");
  const troca = await call("POST", "/api/tenants/slug", { novo_slug: "painel" }, auth);
  assert.equal(troca.status, 400);
  assert.match(troca.body.error, /próprio app/);
});

// ── thelinkpays ────────────────────────────────────────────────────

test("thelinkpays: limite vem do plan.limits, conta é o conta_id do tenant e o uso vai junto", async (t) => {
  const { db, call } = await setup(t);
  const { tenant, auth } = await criarBarbearia(call);
  const conta = contaDe(db, tenant);
  assert.match(conta, /^[0-9a-f-]{36}$/, "conta aleatória, nunca o slug");
  const antes = await call("GET", "/api/plano", undefined, auth);
  assert.equal(antes.body.plano.cobranca, "thelinkpays");
  assert.equal(antes.body.plano.teto, 2);
  assert.equal(antes.body.plano.teto_gratis, 2);
  assert.equal(antes.body.plano.upgrade_disponivel, true);
  const ultima = fake().chamadas.at(-1)!;
  assert.deepEqual(ultima, { account: conta, metric: "agendamentos_mes", used: 0 });

  await concluirAgendamentos(db, call, tenant, auth, 2);
  const depois = await call("GET", "/api/plano", undefined, auth);
  assert.equal(depois.body.plano.uso, 2);
  assert.equal(depois.body.plano.estado, "carencia");
  assert.equal(fake().chamadas.at(-1)!.used, 2);
});

test("thelinkpays: upgrade devolve o link e a volta atualiza o plano para pago", async (t) => {
  const { db, call } = await setup(t);
  const { tenant, auth } = await criarBarbearia(call);
  const conta = contaDe(db, tenant);
  const up = await call("POST", "/api/plano/upgrade", undefined, auth);
  assert.equal(up.status, 200, JSON.stringify(up.body));
  assert.equal(up.body.url, `https://thelinkpays.com/u/teste-${conta}`);
  assert.equal(fake().upgrades[0].returnUrl, "https://barbearia.facin.app/plano?voltou_do_upgrade=1");

  // Pagou no thelinkpays: o plano deixa de ser free e não tem limite.
  fake().free = false;
  fake().limits = {};
  const volta = await call("POST", "/api/plano/atualizar", undefined, auth);
  assert.equal(volta.status, 200);
  assert.deepEqual(fake().refreshes, [conta]);
  assert.equal(volta.body.plano.plano, "pago");
  assert.equal(volta.body.plano.teto, null);
  assert.equal(volta.body.plano.upgrade_disponivel, false);
  assert.equal(volta.body.plano.recursos.venda_produtos, true);
  // Upgrade e atualizar são do dono: sem token, 401.
  assert.equal((await call("POST", "/api/plano/upgrade", undefined, { "x-facin-tenant": tenant, authorization: "" })).status, 401);
});

test("thelinkpays fora do ar: sem resposta anterior fica no grátis local (teto 60); com resposta anterior reaproveita", async (t) => {
  const { db, call } = await setup(t);
  const { tenant, auth } = await criarBarbearia(call);
  fake().falhar = true;
  const erros: unknown[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => { erros.push(args); };
  try {
    const livre = await call("GET", "/api/plano", undefined, auth);
    assert.equal(livre.body.plano.plano, "gratis");
    assert.equal(livre.body.plano.pode_criar_agendamento, true);
    assert.equal(livre.body.plano.teto, 60);
    assert.ok(erros.length > 0, "o erro precisa ser registrado");

    fake().falhar = false;
    await call("GET", "/api/plano", undefined, auth);
    await concluirAgendamentos(db, call, tenant, auth, 2);
    fake().falhar = true;
    const cache = await call("GET", "/api/plano", undefined, auth);
    assert.equal(cache.body.plano.teto, 2);
    assert.equal(cache.body.plano.estado, "carencia");
  } finally {
    console.error = original;
  }
});

test("thelinkpays: fora do ar e sem resposta anterior, a barbearia fica no grátis local", async (t) => {
  // Portado do main (#6): sem resposta, nunca vira grátis sem teto.
  const { call } = await setup(t);
  const { auth } = await criarBarbearia(call);
  fake().falhar = true;
  const original = console.error;
  console.error = () => {};
  try {
    const r = await call("GET", "/api/plano", undefined, auth);
    assert.equal(r.status, 200);
    assert.equal(r.body.plano.plano, "gratis");
    assert.equal(r.body.plano.teto, 60);
  } finally {
    console.error = original;
  }
});

test("thelinkpays: plano grátis sem agendamentos_mes no Studio usa o teto local", async (t) => {
  const { call } = await setup(t);
  const { auth } = await criarBarbearia(call);
  fake().limits = {};
  const r = await call("GET", "/api/plano", undefined, auth);
  assert.equal(r.body.plano.plano, "gratis");
  assert.equal(r.body.plano.teto, 60);
});

test("thelinkpays: trocar o slug não troca a conta; quem pega o slug antigo ganha outra conta", async (t) => {
  const { db, call } = await setup(t);
  const { tenant, auth } = await criarBarbearia(call);
  const conta = contaDe(db, tenant);
  const troca = await call("POST", "/api/tenants/slug", { novo_slug: "navalha-nova" }, auth);
  assert.equal(troca.status, 200, JSON.stringify(troca.body));
  await call("GET", "/api/plano", undefined, { Authorization: `Bearer ${troca.body.token}`, "x-facin-tenant": "navalha-nova" });
  assert.equal(fake().chamadas.at(-1)!.account, conta);
  // Outra barbearia com o mesmo nome não fica com o slug antigo (reservado
  // para sempre, rodada 3) e nunca com a conta (nem o plano pago) da primeira.
  const segunda = await criarBarbearia(call);
  assert.notEqual(segunda.tenant, tenant);
  assert.notEqual(contaDe(db, segunda.tenant), conta);
});

test("sem THELINKPAYS_SECRET: plano manual, sem upgrade online", async (t) => {
  const { call } = await setup(t, {});
  const { auth } = await criarBarbearia(call);
  const plano = await call("GET", "/api/plano", undefined, auth);
  assert.equal(plano.body.plano.cobranca, "manual");
  assert.equal(plano.body.plano.upgrade_disponivel, false);
  assert.equal(plano.body.plano.teto, 60);
  assert.equal(fake().chamadas.length, 0);
  assert.equal((await call("POST", "/api/plano/upgrade", undefined, auth)).status, 503);
});
