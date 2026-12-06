import assert from "node:assert/strict";
import { test } from "node:test";
import type { Appointment, BlockedSlot } from "../types.ts";
import { buildDaySheetCsv } from "./day-sheet.ts";

function appointment(patch: Partial<Appointment> = {}): Appointment {
  return {
    id: 1,
    identifier: "APT-1",
    client_id: 1,
    staff_id: 1,
    status: "confirmed",
    scheduled_date: "2026-09-26",
    start_time: "10:00",
    end_time: "11:00",
    total_price: 65,
    notes: "Prefere um horário tranquilo",
    is_recurring: 0,
    recurrence_interval: "",
    client_name: "João Silva",
    client_phone: "(11) 99999-0001",
    staff_name: "Carlos",
    appointment_services: [{
      id: 1,
      appointment_id: 1,
      service_id: 1,
      service_name: "Corte + Barba",
      price: 65,
      duration: 60,
    }],
    created_at: "2026-09-01 09:00:00",
    updated_at: "2026-09-01 09:00:00",
    ...patch,
  };
}

function blocked(patch: Partial<BlockedSlot> = {}): BlockedSlot {
  return {
    id: 1,
    staff_id: 1,
    staff_name: "Carlos",
    blocked_date: "2026-09-26",
    start_time: "09:00",
    end_time: "09:30",
    reason: "Reunião da equipe",
    created_at: "2026-09-01 09:00:00",
    ...patch,
  };
}

test("a day sheet includes blocked time and full appointment details in time order", () => {
  const csv = buildDaySheetCsv("2026-09-26", [appointment()], [blocked()]);
  const lines = csv.trimEnd().split("\r\n");

  assert.equal(lines.length, 3);
  assert.match(lines[1], /"09:00","09:30","Horário bloqueado"/);
  assert.match(lines[1], /"Reunião da equipe"$/);
  assert.match(lines[2], /"APT-1","Carlos","João Silva","\(11\) 99999-0001"/);
  assert.match(lines[2], /"Corte \+ Barba","Confirmado","Prefere um horário tranquilo"$/);
});

test("an empty day still exports a useful header row", () => {
  const csv = buildDaySheetCsv("2026-09-26", [], []);
  assert.equal(csv.split("\r\n").filter(Boolean).length, 1);
  assert.match(csv, /^"Data","Início","Fim","Tipo"/);
});

test("spreadsheet formulas and CSV punctuation remain data", () => {
  const csv = buildDaySheetCsv("2026-09-26", [appointment({
    client_name: "=HYPERLINK(\"https://example.com\")",
    notes: "Line one, \"quoted\"\nLine two",
  })], []);

  assert.match(csv, /"'=HYPERLINK\(""https:\/\/example.com""\)"/);
  assert.match(csv, /"Line one, ""quoted""\nLine two"/);
});
