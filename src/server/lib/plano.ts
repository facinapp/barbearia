/**
 * Plano por tenant, uso mensal e soft-paywall.
 *
 * Regras (iguais nos produtos facin, aqui na linguagem da barbearia):
 *  - O uso conta AGENDAMENTOS CONCLUÍDOS, no momento da conclusão, uma única
 *    vez por agendamento (índice único em `uso_mensal`). Criar, remarcar ou
 *    cancelar não conta.
 *  - O mês é o mês do relógio da barbearia (America/Sao_Paulo).
 *  - No grátis, ao atingir o teto abre a carência de 72h: tudo segue normal.
 *    Depois dela, só NOVOS agendamentos ficam pausados até virar o mês ou
 *    ativar o plano pago. Caixa, agenda já marcada, atendimentos em
 *    andamento, conclusão e leitura de dados nunca travam.
 *  - No pago, agendamentos são ilimitados.
 *  - Quem diz se a conta é paga e qual é o teto do grátis é a cobrança
 *    (core/cobranca.ts): o thelinkpays quando ligado, senão o plano manual
 *    do D1 com o teto de plano-config.ts.
 *
 * `avaliarPlano` é puro (sem banco) e decide tudo; o resto só lê e grava.
 */
import { get, run } from "../db.js";
import { METRICA_PLANO, METRICA_THELINKPAYS, RECURSOS_PAGOS, TETO_GRATIS_MES, type Recurso } from "./plano-config.ts";
import { avaliarPlano, mesDoNegocio, planoPadrao, type AvaliacaoPlano, type PlanoRow, type PlanoTipo } from "./plano-regras.ts";
import { cobrancaAtual, contaDoTenant } from "../core/cobranca.ts";

export { avaliarPlano, mesDoNegocio, inicioDoProximoMes, planoPadrao } from "./plano-regras.ts";
export type { AvaliacaoPlano, EstadoPlano, PlanoRow, PlanoTipo } from "./plano-regras.ts";

// ── Banco (D1) ─────────────────────────────────────────────────────────

export async function lerPlano(tenant: string): Promise<PlanoRow> {
  const row = await get<PlanoRow>(
    `SELECT tenant_id, plano, ativado_em, origem, ativado_por, observacao,
            usuarios_extras, unidades_extras, carencia_inicio, carencia_mes
     FROM tenant_plano WHERE tenant_id = ?`,
    [tenant],
  );
  if (!row) return planoPadrao(tenant);
  return { ...row, plano: row.plano === "pago" ? "pago" : "gratis" };
}

export async function contarUso(tenant: string, mes: string): Promise<number> {
  const row = await get<{ total: number }>(
    "SELECT COUNT(*) as total FROM uso_mensal WHERE tenant_id = ? AND metrica = ? AND mes = ?",
    [tenant, METRICA_PLANO, mes],
  );
  return row?.total ?? 0;
}

async function garantirLinha(tenant: string): Promise<void> {
  await run("INSERT OR IGNORE INTO tenant_plano (tenant_id) VALUES (?)", [tenant]);
}

/**
 * Abre a carência do mês, uma vez só. O WHERE garante que uma carência já
 * aberta neste mês nunca é reiniciada (dois pedidos ao mesmo tempo não
 * esticam o prazo).
 */
async function abrirCarencia(tenant: string, mes: string, now: Date): Promise<void> {
  await garantirLinha(tenant);
  await run(
    `UPDATE tenant_plano SET carencia_inicio = ?, carencia_mes = ?, updated_at = datetime('now')
     WHERE tenant_id = ? AND carencia_mes <> ?`,
    [now.toISOString(), mes, tenant, mes],
  );
}

/**
 * Estado do plano agora. Se o teto do grátis já foi atingido e a carência
 * do mês ainda não abriu, abre aqui: nunca se pausa nada sem antes dar as
 * 72h de aviso.
 */
