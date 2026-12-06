import assert from "node:assert/strict";
import { test } from "node:test";
import { primeiroNome, renderMensagem, normalizePhoneWaMe, waMeLink } from "./mensagens.ts";

test("mensagens: {nome} vira o primeiro nome do cliente", () => {
  assert.equal(renderMensagem("Oi {nome}, tudo bem?", "João Silva"), "Oi João, tudo bem?");
  assert.equal(renderMensagem("Oi {nome}!", "Maria"), "Oi Maria!");
  assert.equal(renderMensagem("Sem placeholder aqui", "João Silva"), "Sem placeholder aqui");
  assert.equal(renderMensagem("Oi {nome} e {nome}!", "Pedro Santos"), "Oi Pedro e Pedro!");
  assert.equal(primeiroNome("  Ana Clara Souza "), "Ana");
  assert.equal(primeiroNome(""), "");
});

test("mensagens: normaliza o telefone para o wa.me", () => {
  assert.equal(normalizePhoneWaMe("(11) 99999-0001"), "5511999990001");
  assert.equal(normalizePhoneWaMe("11 3333-4444"), "551133334444");
  assert.equal(normalizePhoneWaMe("5511999990001"), "5511999990001");
  assert.equal(normalizePhoneWaMe("+55 (11) 99999-0001"), "5511999990001");
  assert.equal(normalizePhoneWaMe("99999-0001"), "");
  assert.equal(normalizePhoneWaMe(""), "");
  assert.equal(normalizePhoneWaMe("555-0101"), "");
});

test("mensagens: link wa.me com a mensagem codificada", () => {
  const link = waMeLink("(11) 99999-0001", "Oi João, sua barbearia te espera!");
  assert.equal(link, "https://wa.me/5511999990001?text=Oi%20Jo%C3%A3o%2C%20sua%20barbearia%20te%20espera!");
  assert.equal(waMeLink("99999-0001", "Oi"), "", "sem DDD não gera link quebrado");
  assert.equal(waMeLink("(11) 99999-0001", ""), "https://wa.me/5511999990001?text=");
});
