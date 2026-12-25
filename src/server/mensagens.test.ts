import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { before, test } from "node:test";
import { comoDono } from "./test-helpers.ts";

// Mesmo padrão de facin.test.ts: bundle das rotas reais + SQLite em memória.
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

test("mensagens: criar para todos gera um envio por cliente com WhatsApp", async (t) => {
  const { call } = await setup(t);
  const created = await call("POST", "/api/mensagens", {
    mensagem: "Oi {nome}, tudo bem? Aqui é da barbearia — faz tempo que você não aparece.",
  });
  assert.equal(created.status, 201);
  // Seed: 4 clientes, todos com telefone (11) 99999-000x.
  assert.equal(created.body.mensagem.envios.length, 4);
  assert.deepEqual(
    created.body.mensagem.envios.map((e: { client_name: string }) => e.client_name),
    ["João Silva", "Lucas Oliveira", "Pedro Santos", "Rafael Costa"],
  );
  assert.ok(created.body.mensagem.envios.every((e: { status: string }) => e.status === "para_enviar"));
  const list = await call("GET", "/api/mensagens");
  assert.equal(list.body.mensagens.length, 1);
  assert.equal(list.body.mensagens[0].mensagem, "Oi {nome}, tudo bem? Aqui é da barbearia — faz tempo que você não aparece.");
});

test("mensagens: criar só para os marcados e com data de agendamento", async (t) => {
  const { call } = await setup(t);
  const created = await call("POST", "/api/mensagens", {
    mensagem: "Oi {nome}, promoção da semana!",
    agendar_para: "2026-12-08T19:00",
    client_ids: [2, 4],
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.mensagem.agendar_para, "2026-12-08T19:00");
  assert.deepEqual(
    created.body.mensagem.envios.map((e: { client_id: number }) => e.client_id),
    [2, 4],
  );
});

test("mensagens: sem texto dá 400 e sem cliente com WhatsApp dá 400", async (t) => {
  const { db, call } = await setup(t);
  assert.equal((await call("POST", "/api/mensagens", { mensagem: "   " })).status, 400);
  assert.equal((await call("POST", "/api/mensagens", { mensagem: "Oi!", client_ids: [9999] })).status, 400);
  db.prepare("UPDATE clients SET phone = ''").run();
  assert.equal((await call("POST", "/api/mensagens", { mensagem: "Oi!" })).status, 400);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM mensagens_agendadas").get()?.count, 0);
});

test("mensagens: marcar enviado por cliente e fechar a mensagem quando todos enviaram", async (t) => {
  const { call } = await setup(t);
  const created = await call("POST", "/api/mensagens", { mensagem: "Oi {nome}!", client_ids: [1, 2] });
  const msgId = created.body.mensagem.id;
  const [e1, e2] = created.body.mensagem.envios;
  assert.equal((await call("POST", `/api/mensagens/${msgId}/envios/${e1.id}/enviado`)).status, 200);
  let list = await call("GET", "/api/mensagens");
  assert.equal(list.body.mensagens[0].status, "para_enviar", "ainda falta um envio");
  assert.equal((await call("POST", `/api/mensagens/${msgId}/envios/${e2.id}/enviado`)).status, 200);
  list = await call("GET", "/api/mensagens");
  assert.equal(list.body.mensagens[0].status, "enviado");
  assert.equal((await call("POST", `/api/mensagens/${msgId}/envios/9999/enviado`)).status, 404);
});

test("mensagens: apagar remove a mensagem e os envios; nada vaza entre tenants", async (t) => {
  const { db, call } = await setup(t);
  const created = await call("POST", "/api/mensagens", { mensagem: "Oi {nome}!" });
  const msgId = created.body.mensagem.id;
  assert.equal((await call("DELETE", "/api/mensagens/9999")).status, 404);
  // Mensagem de outro tenant não aparece nem apaga no default.
  db.prepare(
    "INSERT INTO mensagens_agendadas (tenant_id, mensagem) VALUES ('outra', 'Oi!')",
  ).run();
  const otherId = db.prepare("SELECT id FROM mensagens_agendadas WHERE tenant_id = 'outra'").get()?.id;
  db.prepare(
    "INSERT INTO mensagem_envios (tenant_id, mensagem_id, client_id) VALUES ('outra', ?, 1)",
  ).run(otherId);
  const list = await call("GET", "/api/mensagens");
  assert.equal(list.body.mensagens.some((m: { id: number }) => m.id === otherId), false);
  assert.equal((await call("DELETE", `/api/mensagens/${otherId}`)).status, 404);
  assert.equal((await call("DELETE", `/api/mensagens/${msgId}`)).status, 200);
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM mensagem_envios WHERE mensagem_id = ?").get(msgId)?.count, 0);
  assert.equal((await call("GET", "/api/mensagens")).body.mensagens.length, 0);
});
