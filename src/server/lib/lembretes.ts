/**
 * Fila de WhatsApp MANUAL — fase 3 (correção do Tales, 06/12 20:48).
 *
 * NÃO há envio automático aqui: nada de Cloud API, template Meta, cron de
 * envio ou credencial. A fila é uma lista de "toques" do dono: cada linha
 * é uma mensagem pronta que ele envia com 1 toque, abrindo o wa.me no
 * WhatsApp do celular dele, pelo número da própria barbearia, sem custo.
 *
 * Tipos:
 *   - confirmacao: o agendamento acabou de ser criado; aparece na fila
 *     "Confirmar hoje" do painel. Marcar como enviada confirma o
 *     agendamento (booked -> confirmed).
 *   - lembrete: uma janela antes do horário (padrão 1 dia e 2h antes,
 *     configurável em Configurações). `enviar_apos` é a hora em que o
 *     lembrete entra na lista "Lembretes para enviar".
 *
 * Idempotência: índice único (tenant, appointment, tipo, janela) — gerar
 * a fila 2x para o mesmo agendamento não duplica nenhuma linha.
 * Anti-spam: só quem tem agendamento entra na fila; cliente com
 * `nao_receber_whatsapp` não gera linha nenhuma; cancelado/concluído
 * cancela as linhas pendentes.
 */
import { get, query, run } from "../db.js";
import { confirmacaoDonoMessage, waMeLink } from "../../shared/mensagens.ts";
import { reminderMessage } from "./whatsapp.js";

export type TipoFila = "confirmacao" | "lembrete";

export interface FilaItem {
  id: number;
  appointment_id: number;
  identifier: string;
  client_id: number;
  client_name: string;
  client_phone: string;
  tipo: TipoFila;
  janela_min: number | null;
  mensagem: string;
  enviar_apos: string;
  status: string;
  whatsapp_link: string;
  scheduled_date: string;
  start_time: string;
}

