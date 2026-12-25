/**
 * Retenção — fase 3: sinal via Pix, clube de assinaturas e retorno.
 *
 * Tudo manual e sem cobrança automática: o sinal é confirmado à mão pelo
 * dono, o clube é pago à mão (registrado em clube_pagamentos) e o lembrete
 * de retorno é uma mensagem pronta via wa.me (ver lib/lembretes.ts).
 */
import { get, query } from "../db.js";
import type { Settings, SinalTipo } from "./settings.js";

/** Arredonda reais para centavos, sem erro de ponto flutuante. */
export function arredondarCentavos(valor: number): number {
  return Math.round(valor * 100) / 100;
}

/**
 * Valor do sinal para um total: fixo (R$) ou percentual do total, limitado
 * ao total. Tipo "nenhum" ou total zerado (cortesia do clube) -> 0.
 */
export function calcularSinal(tipo: SinalTipo, valorConfig: number, total: number): number {
  if (total <= 0) return 0;
  if (tipo === "fixo") return Math.min(arredondarCentavos(valorConfig), total);
  if (tipo === "percentual") return Math.min(arredondarCentavos((total * valorConfig) / 100), total);
  return 0;
}

/** Mês AAAA-MM de uma data AAAA-MM-DD. */
export function mesDe(dataISO: string): string {
  return (dataISO ?? "").slice(0, 7);
}

/** Quantos atendimentos concluídos o cliente já usou no mês (cortesia do clube). */
export async function clubeUsoNoMes(tenant: string, clientId: number, mes: string): Promise<number> {
  const row = await get<{ count: number }>(
    `SELECT COUNT(*) as count FROM appointments
     WHERE tenant_id = ? AND client_id = ? AND status = 'completed'
       AND clube_cortesia = 1 AND substr(scheduled_date, 1, 7) = ?`,
    [tenant, clientId, mes],
  );
  return row?.count ?? 0;
}

export interface ClubeStatus {
  assinante: boolean;
  ativo: boolean;
  inclusos: number;
  usados: number;
  restantes: number;
  /** Este agendamento entra no clube (valor 0) ou cobra normal? */
  cortesiaDisponivel: boolean;
}

/** O cliente tem cortesia do clube disponível neste mês? */
export async function clubeStatus(
  tenant: string, settings: Settings,
  client: { id: number; assinante_clube: number },
  mes: string,
): Promise<ClubeStatus> {
  const assinante = Number(client.assinante_clube) === 1;
  const ativo = settings.clube_ativo && settings.clube_cortes_mes > 0;
  const usados = assinante && ativo ? await clubeUsoNoMes(tenant, client.id, mes) : 0;
  const restantes = ativo ? Math.max(0, settings.clube_cortes_mes - usados) : 0;
  return {
    assinante,
    ativo: !!ativo,
    inclusos: settings.clube_cortes_mes,
    usados,
    restantes,
    cortesiaDisponivel: assinante && !!ativo && restantes > 0,
  };
}

/** Última visita concluída de cada cliente — base da lista "Hora de voltar". */
export interface RetornoRow {
  client_id: number;
  client_name: string;
  client_phone: string;
  ultima_visita: string;
  dias_sem_visita: number;
}

export async function listarRetorno(tenant: string, retornoDias: number, hojeISO: string): Promise<RetornoRow[]> {
  const rows = await query<{
    client_id: number; client_name: string; client_phone: string; ultima_visita: string;
  }>(
    `SELECT a.client_id, cl.name as client_name, cl.phone as client_phone,
            MAX(a.scheduled_date) as ultima_visita
     FROM appointments a
     JOIN clients cl ON cl.id = a.client_id AND cl.tenant_id = a.tenant_id
     WHERE a.tenant_id = ? AND a.status = 'completed'
       AND COALESCE(cl.nao_receber_whatsapp, 0) = 0
     GROUP BY a.client_id`,
    [tenant],
  );
  const hoje = new Date(`${hojeISO}T12:00:00`);
  const out: RetornoRow[] = [];
  for (const r of rows) {
    const ultima = new Date(`${r.ultima_visita}T12:00:00`);
    const dias = Math.floor((hoje.getTime() - ultima.getTime()) / (1000 * 60 * 60 * 24));
    if (dias < retornoDias) continue;
    // Quem já tem horário marcado para o futuro não precisa de lembrete.
    const futuro = await get<{ count: number }>(
      `SELECT COUNT(*) as count FROM appointments
       WHERE tenant_id = ? AND client_id = ? AND status IN ('booked', 'confirmed')
         AND scheduled_date >= ?`,
      [tenant, r.client_id, hojeISO],
    );
    if ((futuro?.count ?? 0) > 0) continue;
    out.push({
      client_id: r.client_id,
      client_name: r.client_name,
      client_phone: r.client_phone,
      ultima_visita: r.ultima_visita,
      dias_sem_visita: dias,
    });
  }
  return out.sort((a, b) => b.dias_sem_visita - a.dias_sem_visita);
}
