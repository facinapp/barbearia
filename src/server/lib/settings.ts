/**
 * Configurações da barbearia — uma linha por tenant na tabela `configuracoes`.
 *
 * Horários: JSON por dia da semana (0 = domingo):
 *   { "0": { "aberto": false, "inicio": "09:00", "fim": "18:00" }, ... }
 * Sem linha no banco, valem os padrões: seg–sáb 09:00–18:00, domingo
 * fechado, antecedência mínima 60 min, intervalo entre atendimentos 30 min.
 * A /agendar e a disponibilidade leem daqui — nunca de horário fixo no código.
 */
import { get, query, run } from "../db.js";
import { isValidTimeBR } from "../../shared/format.ts";

export interface DiaHorario {
  aberto: boolean;
  inicio: string;
  fim: string;
}

export type Horarios = Record<string, DiaHorario>;

export interface Settings {
  nome: string;
  whatsapp: string;
  endereco: string;
  antecedencia_minima_min: number;
  intervalo_min: number;
  horarios: Horarios;
}

export const DIAS_SEMANA = [
  "Domingo", "Segunda-feira", "Terça-feira", "Quarta-feira",
  "Quinta-feira", "Sexta-feira", "Sábado",
];

export function defaultHorarios(): Horarios {
  const horarios: Horarios = {};
  for (let d = 0; d <= 6; d++) {
    horarios[String(d)] = { aberto: d !== 0, inicio: "09:00", fim: "18:00" };
  }
  return horarios;
}

export function defaultSettings(): Settings {
  return {
    nome: "",
    whatsapp: "",
    endereco: "",
    antecedencia_minima_min: 60,
    intervalo_min: 30,
    horarios: defaultHorarios(),
  };
}

/** Valida um objeto de horários vindo do cliente. Devolve null quando inválido. */
export function parseHorarios(value: unknown): Horarios | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const out: Horarios = {};
  for (let d = 0; d <= 6; d++) {
    const dia = (value as Record<string, unknown>)[String(d)];
    if (typeof dia !== "object" || dia === null) return null;
    const aberto = (dia as Record<string, unknown>).aberto;
    const inicio = (dia as Record<string, unknown>).inicio;
    const fim = (dia as Record<string, unknown>).fim;
    if (typeof aberto !== "boolean" || typeof inicio !== "string" || typeof fim !== "string") return null;
    if (!isValidTimeBR(inicio) || !isValidTimeBR(fim)) return null;
    if (inicio >= fim) return null;
    out[String(d)] = { aberto, inicio, fim };
  }
  return out;
}

export async function getSettings(tenant: string): Promise<Settings> {
  const row = await get<{
    nome: string; whatsapp: string; endereco: string;
    antecedencia_minima_min: number; intervalo_min: number; horarios: string;
  }>("SELECT nome, whatsapp, endereco, antecedencia_minima_min, intervalo_min, horarios FROM configuracoes WHERE tenant_id = ?", [tenant]);
  if (!row) return defaultSettings();
  const parsed = parseHorarios(safeJson(row.horarios));
  const base = defaultSettings();
  return {
    nome: row.nome ?? "",
    whatsapp: row.whatsapp ?? "",
    endereco: row.endereco ?? "",
    antecedencia_minima_min: Number.isFinite(row.antecedencia_minima_min) ? row.antecedencia_minima_min : base.antecedencia_minima_min,
    intervalo_min: Number.isFinite(row.intervalo_min) ? row.intervalo_min : base.intervalo_min,
    horarios: parsed ?? base.horarios,
  };
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text || "{}");
  } catch {
    return {};
  }
}

export async function saveSettings(tenant: string, settings: Settings): Promise<void> {
  await run(
    `INSERT INTO configuracoes (tenant_id, nome, whatsapp, endereco, antecedencia_minima_min, intervalo_min, horarios, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(tenant_id) DO UPDATE SET
       nome = excluded.nome, whatsapp = excluded.whatsapp, endereco = excluded.endereco,
       antecedencia_minima_min = excluded.antecedencia_minima_min,
       intervalo_min = excluded.intervalo_min, horarios = excluded.horarios,
       updated_at = datetime('now')`,
    [tenant, settings.nome, settings.whatsapp, settings.endereco,
     settings.antecedencia_minima_min, settings.intervalo_min, JSON.stringify(settings.horarios)],
  );
}

/** Dia da semana (0 = domingo) de uma data AAAA-MM-DD, no calendário local. */
export function weekdayOf(dateISO: string): number {
  const [y, m, d] = dateISO.split("-").map(Number);
  return new Date(y, m - 1, d, 12).getDay();
}

/** Horário de funcionamento de um dia, ou null quando a loja fecha nesse dia. */
export function horarioDoDia(settings: Settings, dateISO: string): DiaHorario | null {
  const dia = settings.horarios[String(weekdayOf(dateISO))];
  if (!dia || !dia.aberto) return null;
  return dia;
}

/** Dias da semana (0-6) em que o profissional está de folga fixa. */
export async function folgasDoProfissional(tenant: string, staffId: number): Promise<number[]> {
  const rows = await query<{ dia_semana: number }>(
    "SELECT dia_semana FROM folgas_profissional WHERE tenant_id = ? AND staff_id = ?",
    [tenant, staffId],
  );
  return rows.map((r) => r.dia_semana);
}

/** O profissional está de folga fixa neste dia? */
export async function isFolga(tenant: string, staffId: number, dateISO: string): Promise<boolean> {
  const folgas = await folgasDoProfissional(tenant, staffId);
  return folgas.includes(weekdayOf(dateISO));
}
