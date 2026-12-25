import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { before, test } from "node:test";
import { comoDono } from "./test-helpers.ts";

// Rodada 3 da revisão independente (revisao-independente-prs.md §1, §2, §4,
// §5, §6 e rodada2/barbearia.md): cada teste prova um achado e falha no
// código de antes da correção.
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

const SUPORTE = "segredo-do-suporte-r3";

async function setup(t: { after: (fn: () => void) => void }, extraEnv: Record<string, unknown> = { FACIN_SUPORTE_TOKEN: SUPORTE }) {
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
    return { status: response.status, body: await response.json().catch(() => null) };
  };
  return { db, call };
}

let emails = 0;
async function criarBarbearia(call: Awaited<ReturnType<typeof setup>>["call"], nome: string, email = `r3-${++emails}@teste.com`) {
  const r = await call("POST", "/api/auth/cadastro", {
    nome_barbearia: nome, nome_dono: "Dono", email, senha: "segredo123",
  }, { "cf-connecting-ip": `203.0.113.${++emails % 250}` });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const tenant: string = r.body.tenant;
  return { tenant, token: r.body.token as string, auth: { Authorization: `Bearer ${r.body.token}`, "x-facin-tenant": tenant } };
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

function googleFalso(t: { after: (fn: () => void) => void }, contas: Record<string, { email: string; sub: string }>) {
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL | Request) => {
    const token = new URL(String(url)).searchParams.get("id_token") ?? "";
    const conta = contas[token];
    if (!conta) return new Response("{}", { status: 400 });
    return new Response(JSON.stringify({
      aud: "cliente-teste", iss: "accounts.google.com", email_verified: "true",
      exp: String(Math.floor(Date.now() / 1000) + 600), email: conta.email, sub: conta.sub, name: "Pessoa",
    }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  t.after(() => { globalThis.fetch = original; });
}

// ── §1: id do Google plantado ─────────────────────────────────────

test("§1 Google: google_sub plantado na conta da vítima + token verdadeiro do invasor (outro e-mail) não entra", async (t) => {
  googleFalso(t, {
    invasor: { email: "invasor@exemplo.com", sub: "sub-do-invasor" },
    dono: { email: "Dono.Real@Exemplo.com", sub: "sub-do-dono" },
  });
  const { db, call } = await setup(t, { GOOGLE_CLIENT_ID: "cliente-teste" });
  const vitima = await criarBarbearia(call, "Barbearia Vitima", "vitima-google@exemplo.com");
  // O código antigo gravava o sub de um token sem assinatura em qualquer conta.
  db.prepare("UPDATE tenant_contas SET google_sub = 'sub-do-invasor' WHERE tenant_id = ?").run(vitima.tenant);
  const r = await call("POST", "/api/auth/google", { id_token: "invasor" }, { "cf-connecting-ip": "198.51.100.77" });
  assert.equal(r.status, 409, JSON.stringify(r.body));
  assert.equal(r.body.codigo, "email_diferente");
  assert.equal(r.body.token, undefined);
  // O dono de verdade (mesmo e-mail, maiúsculas à parte) entra pelo sub dele.
  const dono = await criarBarbearia(call, "Barbearia Dono", "dono.real@exemplo.com");
  db.prepare("UPDATE tenant_contas SET google_sub = 'sub-do-dono' WHERE tenant_id = ?").run(dono.tenant);
  const ok = await call("POST", "/api/auth/google", { id_token: "dono" }, { "cf-connecting-ip": "198.51.100.78" });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.tenant, dono.tenant);
});

test("§1 Google: o login com Google conta no limite por IP (cada pedido consulta o Google)", async (t) => {
  googleFalso(t, {});
  const { call } = await setup(t, { GOOGLE_CLIENT_ID: "cliente-teste" });
  const status: number[] = [];
  for (let i = 0; i < 22; i++) {
    status.push((await call("POST", "/api/auth/google", { id_token: `ruim-${i}` }, { "cf-connecting-ip": "198.51.100.90" })).status);
  }
  assert.deepEqual(status.slice(0, 20), Array(20).fill(401));
  assert.equal(status[20], 429);
});

// ── §2/§3: PIN novo de 6 a 8 dígitos, troca com o PIN atual ou a senha ──

test("PIN: trocar exige token E o PIN atual ou a senha; PIN novo tem 6 a 8 dígitos; tokens antigos caem", async (t) => {
  const { db, call } = await setup(t);
  const setupPin = await call("POST", "/api/owner/setup", { pin: "135790" }, { "x-facin-suporte": SUPORTE });
  assert.equal(setupPin.status, 201);
  const antigo = { Authorization: `Bearer ${setupPin.body.token}` };
  // Sem token: 401.
  assert.equal((await call("POST", "/api/owner/pin", { pin_novo: "246802", pin_atual: "135790" }, { authorization: "" })).status, 401);
  // Só o token (copiado de um aparelho) não basta.
  assert.equal((await call("POST", "/api/owner/pin", { pin_novo: "246802" }, antigo)).status, 401);
  assert.equal((await call("POST", "/api/owner/pin", { pin_novo: "246802", pin_atual: "000000" }, antigo)).status, 401);
  // PIN novo curto: 400.
  assert.equal((await call("POST", "/api/owner/pin", { pin_novo: "2468", pin_atual: "135790" }, antigo)).status, 400);
  const troca = await call("POST", "/api/owner/pin", { pin_novo: "246802", pin_atual: "135790" }, antigo);
  assert.equal(troca.status, 200, JSON.stringify(troca.body));
  // O token de antes para de valer; o novo abre.
  assert.equal((await call("GET", "/api/owner/me", undefined, antigo)).status, 401);
  assert.equal((await call("GET", "/api/owner/me", undefined, { Authorization: `Bearer ${troca.body.token}` })).status, 200);
  assert.equal((await call("POST", "/api/owner/login", { pin: "135790" })).status, 401);
  assert.equal((await call("POST", "/api/owner/login", { pin: "246802" })).status, 200);
  // PIN antigo de 4 dígitos (já gravado) continua entrando.
  const { hashPin } = await import("./core/cripto.ts");
  db.prepare("UPDATE owner_auth SET pin_hash = ? WHERE tenant_id = 'default'").run(await hashPin("4321"));
  assert.equal((await call("POST", "/api/owner/login", { pin: "4321" }, { "cf-connecting-ip": "198.51.100.5" })).status, 200);
});

test("PIN: barbearia de conta cria o PIN só com a senha da conta, nunca só com o token", async (t) => {
  const { call } = await setup(t);
  const a = await criarBarbearia(call, "Barbearia Conta Pin");
  assert.equal((await call("POST", "/api/owner/pin", { pin_novo: "112233" }, a.auth)).status, 401);
  assert.equal((await call("POST", "/api/owner/pin", { pin_novo: "112233", senha: "errada123" }, a.auth)).status, 401);
  // Senha de OUTRA barbearia não serve.
  await criarBarbearia(call, "Barbearia Outra Senha");
  const ok = await call("POST", "/api/owner/pin", { pin_novo: "112233", senha: "segredo123" }, a.auth);
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal((await call("POST", "/api/owner/login", { pin: "112233" }, { "x-facin-tenant": a.tenant })).status, 200);
});

// ── §4: limites públicos ──────────────────────────────────────────

test("§4 limite público: erro de formulário não conta; consulta é por barbearia e IP", async (t) => {
  const { call } = await setup(t);
  const a = await criarBarbearia(call, "Barbearia Form");
  const b = await criarBarbearia(call, "Barbearia Vizinha");
  const { servico, staff } = await servicoEStaff(call, a.tenant);
  const data = diaUtil(4);
  const h = { "x-facin-tenant": a.tenant, "cf-connecting-ip": "192.0.2.50" };
  // 35 pedidos com dia que já passou (antes, cada um gastava o limite).
  for (let i = 0; i < 35; i++) {
    const r = await call("POST", "/api/public/agendamentos", {
      servico_ids: [servico], profissional_id: staff, data: "2020-01-06", horario: "10:00", nome: "Cliente", telefone: "(11) 98888-7777",
    }, h);
    assert.equal(r.status, 400);
  }
  const valido = await call("POST", "/api/public/agendamentos", {
    servico_ids: [servico], profissional_id: staff, data, horario: "10:00", nome: "Cliente", telefone: "(11) 98888-7777",
  }, h);
  assert.equal(valido.status, 201, JSON.stringify(valido.body));
  // Consultas: 20 na barbearia A bloqueiam A para este IP, não B.
  for (let i = 0; i < 20; i++) {
    await call("POST", "/api/public/meus-agendamentos", { telefone: "(11) 98888-7777", codigo: `APT-${i}-ABCDEF` }, h);
  }
  assert.equal((await call("POST", "/api/public/meus-agendamentos", { telefone: "(11) 98888-7777", codigo: "APT-1-ABCDEF" }, h)).status, 429);
  const emB = await call("POST", "/api/public/meus-agendamentos", { telefone: "(11) 98888-7777", codigo: "APT-1-ABCDEF" },
    { "x-facin-tenant": b.tenant, "cf-connecting-ip": "192.0.2.50" });
  assert.equal(emB.status, 404);
});

// ── §5: código com sufixo aleatório ───────────────────────────────

test("§5 código: com o telefone e o próprio código, adivinhar o do vizinho falha; código antigo não vale na rota aberta", async (t) => {
  const { db, call } = await setup(t);
  const a = await criarBarbearia(call, "Barbearia Codigo Novo");
  const { servico, staff } = await servicoEStaff(call, a.tenant);
  const data = diaUtil(5);
  const ip = (n: number) => ({ "x-facin-tenant": a.tenant, "cf-connecting-ip": `192.0.2.${60 + n}` });
  // Vítima agenda; o invasor sabe o telefone dela e agenda logo depois.
  const vitima = await call("POST", "/api/public/agendamentos", {
    servico_ids: [servico], profissional_id: staff, data, horario: "09:00", nome: "Vítima", telefone: "(11) 95555-1212",
  }, ip(1));
  const invasor = await call("POST", "/api/public/agendamentos", {
    servico_ids: [servico], profissional_id: staff, data, horario: "14:00", nome: "Invasor", telefone: "(11) 94444-1212",
  }, ip(2));
  assert.equal(vitima.status, 201);
  assert.equal(invasor.status, 201);
  const codVitima: string = vitima.body.appointment.identifier;
  const codInvasor: string = invasor.body.appointment.identifier;
  assert.match(codInvasor, /^APT-\d+-[2-9A-HJ-NP-Z]{6}$/);
  const [, prefixo, numero, sufixo] = codInvasor.match(/^(APT)-(\d+)-(.+)$/)!;
  // Número anterior com o sufixo do invasor, e o número sem sufixo: nada.
  const chutes = [`${prefixo}-${Number(numero) - 1}-${sufixo}`, `${prefixo}-${Number(numero) - 1}`, `${prefixo}-${Number(numero) - 1}-AAAAAA`];
  for (const chute of chutes) {
    const r = await call("POST", `/api/public/agendamentos/${chute}/cancelar`, { telefone: "(11) 95555-1212" }, ip(3));
    assert.notEqual(r.status, 200, chute);
  }
  assert.equal((db.prepare("SELECT status FROM appointments WHERE identifier = ?").get(codVitima) as { status: string }).status, "booked");
  // Código antigo, mesmo existente e com o telefone certo: recusado com aviso.
  const cliente = db.prepare("SELECT client_id FROM appointments WHERE identifier = ?").get(codVitima) as { client_id: number };
  db.prepare(
    "INSERT INTO appointments (tenant_id, identifier, client_id, staff_id, scheduled_date, start_time, end_time) VALUES (?, 'APT-77', ?, ?, ?, '16:00', '16:30')",
  ).run(a.tenant, cliente.client_id, staff, data);
  for (const [metodo, caminho, corpo] of [
    ["POST", "/api/public/meus-agendamentos", { telefone: "(11) 95555-1212", codigo: "APT-77" }],
    ["POST", "/api/public/agendamentos/APT-77/cancelar", { telefone: "(11) 95555-1212" }],
    ["POST", "/api/public/agendamentos/APT-77/remarcar", { telefone: "(11) 95555-1212", data, horario: "17:00" }],
  ] as const) {
    const r = await call(metodo, caminho, corpo, ip(4));
    assert.equal(r.status, 400, caminho);
    assert.equal(r.body.codigo, "codigo_antigo");
    assert.match(r.body.error, /barbearia/);
  }
  const antigo = db.prepare("SELECT status, start_time FROM appointments WHERE identifier = 'APT-77'").get() as { status: string; start_time: string };
  assert.deepEqual({ ...antigo }, { status: "booked", start_time: "16:00" });
  // O dono continua vendo o código antigo no painel.
  const lista = await call("GET", `/api/appointments?date=${data}`, undefined, a.auth);
  assert.ok(lista.body.appointments.some((x: { identifier: string }) => x.identifier === "APT-77"));
  // O código certo continua funcionando para a própria vítima.
  assert.equal((await call("POST", "/api/public/meus-agendamentos", { telefone: "(11) 95555-1212", codigo: codVitima }, ip(5))).status, 200);
});

// ── §6: endereço antigo reservado ─────────────────────────────────

test("§6 endereço antigo: depois da troca ninguém pega o slug antigo; rotas abertas nele dão 404 sem criar linhas", async (t) => {
  const { db, call } = await setup(t);
  const a = await criarBarbearia(call, "Velha Guarda");
  assert.equal(a.tenant, "velha-guarda");
  const troca = await call("POST", "/api/tenants/slug", { novo_slug: "nova-guarda" }, a.auth);
  assert.equal(troca.status, 200, JSON.stringify(troca.body));
  // Cadastro com o mesmo nome recebe outro endereço.
  const b = await criarBarbearia(call, "Velha Guarda");
  assert.notEqual(b.tenant, "velha-guarda");
  // Troca de outra barbearia para o endereço antigo: 409.
  assert.equal((await call("POST", "/api/tenants/slug", { novo_slug: "velha-guarda" }, b.auth)).status, 409);
  // Rotas abertas no endereço antigo: 404, e nada é criado para ele.
  const h = { "x-facin-tenant": "velha-guarda" };
  assert.equal((await call("GET", "/api/public/loja", undefined, h)).status, 404);
  assert.equal((await call("POST", "/api/public/agendamentos", {
    servico_ids: [1], profissional_id: 0, data: diaUtil(), horario: "10:00", nome: "Cliente do cartão", telefone: "(11) 93333-2222",
  }, h)).status, 404);
  for (const tabela of ["tenants", "owner_auth", "configuracoes", "clients", "appointments", "tenant_plano"]) {
    const n = db.prepare(`SELECT COUNT(*) AS n FROM ${tabela} WHERE tenant_id = 'velha-guarda'`).get() as { n: number };
    assert.equal(n.n, 0, tabela);
  }
});

test("troca de endereço: o piloto não troca; conta_id vazio fica com o slug de antes", async (t) => {
  const { db, call } = await setup(t);
  db.prepare("INSERT INTO tenants (tenant_id, nome, conta_id) VALUES ('default', 'Piloto', 'default')").run();
  assert.equal((await call("POST", "/api/tenants/slug", { novo_slug: "piloto-novo" })).status, 403);
  const a = await criarBarbearia(call, "Barbearia Legada");
  db.prepare("UPDATE tenants SET conta_id = '' WHERE tenant_id = ?").run(a.tenant);
  assert.equal((await call("POST", "/api/tenants/slug", { novo_slug: "legada-nova" }, a.auth)).status, 200);
  const row = db.prepare("SELECT conta_id FROM tenants WHERE tenant_id = 'legada-nova'").get() as { conta_id: string };
  assert.equal(row.conta_id, a.tenant);
});

// ── §7 (corridas provadas na barbearia) ───────────────────────────

test("corrida: 3 agendamentos simultâneos no mesmo profissional e horário, só 1 passa", async (t) => {
  const { db, call } = await setup(t);
  const a = await criarBarbearia(call, "Barbearia Corrida");
  const { servico, staff } = await servicoEStaff(call, a.tenant);
  const data = diaUtil(6);
  const respostas = await Promise.all([0, 1, 2].map((i) => call("POST", "/api/public/agendamentos", {
    servico_ids: [servico], profissional_id: staff, data, horario: "10:00", nome: `Cliente ${i}`, telefone: `(11) 9777${i}-000${i}`,
  }, { "x-facin-tenant": a.tenant, "cf-connecting-ip": `192.0.2.${80 + i}` })));
  const status = respostas.map((r) => r.status).sort();
  assert.deepEqual(status, [201, 409, 409], JSON.stringify(respostas.map((r) => r.body)));
  const n = db.prepare("SELECT COUNT(*) AS n FROM appointments WHERE tenant_id = ? AND staff_id = ? AND scheduled_date = ? AND start_time = '10:00' AND status != 'cancelled'")
    .get(a.tenant, staff, data) as { n: number };
  assert.equal(n.n, 1);
});

test("corrida: duas remarcações simultâneas para o mesmo horário, só 1 passa", async (t) => {
  const { db, call } = await setup(t);
  const a = await criarBarbearia(call, "Barbearia Remarca");
  const { servico, staff } = await servicoEStaff(call, a.tenant);
  const data = diaUtil(6);
  const codigos: string[] = [];
  for (const [i, hora] of ["09:00", "11:00"].entries()) {
    const r = await call("POST", "/api/public/agendamentos", {
      servico_ids: [servico], profissional_id: staff, data, horario: hora, nome: `Cliente ${i}`, telefone: `(11) 9666${i}-111${i}`,
    }, { "x-facin-tenant": a.tenant, "cf-connecting-ip": "192.0.2.90" });
    assert.equal(r.status, 201);
    codigos.push(r.body.appointment.identifier);
  }
  const respostas = await Promise.all(codigos.map((codigo, i) => call("POST", `/api/public/agendamentos/${codigo}/remarcar`, {
    telefone: `(11) 9666${i}-111${i}`, data, horario: "15:00",
  }, { "x-facin-tenant": a.tenant, "cf-connecting-ip": `192.0.2.${91 + i}` })));
  assert.deepEqual(respostas.map((r) => r.status).sort(), [200, 409]);
  const n = db.prepare("SELECT COUNT(*) AS n FROM appointments WHERE tenant_id = ? AND start_time = '15:00'").get(a.tenant) as { n: number };
  assert.equal(n.n, 1);
});

test("corrida: duas barbearias trocam para o mesmo endereço livre ao mesmo tempo, só 1 leva e os dados não se misturam", async (t) => {
  const { db, call } = await setup(t);
  const a = await criarBarbearia(call, "Barbearia Troca A");
  const b = await criarBarbearia(call, "Barbearia Troca B");
  const respostas = await Promise.all([a, b].map((x) => call("POST", "/api/tenants/slug", { novo_slug: "endereco-disputado" }, x.auth)));
  assert.deepEqual(respostas.map((r) => r.status).sort(), [200, 409], JSON.stringify(respostas.map((r) => r.body)));
  const ganhou = respostas[0].status === 200 ? a : b;
  const perdeu = ganhou === a ? b : a;
  // Quem perdeu continua inteiro no endereço dele.
  for (const tabela of ["tenants", "owner_auth", "configuracoes", "staff", "services", "tenant_contas"]) {
    const n = db.prepare(`SELECT COUNT(*) AS n FROM ${tabela} WHERE tenant_id = ?`).get(perdeu.tenant) as { n: number };
    assert.ok(n.n > 0, `${tabela} de quem perdeu`);
  }
  const contas = db.prepare("SELECT email FROM tenant_contas WHERE tenant_id = 'endereco-disputado'").all();
  assert.equal(contas.length, 1);
  assert.equal((await call("GET", "/api/owner/me", undefined, perdeu.auth)).status, 200);
  assert.equal(ganhou.tenant.startsWith("barbearia-troca-"), true);
});

test("corrida: a mesma barbearia troca para dois endereços ao mesmo tempo, só 1 vale", async (t) => {
  const { db, call } = await setup(t);
  const a = await criarBarbearia(call, "Barbearia Dupla");
  const respostas = await Promise.all(["dupla-um", "dupla-dois"].map((novo) => call("POST", "/api/tenants/slug", { novo_slug: novo }, a.auth)));
  assert.equal(respostas.filter((r) => r.status === 200).length, 1, JSON.stringify(respostas.map((r) => r.body)));
  const tenants = db.prepare("SELECT tenant_id FROM tenants WHERE tenant_id IN ('dupla-um', 'dupla-dois', ?)").all(a.tenant);
  assert.equal(tenants.length, 1);
});