/** "2027-01-15" + "10:00" menos `minutos` -> "2027-01-14T10:00" (hora local). */
export function dueISO(dateISO: string, startTime: string, minutos: number): string {
  const [y, m, d] = dateISO.split("-").map(Number);
  const [hh, mm] = startTime.split(":").map(Number);
  const dt = new Date(y, m - 1, d, hh, mm - minutos, 0, 0);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}T${p(dt.getHours())}:${p(dt.getMinutes())}`;
}

/** "2027-01-15T10:00" (hora local) -> Date. */
export function parseLocalISO(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value ?? "");
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
}

/** A janela já venceu? (enviar_apos <= agora, comparando como texto ISO local). */
export function janelaVencida(enviarApos: string, agora: Date): boolean {
  const p = (n: number) => String(n).padStart(2, "0");
  const agoraISO = `${agora.getFullYear()}-${p(agora.getMonth() + 1)}-${p(agora.getDate())}T${p(agora.getHours())}:${p(agora.getMinutes())}`;
  return enviarApos <= agoraISO;
}

export interface AgendamentoFila {
  id: number;
  identifier: string;
  client_id: number;
  client_name: string;
  client_phone: string;
  staff_name: string;
  service_names: string;
  scheduled_date: string;
  start_time: string;
  status: string;
  nao_receber_whatsapp: number;
}

/** Dados do agendamento prontos para montar as mensagens da fila. */
export async function carregarAgendamentoFila(tenant: string, appointmentId: number): Promise<AgendamentoFila | null> {
  const row = await get<Record<string, unknown>>(
    `SELECT a.id, a.identifier, a.client_id, cl.name as client_name, cl.phone as client_phone,
            COALESCE(s.name, '') as staff_name, a.scheduled_date, a.start_time, a.status,
            COALESCE(cl.nao_receber_whatsapp, 0) as nao_receber_whatsapp,
            COALESCE((SELECT GROUP_CONCAT(sv.name, ' + ') FROM appointment_services aps
              JOIN services sv ON sv.id = aps.service_id AND sv.tenant_id = aps.tenant_id WHERE aps.appointment_id = a.id), '') as service_names
     FROM appointments a
     LEFT JOIN clients cl ON cl.id = a.client_id AND cl.tenant_id = a.tenant_id
     LEFT JOIN staff s ON s.id = a.staff_id AND s.tenant_id = a.tenant_id
     WHERE a.id = ? AND a.tenant_id = ?`,
    [appointmentId, tenant],
  );
  if (!row) return null;
  return {
    id: row.id as number,
    identifier: row.identifier as string,
    client_id: row.client_id as number,
    client_name: (row.client_name as string) || "",
    client_phone: (row.client_phone as string) || "",
    staff_name: (row.staff_name as string) || "",
    service_names: (row.service_names as string) || "",
    scheduled_date: row.scheduled_date as string,
    start_time: row.start_time as string,
    status: row.status as string,
    nao_receber_whatsapp: Number(row.nao_receber_whatsapp ?? 0),
  };
}

/**
 * Gera a fila de um agendamento: 1 confirmação + 1 lembrete por janela.
 * Idempotente (INSERT OR IGNORE no índice único) e silenciosa quando o
 * cliente optou por não receber WhatsApp ou o agendamento já foi
 * cancelado/concluído. Devolve quantas linhas a fila tem no total.
 */
export async function gerarFilaParaAgendamento(
  tenant: string, shopName: string, apt: AgendamentoFila, janelasMin: number[],
): Promise<number> {
  if (apt.nao_receber_whatsapp === 1) return 0;
  if (apt.status === "cancelled" || apt.status === "completed") return 0;
  const base = {
    shopName,
    clientName: apt.client_name,
    serviceName: apt.service_names || "atendimento",
    staffName: apt.staff_name || "a equipe",
    date: apt.scheduled_date,
    startTime: apt.start_time,
  };
  const confirmacao = confirmacaoDonoMessage(base);
  await run(
    `INSERT OR IGNORE INTO lembretes_fila (tenant_id, appointment_id, tipo, janela_min, mensagem, enviar_apos)
     VALUES (?, ?, 'confirmacao', 0, ?, datetime('now'))`,
    [tenant, apt.id, confirmacao],
  );
  for (const janela of janelasMin) {
    const texto = reminderMessage(base);
    await run(
      `INSERT OR IGNORE INTO lembretes_fila (tenant_id, appointment_id, tipo, janela_min, mensagem, enviar_apos)
       VALUES (?, ?, 'lembrete', ?, ?, ?)`,
      [tenant, apt.id, janela, texto, dueISO(apt.scheduled_date, apt.start_time, janela)],
    );
  }
  const count = await get<{ count: number }>(
    "SELECT COUNT(*) as count FROM lembretes_fila WHERE tenant_id = ? AND appointment_id = ?",
    [tenant, apt.id],
  );
  return count?.count ?? 0;
}

/** Apaga as linhas pendentes de um agendamento (remarcação: regera depois). */
export async function limparFilaPendente(tenant: string, appointmentId: number): Promise<void> {
  await run(
    "DELETE FROM lembretes_fila WHERE tenant_id = ? AND appointment_id = ? AND status = 'pendente'",
    [tenant, appointmentId],
  );
}

/** Cancela as linhas pendentes (agendamento cancelado ou concluído). */
export async function cancelarFilaPendente(tenant: string, appointmentId: number): Promise<void> {
  await run(
    "UPDATE lembretes_fila SET status = 'cancelado' WHERE tenant_id = ? AND appointment_id = ? AND status = 'pendente'",
    [tenant, appointmentId],
  );
}

/** A fila do tenant, com o link wa.me pronto por item. */
export async function listarFila(tenant: string): Promise<FilaItem[]> {
  const rows = await query<Record<string, unknown>>(
    `SELECT f.id, f.appointment_id, f.tipo, f.janela_min, f.mensagem, f.enviar_apos, f.status,
            a.identifier, a.client_id, a.scheduled_date, a.start_time,
            cl.name as client_name, cl.phone as client_phone
     FROM lembretes_fila f
     JOIN appointments a ON a.id = f.appointment_id AND a.tenant_id = f.tenant_id
     LEFT JOIN clients cl ON cl.id = a.client_id AND cl.tenant_id = a.tenant_id
     WHERE f.tenant_id = ? AND f.status IN ('pendente', 'enviado')
     ORDER BY f.enviar_apos ASC, f.id ASC`,
    [tenant],
  );
  return rows.map((r) => {
    const mensagem = (r.mensagem as string) || "";
    return {
      id: r.id as number,
      appointment_id: r.appointment_id as number,
      identifier: (r.identifier as string) || "",
      client_id: (r.client_id as number) ?? 0,
      client_name: (r.client_name as string) || "",
      client_phone: (r.client_phone as string) || "",
      tipo: (r.tipo as TipoFila) || "lembrete",
      janela_min: (r.janela_min as number | null) ?? null,
      mensagem,
      enviar_apos: (r.enviar_apos as string) || "",
      status: (r.status as string) || "pendente",
      whatsapp_link: waMeLink((r.client_phone as string) || "", mensagem),
      scheduled_date: (r.scheduled_date as string) || "",
      start_time: (r.start_time as string) || "",
    };
  });
}

/**
 * Marca um item como enviado pelo dono (ele tocou "Enviar no WhatsApp" e o
 * WhatsApp abriu no celular dele). Confirmação enviada confirma também o
 * agendamento. Devolve false quando o item não existe neste tenant.
 */
export async function marcarFilaEnviada(tenant: string, filaId: number): Promise<boolean> {
  const row = await get<{ id: number; appointment_id: number; tipo: string }>(
    "SELECT id, appointment_id, tipo FROM lembretes_fila WHERE id = ? AND tenant_id = ?",
    [filaId, tenant],
  );
  if (!row) return false;
  await run(
    "UPDATE lembretes_fila SET status = 'enviado', enviado_em = datetime('now') WHERE id = ? AND tenant_id = ?",
    [filaId, tenant],
  );
  if (row.tipo === "confirmacao") {
    await run(
      "UPDATE appointments SET status = 'confirmed', updated_at = datetime('now') WHERE id = ? AND tenant_id = ? AND status = 'booked'",
      [row.appointment_id, tenant],
    );
  }
  return true;
}
