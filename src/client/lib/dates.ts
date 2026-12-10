/**
 * Datas do calendário da barbearia — sempre America/Sao_Paulo.
 *
 * Datas neste app são `YYYY-MM-DD` sem hora. Antes misturavam UTC
 * (Date#toISOString) e o fuso do navegador; agora tudo passa pelo
 * relógio único do negócio em `shared/business-time`.
 */
import {
  shiftBusinessDate,
  todayBusiness,
} from "../../shared/business-time.ts";

const pad = (n: number) => String(n).padStart(2, "0");

/** `YYYY-MM-DD` a partir de um Date, no fuso do negócio. */
export function formatDate(d: Date): string {
  return todayBusiness(d);
}

/** O dia de hoje na barbearia (`America/Sao_Paulo`). */
export function today(now: Date = new Date()): string {
  return todayBusiness(now);
}

/**
 * Parse `YYYY-MM-DD` em Date local ancorado ao meio-dia.
 * Só para aritmética de UI (rótulos); a fonte de "hoje" é `today()`.
 */
export function parseDate(date: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d, 12);
}

/** Move um `YYYY-MM-DD` por dias civis. */
export function shiftDate(date: string, days: number): string {
  return shiftBusinessDate(date, days);
}

/** Formata um Date local como `YYYY-MM-DD` pelos campos locais (legado de testes). */
export function formatLocalCalendarDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
