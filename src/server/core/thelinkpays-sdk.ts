/**
 * Lugar do SDK do thelinkpays.
 *
 * O SDK é um arquivo só, sem dependências, entregue em Studio › Apps do
 * thelinkpays junto com a chave `tlp_sk_...`. Ele ainda não está neste
 * repositório: enquanto este arquivo for o marcador abaixo, o app roda no
 * plano manual (ver core/cobranca.ts) mesmo com THELINKPAYS_SECRET definido.
 *
 * Para ligar:
 *   1. Substitua o conteúdo deste arquivo pelo SDK entregue.
 *   2. Garanta que ele exporte `criarSdk(opcoes)` devolvendo um objeto com
 *      `canUse`, `upgradeUrl` e `refresh` (o formato de `ThelinkpaysSdk` em
 *      core/cobranca.ts) e `SDK_INSTALADO = true`. Se o SDK tiver outro
 *      nome de função, ajuste só aqui ou em `decisaoDoSdk`, em cobranca.ts.
 *   3. `wrangler secret put THELINKPAYS_SECRET` (a chave nunca vai para o
 *      navegador nem para o wrangler.toml).
 *
 * NÚCLEO COMUM: troque este arquivo na barbearia e leve para os outros apps
 * com `node scripts/sincronizar-core.mjs` (a chave é de cada app; o SDK não).
 */
import type { ThelinkpaysSdk } from "./cobranca.ts";

export const SDK_INSTALADO = false;

export function criarSdk(_opcoes: { secret: string; baseUrl: string }): ThelinkpaysSdk {
  throw new Error("SDK do thelinkpays não instalado: substitua src/server/core/thelinkpays-sdk.ts pelo arquivo de Studio › Apps.");
}
