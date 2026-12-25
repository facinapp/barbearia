import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { before, test } from "node:test";
import { comoDono } from "./test-helpers.ts";
import type { ThelinkpaysSdk } from "./core/cobranca.ts";
import { slugReservado } from "../shared/rotas.ts";

// Proteções antes da venda no thelinkpays: isolamento entre barbearias,
// Pix por barbearia, identificador sem colisão e cobrança sem chamada por visita.
const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve("vite"))("esbuild");
let bundle: string;
let cobrancaBundle: string;
let scenario = 0;
before(async () => {
  const empacotar = async (arquivo: string) => {
    const result = await build({
      entryPoints: [new URL(arquivo, import.meta.url).pathname],
      bundle: true, platform: "node", format: "esm", write: false,
    });
    return `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`;
  };
  bundle = await empacotar("./index.ts");
  // cobranca.ts importa ../db.js, que só resolve dentro do bundle.
  cobrancaBundle = await empacotar("./core/cobranca.ts");
});

async function setup(t: { after: (fn: () => void) => void }, extraEnv: Record<string, string> = {}) {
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

let emails = 0;
async function criarBarbearia(call: Awaited<ReturnType<typeof setup>>["call"], nome: string) {
  const r = await call("POST", "/api/auth/cadastro", {
    nome_barbearia: nome, nome_dono: "Dono", email: `dono${++emails}@teste.com`, senha: "segredo123",
  }, { "cf-connecting-ip": `198.51.100.${emails}` });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const tenant: string = r.body.tenant;
  return { tenant, auth: { Authorization: `Bearer ${r.body.token}`, "x-facin-tenant": tenant } };
}

function amanha(): string {
  // Próximo dia útil a partir de depois de amanhã (a barbearia fecha no domingo).
  const d = new Date(Date.now() + 2 * 24 * 3600 * 1000);
  while (d.getUTCDay() === 0) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

async function primeiroServicoEStaff(call: Awaited<ReturnType<typeof setup>>["call"], tenant: string) {
  const servicos = await call("GET", "/api/public/servicos", undefined, { "x-facin-tenant": tenant });
  const staff = await call("GET", "/api/public/profissionais", undefined, { "x-facin-tenant": tenant });
  return { servico: servicos.body.services[0].id as number, staff: staff.body.staff[0].id as number };
}

test("isolamento: um dono não grava client_id nem staff_id de outra barbearia", async (t) => {
  const { db, call } = await setup(t);
  const a = await criarBarbearia(call, "Barbearia A");
  const b = await criarBarbearia(call, "Barbearia B");
  const clienteB = db.prepare("INSERT INTO clients (tenant_id, name, phone) VALUES (?, 'Cliente Secreto', '(11) 91111-2222')").run(b.tenant);
  const staffB = db.prepare("SELECT id FROM staff WHERE tenant_id = ? LIMIT 1").get(b.tenant) as { id: number };
  const clienteA = db.prepare("INSERT INTO clients (tenant_id, name, phone) VALUES (?, 'Cliente A', '(11) 93333-4444')").run(a.tenant);

  const comClienteDeB = await call("POST", "/api/appointments", {
    client_id: Number(clienteB.lastInsertRowid), scheduled_date: amanha(), start_time: "10:00",
  }, a.auth);
  assert.equal(comClienteDeB.status, 400);
  const comStaffDeB = await call("POST", "/api/appointments", {
    client_id: Number(clienteA.lastInsertRowid), staff_id: staffB.id, scheduled_date: amanha(), start_time: "10:00",
  }, a.auth);
  assert.equal(comStaffDeB.status, 400);
  const bloqueioDeB = await call("POST", "/api/blocked-slots", {
    staff_id: staffB.id, blocked_date: amanha(), start_time: "12:00", end_time: "13:00",
  }, a.auth);
  assert.equal(bloqueioDeB.status, 400);

  // Mesmo que uma linha antiga aponte para o cliente de B, a listagem de A não mostra o nome dele.
  db.prepare(
    "INSERT INTO appointments (tenant_id, identifier, client_id, scheduled_date, start_time, end_time) VALUES (?, 'APT-LEGADO', ?, ?, '15:00', '15:30')",
  ).run(a.tenant, Number(clienteB.lastInsertRowid), amanha());
  const lista = await call("GET", "/api/appointments?limit=50", undefined, a.auth);
  assert.equal(lista.status, 200);
  assert.ok(!JSON.stringify(lista.body).includes("Cliente Secreto"), "nome do cliente de outra barbearia vazou");
});

test("identificador: duas barbearias agendam sem colidir no APT-N", async (t) => {
  const { call } = await setup(t);
  const a = await criarBarbearia(call, "Corte Um");
  const b = await criarBarbearia(call, "Corte Dois");
  const ids: string[] = [];
  for (const loja of [a, b, a, b]) {
    const { servico, staff } = await primeiroServicoEStaff(call, loja.tenant);
    const r = await call("POST", "/api/public/agendamentos", {
      servico_ids: [servico], profissional_id: staff, data: amanha(), horario: `1${ids.length}:00`,
      nome: "Cliente", telefone: "(11) 99999-0000",
    }, { "x-facin-tenant": loja.tenant });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    ids.push(r.body.appointment.identifier);
  }
  assert.equal(new Set(ids).size, 4, `identificadores repetidos: ${ids.join(", ")}`);
});

test("pix: barbearia cadastrada nunca usa o Pix do Worker; usa o dela", async (t) => {
  const { call } = await setup(t, { FACIN_PIX_CHAVE: "123e4567-e89b-12d3-a456-426614174000", FACIN_WHATSAPP: "11900000000" });
  const loja = await criarBarbearia(call, "Barbearia Pix");
  const { servico, staff } = await primeiroServicoEStaff(call, loja.tenant);
  const agendar = (horario: string) => call("POST", "/api/public/agendamentos", {
    servico_ids: [servico], profissional_id: staff, data: amanha(), horario,
    nome: "Cliente", telefone: "(11) 99999-0000",
  }, { "x-facin-tenant": loja.tenant });

  const semPix = await agendar("10:00");
  assert.equal(semPix.status, 201, JSON.stringify(semPix.body));
  assert.equal(semPix.body.pix_copia_cola, null, "não pode cair no Pix do Worker");
  const vitrine = await call("GET", "/api/public/loja", undefined, { "x-facin-tenant": loja.tenant });
  assert.notEqual(vitrine.body.loja.whatsapp, "11900000000", "não pode mostrar o WhatsApp do Worker");

  assert.equal((await call("PUT", "/api/settings", { pix_chave: "chave errada" }, loja.auth)).status, 400);
  const salvo = await call("PUT", "/api/settings", { pix_chave: "dono@barbeariapix.com", pix_nome: "Barbearia Pix", pix_cidade: "SAO PAULO" }, loja.auth);
  assert.equal(salvo.status, 200, JSON.stringify(salvo.body));
  const comPix = await agendar("11:00");
  assert.equal(comPix.status, 201);
  assert.ok(String(comPix.body.pix_copia_cola).includes("dono@barbeariapix.com"));
  assert.ok(!String(comPix.body.pix_copia_cola).includes("123e4567"));
});

test("pix: o tenant piloto continua com o Pix do Worker", async (t) => {
  const { call } = await setup(t, { FACIN_PIX_CHAVE: "123e4567-e89b-12d3-a456-426614174000" });
  const r = await call("POST", "/api/public/agendamentos", {
    servico_ids: [1], profissional_id: 1, data: amanha(), horario: "10:00",
    nome: "Cliente", telefone: "(11) 99999-0000",
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.ok(String(r.body.pix_copia_cola).includes("123e4567"));
});

test("cobrança: visitas seguidas com o mesmo uso não chamam o thelinkpays de novo por 60 s", async () => {
  const { criarCobrancaThelinkpays, VALIDADE_RESPOSTA_MS } = await import(cobrancaBundle);
  let chamadas = 0;
  let agora = 1_000_000;
  const sdk: ThelinkpaysSdk = {
    async canUse() { chamadas++; return { allowed: true, plan: { free: true, limits: { agendamentos_mes: 10 } } }; },
    upgradeUrl() { return "https://thelinkpays.com/u/x"; },
    async refresh() { return null; },
  };
  const cobranca = criarCobrancaThelinkpays(sdk, () => undefined, () => agora);
  for (let i = 0; i < 20; i++) await cobranca.podeUsar("conta", "agendamentos_mes", 3);
  assert.equal(chamadas, 1);
  await cobranca.podeUsar("conta", "agendamentos_mes", 4); // uso mudou: pergunta de novo
  assert.equal(chamadas, 2);
  agora += VALIDADE_RESPOSTA_MS + 1;
  await cobranca.podeUsar("conta", "agendamentos_mes", 4); // passou a validade
  assert.equal(chamadas, 3);
  await cobranca.atualizar("conta"); // voltou do upgrade: esquece a resposta
  await cobranca.podeUsar("conta", "agendamentos_mes", 4);
  assert.equal(chamadas, 4);
});

test("slugs: nomes do app e de pagamento ficam reservados", () => {
  for (const s of ["api", "admin", "ajuda", "pagamento", "suporte", "login", "entrar", "conta", "termos", "www", "thelinkpays"]) {
    assert.equal(slugReservado(s), true, s);
  }
});
