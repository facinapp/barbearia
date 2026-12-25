/**
 * Regras puras do plano (sem banco): mês do negócio e avaliação do estado
 * do soft-paywall. Toda decisão de teto, carência e pausa sai daqui.
 */
import { todayBusiness } from "../../shared/business-time.ts";
import {
  ACESSOS_PAINEL, AVISO_PERTO_DO_TETO, CARENCIA_HORAS,
  RECURSOS_PAGOS, TETO_GRATIS_MES, UNIDADES, type Recurso,
} from "./plano-config.ts";

export type PlanoTipo = "gratis" | "pago";
export type EstadoPlano = "pago" | "livre" | "perto_do_teto" | "carencia" | "pausado";

export interface PlanoRow {
  tenant_id: string;
  plano: PlanoTipo;
  ativado_em: string;
  origem: string;
  ativado_por: string;
  observacao: string;
  usuarios_extras: number;
  unidades_extras: number;
  carencia_inicio: string;
  carencia_mes: string;
}

export interface AvaliacaoPlano {
  plano: PlanoTipo;
  estado: EstadoPlano;
  mes: string;
  reinicia_em: string;
  uso: number;
  teto: number | null;
  restante: number | null;
  carencia: { inicio: string; fim: string; horas_restantes: number } | null;
  pode_criar_agendamento: boolean;
  recursos: Record<Recurso, boolean>;
  acessos_painel: number;
  unidades: number;
  ativado_em: string;
}

const HORA_MS = 60 * 60 * 1000;

/** "YYYY-MM" do instante no relógio da barbearia. */
export function mesDoNegocio(now: Date = new Date()): string {
  return todayBusiness(now).slice(0, 7);
}

/** "YYYY-MM-01" do mês seguinte a `mes`. */
export function inicioDoProximoMes(mes: string): string {
  const [y, m] = mes.split("-").map(Number);
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  return `${ny}-${String(nm).padStart(2, "0")}-01`;
}

export function planoPadrao(tenant: string): PlanoRow {
  return {
    tenant_id: tenant, plano: "gratis", ativado_em: "", origem: "", ativado_por: "",
    observacao: "", usuarios_extras: 0, unidades_extras: 0, carencia_inicio: "", carencia_mes: "",
  };
}

export function avaliarPlano(input: {
  plano: PlanoRow;
  uso: number;
  now?: Date;
  /**
   * Teto do grátis no mês. Com o thelinkpays ligado vem de `plan.limits`;
   * no plano manual é o TETO_GRATIS_MES. null = grátis sem limite.
   */
  teto?: number | null;
}): AvaliacaoPlano {
  const now = input.now ?? new Date();
  const mes = mesDoNegocio(now);
  const pago = input.plano.plano === "pago";
  const recursos = Object.fromEntries(RECURSOS_PAGOS.map((r) => [r, pago])) as Record<Recurso, boolean>;
  const base = {
    plano: input.plano.plano,
    mes,
    reinicia_em: inicioDoProximoMes(mes),
    uso: input.uso,
    recursos,
    acessos_painel: pago ? ACESSOS_PAINEL.pago + Math.max(0, input.plano.usuarios_extras) : ACESSOS_PAINEL.gratis,
    unidades: pago ? UNIDADES.pago + Math.max(0, input.plano.unidades_extras) : UNIDADES.gratis,
    ativado_em: input.plano.ativado_em,
  };
  if (pago) {
    return { ...base, estado: "pago", teto: null, restante: null, carencia: null, pode_criar_agendamento: true };
  }

  const teto = input.teto === undefined ? TETO_GRATIS_MES : input.teto;
  if (teto === null) {
    return { ...base, estado: "livre", teto: null, restante: null, carencia: null, pode_criar_agendamento: true };
  }
  const restante = Math.max(0, teto - input.uso);
  if (input.uso < teto) {
    const estado: EstadoPlano = input.uso >= Math.ceil(teto * AVISO_PERTO_DO_TETO) ? "perto_do_teto" : "livre";
    return { ...base, estado, teto, restante, carencia: null, pode_criar_agendamento: true };
  }

  // Teto atingido. Carência de outro mês não vale: o mês virou, a conta zerou.
  const inicioStr = input.plano.carencia_mes === mes ? input.plano.carencia_inicio : "";
  const inicio = inicioStr ? new Date(inicioStr) : now;
  const inicioValido = Number.isNaN(inicio.getTime()) ? now : inicio;
  const fim = new Date(inicioValido.getTime() + CARENCIA_HORAS * HORA_MS);
  const emCarencia = now.getTime() < fim.getTime();
  return {
    ...base,
    estado: emCarencia ? "carencia" : "pausado",
    teto,
    restante,
    carencia: {
      inicio: inicioValido.toISOString(),
      fim: fim.toISOString(),
      horas_restantes: emCarencia ? Math.ceil((fim.getTime() - now.getTime()) / HORA_MS) : 0,
    },
    pode_criar_agendamento: emCarencia,
  };
}
