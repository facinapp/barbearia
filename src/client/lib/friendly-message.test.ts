import assert from "node:assert/strict";
import { test } from "node:test";
import { friendlyMessage } from "./friendly-message.ts";

test("traduz Failed to fetch e NetworkError", () => {
  assert.match(friendlyMessage(new Error("Failed to fetch")), /servidor/);
  assert.match(friendlyMessage(new Error("NetworkError when attempting to fetch")), /servidor/);
  assert.match(friendlyMessage(new Error("Falha na requisição")), /servidor/);
});

test("mantém mensagem já em português", () => {
  assert.equal(
    friendlyMessage(new Error("Escolha como o cliente pagou: Pix, dinheiro ou cartão.")),
    "Escolha como o cliente pagou: Pix, dinheiro ou cartão.",
  );
});

test("não deixa erro cru em inglês na tela", () => {
  assert.equal(friendlyMessage(new Error("Unauthorized")), "Algo deu errado. Tente de novo.");
  assert.equal(friendlyMessage(new Error("Not Found")), "Algo deu errado. Tente de novo.");
});
