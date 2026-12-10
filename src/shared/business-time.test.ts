import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BUSINESS_TIMEZONE,
  formatLongDateBusiness,
  nowTimeBusiness,
  partsInBusinessTz,
  shiftBusinessDate,
  todayBusiness,
} from "./business-time.ts";

test("fuso do negócio é America/Sao_Paulo", () => {
  assert.equal(BUSINESS_TIMEZONE, "America/Sao_Paulo");
});

test("hoje no fuso do negócio não usa UTC", () => {
  // 01:30 UTC de 11/12 = 22:30 de 10/12 em São Paulo (UTC-3).
  const instant = new Date("2026-12-11T01:30:00Z");
  assert.equal(todayBusiness(instant), "2026-12-10");
  assert.equal(nowTimeBusiness(instant), "22:30");
});

test("hoje no fuso do negócio depois da meia-noite de SP", () => {
  // 03:30 UTC de 11/12 = 00:30 de 11/12 em São Paulo.
  const instant = new Date("2026-12-11T03:30:00Z");
  assert.equal(todayBusiness(instant), "2026-12-11");
  assert.equal(nowTimeBusiness(instant), "00:30");
});

test("shiftBusinessDate move dias civis", () => {
  assert.equal(shiftBusinessDate("2026-12-10", 1), "2026-12-11");
  assert.equal(shiftBusinessDate("2026-12-01", -1), "2026-11-30");
  assert.equal(shiftBusinessDate("2028-02-28", 1), "2028-02-29");
});

test("partsInBusinessTz devolve números coerentes", () => {
  const p = partsInBusinessTz(new Date("2026-12-10T15:00:00Z"));
  assert.equal(p.year, 2026);
  assert.equal(p.month, 12);
  assert.equal(p.day, 10);
  assert.equal(p.hour, 12);
  assert.equal(p.minute, 0);
});

test("formatLongDateBusiness mostra dia da semana e data por extenso", () => {
  // 15:00 UTC = 12:00 em São Paulo no dia 10/12/2026 (quinta-feira).
  assert.equal(
    formatLongDateBusiness(new Date("2026-12-10T15:00:00Z")),
    "quinta-feira, 10 de dezembro de 2026",
  );
});