export async function estadoDoPlano(tenant: string, now: Date = new Date()): Promise<AvaliacaoPlano> {
  let plano = await lerPlano(tenant);
  const mes = mesDoNegocio(now);
  const uso = await contarUso(tenant, mes);
  // Teto e plano pago vêm da cobrança. Um pago ativado à mão pelo suporte
  // continua valendo mesmo com o thelinkpays ligado.
  let teto: number | null = TETO_GRATIS_MES;
  let pagoNaCobranca = false;
  if (plano.plano !== "pago") {
    const decisao = await cobrancaAtual().podeUsar(await contaDoTenant(tenant), METRICA_THELINKPAYS, uso);
    if (decisao) {
      pagoNaCobranca = decisao.pago;
      // Sem limite numérico (thelinkpays fora do ar sem resposta anterior, ou
      // `agendamentos_mes` não cadastrado no Studio): vale o teto local do
      // grátis, como no main. Grátis nunca fica sem teto. Recusado sem
      // limite: trata como teto atingido agora.
      teto = decisao.limite ?? (decisao.permitido ? TETO_GRATIS_MES : uso);
    }
  }
  if (pagoNaCobranca) {
    return avaliarPlano({ plano: { ...plano, plano: "pago" }, uso, now });
  }
  if (plano.plano === "gratis" && teto !== null && uso >= teto && plano.carencia_mes !== mes) {
    await abrirCarencia(tenant, mes, now);
    plano = await lerPlano(tenant);
  }
  return avaliarPlano({ plano, uso, now, teto });
}

/**
 * Conta um agendamento concluído. Idempotente: concluir de novo o mesmo
 * agendamento (ou reabrir e concluir) não conta duas vezes.
 */
export async function registrarConclusao(tenant: string, appointmentId: number, now: Date = new Date()): Promise<void> {
  const mes = mesDoNegocio(now);
  await run(
    "INSERT OR IGNORE INTO uso_mensal (tenant_id, metrica, registro_id, mes) VALUES (?, ?, ?, ?)",
    [tenant, METRICA_PLANO, appointmentId, mes],
  );
  await estadoDoPlano(tenant, now);
}

export async function temRecurso(tenant: string, recurso: Recurso): Promise<boolean> {
  if (!(RECURSOS_PAGOS as readonly string[]).includes(recurso)) return false;
  const estado = await estadoDoPlano(tenant);
  return estado.plano === "pago";
}

export async function ativarPlano(tenant: string, dados: {
  plano: PlanoTipo;
  ativado_por: string;
  observacao?: string;
  usuarios_extras?: number;
  unidades_extras?: number;
}, now: Date = new Date()): Promise<PlanoRow> {
  await garantirLinha(tenant);
  await run(
    `UPDATE tenant_plano
     SET plano = ?, ativado_em = ?, origem = 'manual', ativado_por = ?, observacao = ?,
         usuarios_extras = ?, unidades_extras = ?, updated_at = datetime('now')
     WHERE tenant_id = ?`,
    [
      dados.plano, now.toISOString(), dados.ativado_por.slice(0, 80), (dados.observacao ?? "").slice(0, 280),
      dados.plano === "pago" ? Math.max(0, Math.floor(dados.usuarios_extras ?? 0)) : 0,
      dados.plano === "pago" ? Math.max(0, Math.floor(dados.unidades_extras ?? 0)) : 0,
      tenant,
    ],
  );
  return lerPlano(tenant);
}

/** Mensagens únicas dos bloqueios, em PT-BR, para painel e página pública. */
export const MENSAGENS_PLANO = {
  painelPausado:
    "Novos agendamentos estão pausados: a barbearia passou do limite do plano grátis neste mês e a carência de 72 horas terminou. A agenda já marcada, o caixa e os atendimentos seguem normais. Ative o plano pago ou aguarde a virada do mês.",
  publicoPausado:
    "A agenda online desta barbearia está pausada no momento. Chame a barbearia no WhatsApp para marcar seu horário.",
  recursoPago: "Este recurso faz parte do plano pago da barbearia.",
} as const;
