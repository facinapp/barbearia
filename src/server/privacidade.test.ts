import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { before, test } from "node:test";

// /privacidade — mesmo padrão de harness da fase 3 (bundle das rotas reais).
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
  const callText = async (path: string, headers?: Record<string, string>) => {
    const response = await app.request(path, { method: "GET", headers: { ...(headers ?? {}) } }, env);
    return { status: response.status, contentType: response.headers.get("content-type") ?? "", text: await response.text() };
  };
  return { callText };
}

test("privacidade: GET /privacidade devolve 200 com HTML da política", async (t) => {
  const { callText } = await setup(t);
  const res = await callText("/privacidade");
  assert.equal(res.status, 200, res.text.slice(0, 200));
  assert.match(res.contentType, /text\/html/);
  assert.match(res.text, /Política de Privacidade/);
  assert.match(res.text, /facin\.app/);
  assert.match(res.text, /usefacin@gmail\.com/);
  assert.match(res.text, /Não vendemos/);
  assert.match(res.text, /Cloudflare/);
  assert.match(res.text, /20\/12\/2026/);
  assert.match(res.text, /thelinkpays/);
});

test("privacidade: pública sem token e sem login — sem PIN, sem Access", async (t) => {
  const { callText } = await setup(t);
  // Sem header nenhum de autenticação: 200 direto, sem redirect para login.
  const aberto = await callText("/privacidade");
  assert.equal(aberto.status, 200);
  // Nem um token de dono inválido muda nada: a rota vive fora de /api/*,
  // onde o guarda do dono atua, e fora de /painel* e /api/owner/*, que
  // são o que o Access protege.
  const comTokenRuim = await callText("/privacidade", { authorization: "Bearer invalido" });
  assert.equal(comTokenRuim.status, 200);
  assert.match(comTokenRuim.text, /Política de Privacidade/);
});
