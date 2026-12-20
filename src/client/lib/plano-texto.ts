/**
 * Textos do plano no painel, na linguagem da barbearia. Nada aqui fala em
 * preço: o preço e a cobrança ficam no thelinkpays.
 */
import type { Plano } from "../types";

const MESES = [
  "janeiro", "fevereiro", "março", "abril", "maio", "junho",
  "julho", "agosto", "setembro", "outubro", "novembro", "dezembro",
];

/** "2026-12" -> "dezembro". */
export function nomeDoMes(mes: string): string {
  const m = Number(mes.split("-")[1]);
  return MESES[m - 1] ?? "";
}

/** "2027-01-01" -> "1º de janeiro"; "2027-01-15" -> "15 de janeiro". */
export function diaDoMes(iso: string): string {
  const [, m, d] = iso.split("-").map(Number);
  if (!m || !d) return "";
  return `${d === 1 ? "1º" : d} de ${MESES[m - 1]}`;
}

/** Instante ISO no relógio da barbearia: "sábado, 13/12 às 15:00". */
export function quandoNoNegocio(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("pt-BR", {
      timeZone: "America/Sao_Paulo", weekday: "long", day: "2-digit", month: "2-digit",
      hour: "2-digit", minute: "2-digit", hour12: false,
    }).formatToParts(date).map((p) => [p.type, p.value]),
  );
  return `${parts.weekday}, ${parts.day}/${parts.month} às ${parts.hour}:${parts.minute}`;
}

export function agendamentosConcluidos(n: number): string {
  return `${n} ${n === 1 ? "agendamento concluído" : "agendamentos concluídos"}`;
}

export type TomPlano = "tranquilo" | "atencao" | "pausado" | "pago";

export interface ResumoPlano {
  titulo: string;
  uso: string;
  detalhe: string;
  tom: TomPlano;
  /** 0 a 100, para a barra de uso (null no pago, que não tem teto). */
  percentual: number | null;
}

export function resumoDoPlano(p: Plano): ResumoPlano {
  const mes = nomeDoMes(p.mes);
  const reinicia = diaDoMes(p.reinicia_em);
  const percentual = p.teto ? Math.min(100, Math.round((p.uso / p.teto) * 100)) : null;
  const usoComTeto = p.teto === null
    ? `${agendamentosConcluidos(p.uso)} em ${mes}`
    : `${p.uso} de ${p.teto} agendamentos concluídos em ${mes}`;

  switch (p.estado) {
    case "pago":
      return {
        titulo: "Plano pago",
        uso: `${agendamentosConcluidos(p.uso)} em ${mes}`,
        detalhe: "Agendamentos ilimitados, sem teto no mês.",
        tom: "pago",
        percentual: null,
      };
    case "carencia": {
      const horas = p.carencia?.horas_restantes ?? 0;
      const fim = p.carencia ? quandoNoNegocio(p.carencia.fim) : "";
      return {
        titulo: "Limite do mês atingido. Tudo segue normal por enquanto",
        uso: usoComTeto,
        detalhe: `Pode continuar marcando até ${fim} (${horas} ${horas === 1 ? "hora" : "horas"}). Depois disso, só novos agendamentos ficam pausados até ${reinicia} ou até ativar o plano pago.`,
        tom: "atencao",
        percentual,
      };
    }
    case "pausado":
      return {
        titulo: "Novos agendamentos pausados",
        uso: usoComTeto,
        detalhe: `Voltam em ${reinicia} ou assim que o plano pago for ativado. A agenda já marcada, o caixa e os atendimentos seguem normais.`,
        tom: "pausado",
        percentual,
      };
    case "perto_do_teto":
      return {
        titulo: "Plano grátis",
        uso: usoComTeto,
        detalhe: `Faltam ${agendamentosConcluidos(p.restante ?? 0)} para o limite do mês. A conta recomeça em ${reinicia}.`,
        tom: "atencao",
        percentual,
      };
    default:
      return {
        titulo: "Plano grátis",
        uso: usoComTeto,
        detalhe: `A conta recomeça em ${reinicia}. Só conta atendimento concluído.`,
        tom: "tranquilo",
        percentual,
      };
  }
}
