import assert from "node:assert/strict";
import { test } from "node:test";
import { formatDate, parseDate, shiftDate, today } from "./dates.ts";

test("shiftDate moves a day across month, year and leap-day", () => {
  assert.equal(shiftDate("2026-08-29", 1), "2026-08-30");
  assert.equal(shiftDate("2026-08-29", -1), "2026-08-28");
  assert.equal(shiftDate("2026-08-31", 1), "2026-09-01");
  assert.equal(shiftDate("2026-01-01", -1), "2025-12-31");
  assert.equal(shiftDate("2028-02-28", 1), "2028-02-29");
});

test("today() is America/Sao_Paulo, not UTC", () => {
  // 01:30 UTC = 22:30 do dia anterior em São Paulo.
  assert.equal(today(new Date("2026-09-04T01:30:00Z")), "2026-09-03");
  // 03:30 UTC = 00:30 do mesmo dia em São Paulo.
  assert.equal(today(new Date("2026-09-04T03:30:00Z")), "2026-09-04");
});

test("formatDate segue o fuso do negócio", () => {
  assert.equal(formatDate(new Date("2026-12-11T01:30:00Z")), "2026-12-10");
});

test("parseDate round-trips through local noon", () => {
  const d = parseDate("2026-08-29");
  assert.equal(d.getFullYear(), 2026);
  assert.equal(d.getMonth(), 7);
  assert.equal(d.getDate(), 29);
});
