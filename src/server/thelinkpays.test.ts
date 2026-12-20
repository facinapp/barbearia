import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { before, test } from "node:test";

// Plano pago vendido no thelinkpays: o Worker pergunta o plano da conta
// (tenant) e pede o link de upgrade. O thelinkpays aqui é um fetch falso.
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

const TLP = "https://thelinkpays.test";
const SECRET = "tlp_sk_teste_123";

interface Chamada { url: string; method: string; auth: string; body: unknown }
type Resposta = { status: number; body: unknown };

async function setup(
  t: { after: (fn: () => void) => void },
  responder: (c: Chamada) => Resposta,
  extraEnv: Record<string, string> = { THELINKPAYS_SECRET: SECRET, THELINKPAYS_URL: TLP },
) {
  const chamadas: Chamada[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    const c: Chamada = {
      url, method: init.method ?? "GET",
      auth: String((init.headers as Record<string, string>)?.authorization ?? ""),
      body: init.body ? JSON.parse(String(init.body)) : null,
    };
    chamadas.push(c);
    const r = responder(c);
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  t.after(() => { globalThis.fetch = original; });

  const { default: app } = await import(`${bundle}#tlp${scenario++}`);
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
      method, headers: { "content-type": "application/json", ...(headers ?? {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }, env);
    return { status: response.status, body: await response.json() };
  };
  return { db, call, chamadas };
}

const GRATIS = (limite: number) => ({
  status: 200,
  body: { account: "default", plan: "free", state: null, validUntil: null, limits: { agendamentos_mes: limite } },
});
const PAGO = {
  status: 200,
  body: { account: "default", plan: "paid", state: "ACTIVE", validUntil: "2027-01-20T00:00:00.000Z", limits: null },
};

test("thelinkpays: conta sem assinatura fica no grátis com o limite do Studio", async (t) => {
  const { call, chamadas } = await setup(t, () => GRATIS(25));
  const r = await call("GET", "/api/plano");
  assert.equal(r.status, 200);
  assert.equal(r.body.plano.plano, "gratis");
  assert.equal(r.body.plano.teto, 25);
  assert.equal(r.body.plano.teto_gratis, 25);
  assert.equal(r.body.plano.upgrade_disponivel, true);
  const plano = chamadas.find((c) => c.url.includes("/api/sdk/v1/plan"));
  assert.ok(plano, "perguntou o plano ao thelinkpays");
  assert.equal(plano.url, `${TLP}/api/sdk/v1/plan?account=default`);
  assert.equal(plano.auth, `Bearer ${SECRET}`);
});

test("thelinkpays: assinatura ativa vira plano pago, sem teto e sem botão de upgrade", async (t) => {
  const { call } = await setup(t, () => PAGO);
  const r = await call("GET", "/api/plano");
  assert.equal(r.body.plano.plano, "pago");
  assert.equal(r.body.plano.estado, "pago");
  assert.equal(r.body.plano.teto, null);
  assert.equal(r.body.plano.recursos.venda_produtos, true);
  assert.equal(r.body.plano.upgrade_disponivel, false);
});

test("thelinkpays: fora do ar e sem resposta anterior, a barbearia fica no grátis local", async (t) => {
  const { call } = await setup(t, () => ({ status: 503, body: { error: { code: "DOWN", message: "fora" } } }));
  const r = await call("GET", "/api/plano");
  assert.equal(r.status, 200);
  assert.equal(r.body.plano.plano, "gratis");
  assert.equal(r.body.plano.teto, 60);
});

test("thelinkpays: botão de upgrade pede o link com a volta para a tela de plano", async (t) => {
  const { call, chamadas } = await setup(t, (c) =>
    c.url.endsWith("/api/sdk/v1/upgrade-links")
      ? { status: 201, body: { url: `${TLP}/upgrade/abc` } }
      : GRATIS(60));
  const r = await call("POST", "/api/plano/upgrade");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.url, `${TLP}/upgrade/abc`);
  const pedido = chamadas.find((c) => c.url.endsWith("/api/sdk/v1/upgrade-links"));
  assert.ok(pedido);
  assert.equal(pedido.method, "POST");
  assert.deepEqual(pedido.body, {
    account: "default",
    returnUrl: "https://barbearia.facin.app/plano?upgrade=voltou&tenant=default",
  });
});

test("thelinkpays: na volta (?atualizar=1) o plano é lido de novo, sem a resposta guardada", async (t) => {
  let pagou = false;
  const { call, chamadas } = await setup(t, () => (pagou ? PAGO : GRATIS(60)));
  assert.equal((await call("GET", "/api/plano")).body.plano.plano, "gratis");
  pagou = true;
  // Dentro do cache de 60 s a resposta antiga vale...
  assert.equal((await call("GET", "/api/plano")).body.plano.plano, "gratis");
  // ...e a volta do thelinkpays força a leitura nova.
  assert.equal((await call("GET", "/api/plano?atualizar=1")).body.plano.plano, "pago");
  assert.equal(chamadas.filter((c) => c.url.includes("/api/sdk/v1/plan")).length, 2);
});

test("thelinkpays: sem a chave no Worker nada muda e o upgrade fica desligado", async (t) => {
  const { call, chamadas } = await setup(t, () => GRATIS(5), {});
  const r = await call("GET", "/api/plano");
  assert.equal(r.body.plano.teto, 60);
  assert.equal(r.body.plano.upgrade_disponivel, false);
  assert.equal((await call("POST", "/api/plano/upgrade")).status, 503);
  assert.equal(chamadas.length, 0);
});
