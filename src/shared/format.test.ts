import assert from "node:assert/strict";
import { test } from "node:test";
import {
  formatDateBR, parseDateBR, formatISODateBR, formatTimeBR, isValidTimeBR,
  foldAccents, clientMatchesSearch, formatPhoneBR,
} from "./format.ts";

test("datas: máscara DD/MM/AAAA, parcial enquanto digita", () => {
  assert.equal(formatDateBR(""), "");
  assert.equal(formatDateBR("0"), "0");
  assert.equal(formatDateBR("06"), "06");
  assert.equal(formatDateBR("061"), "06/1");
  assert.equal(formatDateBR("0612"), "06/12");
  assert.equal(formatDateBR("06122026"), "06/12/2026");
  assert.equal(formatDateBR("06122026999"), "06/12/2026");
});

test("datas: 06/12/2026 é 6 de dezembro, nunca 12 de junho", () => {
  assert.equal(parseDateBR("06/12/2026"), "2026-12-06");
  assert.equal(parseDateBR("12/06/2026"), "2026-06-12");
  assert.equal(formatISODateBR("2026-12-06"), "06/12/2026");
  assert.equal(formatISODateBR("2026-06-12"), "12/06/2026");
  // Ida e volta sem ambiguidade.
  assert.equal(formatISODateBR(parseDateBR("06/12/2026")!), "06/12/2026");
  assert.equal(parseDateBR(formatISODateBR("2026-12-06")), "2026-12-06");
});

test("datas: datas que não existem são rejeitadas", () => {
  assert.equal(parseDateBR("31/02/2026"), null);
  assert.equal(parseDateBR("32/01/2026"), null);
  assert.equal(parseDateBR("06/13/2026"), null);
  assert.equal(parseDateBR("06/12/26"), null);
  assert.equal(parseDateBR("2026-12-06"), null);
  assert.equal(parseDateBR(""), null);
  assert.equal(parseDateBR("29/02/2024"), "2024-02-29", "2024 é bissexto");
  assert.equal(parseDateBR("29/02/2025"), null, "2025 não é bissexto");
  assert.equal(formatISODateBR(""), "");
  assert.equal(formatISODateBR("06/12/2026"), "");
});

test("horas: máscara HH:MM em 24h, sem AM/PM", () => {
  assert.equal(formatTimeBR(""), "");
  assert.equal(formatTimeBR("1"), "1");
  assert.equal(formatTimeBR("10"), "10");
  assert.equal(formatTimeBR("103"), "10:3");
  assert.equal(formatTimeBR("1030"), "10:30");
  assert.equal(formatTimeBR("103099"), "10:30");
  assert.equal(isValidTimeBR("10:30"), true);
  assert.equal(isValidTimeBR("00:00"), true);
  assert.equal(isValidTimeBR("23:59"), true);
  assert.equal(isValidTimeBR("24:00"), false);
  assert.equal(isValidTimeBR("10:60"), false);
  assert.equal(isValidTimeBR("10:30 AM"), false);
  assert.equal(isValidTimeBR("10"), false);
  assert.equal(isValidTimeBR(""), false);
});

test("busca: sem acento, trecho do nome e trecho do telefone", () => {
  assert.equal(foldAccents("José Antônio"), "jose antonio");
  const cliente = { name: "José Antônio", email: "jose@ex.com", phone: "(11) 98765-4321" };
  assert.equal(clientMatchesSearch(cliente, "jose"), true);
  assert.equal(clientMatchesSearch(cliente, "Antônio"), true);
  assert.equal(clientMatchesSearch(cliente, "antonio"), true);
  assert.equal(clientMatchesSearch(cliente, "8765"), true);
  assert.equal(clientMatchesSearch(cliente, "98765"), true);
  assert.equal(clientMatchesSearch(cliente, "maria"), false);
  assert.equal(formatPhoneBR("11987654321"), "(11) 98765-4321");
});
