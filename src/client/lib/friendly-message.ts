/**
 * Mensagens de erro amigáveis em PT-BR.
 * Evita "Failed to fetch", "NetworkError" e jargão cru na tela.
 */
export function friendlyMessage(
  err: unknown,
  fallback = "Algo deu errado. Tente de novo.",
): string {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  if (
    !msg ||
    /^failed to fetch$/i.test(msg) ||
    /^networkerror/i.test(msg) ||
    /^load failed$/i.test(msg) ||
    /^fetch failed$/i.test(msg)
  ) {
    return "Não consegui falar com o servidor. Confira a conexão e tente de novo.";
  }
  if (msg === "Falha na requisição" || /^Erro do servidor/i.test(msg)) {
    return "O servidor não respondeu direito. Tente de novo em instantes.";
  }
  if (
    /\b(error|failed|invalid|unauthorized|forbidden|not found|timeout)\b/i.test(msg) &&
    !/[àáâãéêíóôõúç]/i.test(msg)
  ) {
    return fallback;
  }
  return msg;
}
