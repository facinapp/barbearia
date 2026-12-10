/**
 * Relógio único do negócio: America/Sao_Paulo.
 *
 * Painel, Agenda, Agendamentos, Mensagens, caixa do dia e fluxo público
 * leem "hoje" e "agora" daqui. Nada de Date#toISOString() (UTC) nem do
 * fuso do navegador/servidor misturado nas telas.
 */

export const BUSINESS_TIMEZONE = "America/Sao_Paulo";

const pad = (n: number) => String(n).padStart(2, "0");

/** Partes de calendário/hora no fuso do negócio. */
export function partsInBusinessTz(now: Date = new Date()): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: BUSINESS_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const parts = Object.fromEntries(
    fmt.formatToParts(now).filter((p) => p.type !== "literal").map((p) => [p.type, p.value]),
  ) as Record<string, string>;
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second ?? "0"),
  };
}

/** `YYYY-MM-DD` de hoje no fuso da barbearia. */
export function todayBusiness(now: Date = new Date()): string {
  const p = partsInBusinessTz(now);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/** `HH:MM` de agora no fuso da barbearia. */
export function nowTimeBusiness(now: Date = new Date()): string {
  const p = partsInBusinessTz(now);
  return `${pad(p.hour)}:${pad(p.minute)}`;
}

/** Move um `YYYY-MM-DD` por dias civis (calendário, sem fuso). */
export function shiftBusinessDate(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days, 12, 0, 0));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

/** Instantâneo "agora" no fuso do negócio, para comparar com enviar_apos. */
export function nowBusinessDate(now: Date = new Date()): Date {
  const p = partsInBusinessTz(now);
  return new Date(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}

const WEEKDAYS_PT = [
  "domingo", "segunda-feira", "terça-feira", "quarta-feira",
  "quinta-feira", "sexta-feira", "sábado",
];
const MONTHS_PT = [
  "janeiro", "fevereiro", "março", "abril", "maio", "junho",
  "julho", "agosto", "setembro", "outubro", "novembro", "dezembro",
];

/**
 * Data por extenso no fuso da barbearia.
 * Ex.: "quinta-feira, 10 de dezembro de 2026"
 */
export function formatLongDateBusiness(now: Date = new Date()): string {
  const p = partsInBusinessTz(now);
  // weekday via calendário civil (meio-dia UTC evita virada de fuso)
  const weekday = new Date(Date.UTC(p.year, p.month - 1, p.day, 12)).getUTCDay();
  return `${WEEKDAYS_PT[weekday]}, ${p.day} de ${MONTHS_PT[p.month - 1]} de ${p.year}`;
}
