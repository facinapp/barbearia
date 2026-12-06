// Rótulos PT-BR dos status de agendamento.
//
// Os VALORES do enum no banco NÃO mudam: booked, confirmed, in_progress,
// completed, cancelled, no_show. Só o rótulo exibido ao dono é traduzido.
// Usado pelo StatusBadge, pela planilha do dia e pelos chips de status
// do painel (ex.: "Caixa de hoje").
export const STATUS_LABELS: Record<string, string> = {
  booked: "Agendado",
  confirmed: "Confirmado",
  in_progress: "Em atendimento",
  completed: "Concluído",
  cancelled: "Cancelado",
  no_show: "Faltou",
};

export function statusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status;
}
