/**
 * Ligação com o thelinkpays: é lá que o plano pago da barbearia é vendido.
 *
 *  - A conta (account) no thelinkpays é o `tenant_id` da barbearia. Nunca o
 *    e-mail.
 *  - O limite do grátis vem do thelinkpays (Studio do vendedor, limite
 *    `agendamentos_mes`); sem resposta dele vale o teto local de
 *    plano-config.ts.
 *  - Sem THELINKPAYS_SECRET e THELINKPAYS_URL no Worker, nada muda: o plano
 *    segue só com a ativação manual do suporte.
 *  - Se o thelinkpays não responder, o SDK usa a última resposta; sem
 *    nenhuma, a barbearia fica no grátis e o erro vai para o log, sem a
 *    chave.
 *
 * O Worker recebe o `env` a cada pedido: o middleware do index.ts chama
 * `configurarThelinkpays(c.env)` antes das rotas.
 */
import { createThelinkpays, type Thelinkpays, type ThelinkpaysPlan } from "./thelinkpays-sdk.ts";

/** Nome do limite do plano grátis no Studio do thelinkpays. */
export const LIMITE_THELINKPAYS = "agendamentos_mes";

let cliente: Thelinkpays | null = null;
let chaveAtual = "";

export function configurarThelinkpays(env: Record<string, unknown> | undefined): void {
  const secret = typeof env?.THELINKPAYS_SECRET === "string" ? env.THELINKPAYS_SECRET : "";
  const baseUrl = typeof env?.THELINKPAYS_URL === "string" ? env.THELINKPAYS_URL : "";
  const chave = secret && baseUrl ? `${baseUrl}|${secret}` : "";
  if (chave === chaveAtual) return;
  chaveAtual = chave;
  cliente = null;
  if (!chave) return;
  try {
    cliente = createThelinkpays({ secret, baseUrl });
  } catch (err) {
    console.error("thelinkpays: configuração inválida", (err as Error).message);
  }
}

export function thelinkpaysLigado(): boolean {
  return cliente !== null;
}

/** Plano da barbearia no thelinkpays, ou null quando desligado ou fora do ar. */
export async function planoThelinkpays(tenant: string): Promise<ThelinkpaysPlan | null> {
  if (!cliente) return null;
  try {
    return await cliente.plan(tenant);
  } catch (err) {
    const e = err as { status?: number; code?: string; message?: string };
    console.error("thelinkpays: plano indisponível", e.status ?? 0, e.code ?? "", e.message ?? "");
    return null;
  }
}

/** Link de uso único (30 min) para a barbearia assinar o plano pago. */
export async function linkDeUpgrade(tenant: string, returnUrl: string): Promise<string | null> {
  if (!cliente) return null;
  return cliente.upgradeUrl(tenant, returnUrl);
}

export function esquecerPlano(tenant: string): void {
  cliente?.refresh(tenant);
}
