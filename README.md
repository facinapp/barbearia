# facin.app para barbearias

Agenda online, caixa do dia e WhatsApp para barbearias, no celular. O dono cria a conta em `barbearia.facin.app/comecar`, ganha a página da barbearia em `barbearia.facin.app/<slug>` e manda o link para os clientes. O cliente marca o horário em 3 toques, sem baixar aplicativo e sem cadastro.

É vendido no thelinkpays como assinatura, com plano grátis ("Comece grátis") e upgrade para o pago.

Base: fork de [clawnify/OpenSalon](https://github.com/clawnify/OpenSalon) (MIT, ver `LICENSE`).

## Endereços

| Endereço | O que é |
| --- | --- |
| `/` | Apresentação e login do dono |
| `/comecar` | Cadastro da barbearia ("Comece grátis"): cria a conta, o login e o slug |
| `/<slug>` | Página pública da barbearia: endereço, horários, serviços e preços |
| `/<slug>/agendar` | Agenda pública da barbearia |
| `/painel`, `/calendar`, `/plano`, ... | Painel do dono (pede login) |
| `/privacidade` | Política de privacidade e termos de uso |
| `/p/<slug>`, `/agendar?tenant=<slug>` | Endereços antigos, continuam funcionando |

Um slug nunca pode ser o nome de uma rota do app (`painel`, `comecar`, `plano`...): a lista fica em `src/shared/rotas.ts`. Quem cadastra "Plano" ganha `plano-2`.

## O que o app faz

- **Agenda pública**: 3 passos (serviço, horário, seus dados). Vários serviços de uma vez, "qualquer profissional", e em "Meus horários" o cliente cancela ou remarca com o WhatsApp e o código (ex. `APT-1`).
- **Painel do dono**: Hoje com o caixa do dia (total, formas de pagamento e comissão por barbeiro), agenda por profissional, clientes, profissionais, serviços, mensagens, configurações e plano.
- **Anti-conflito**: o mesmo profissional não é marcado duas vezes no mesmo horário, a não ser que o dono aceite a sobreposição.
- **WhatsApp manual**: o app prepara a confirmação e os lembretes, e o dono toca para enviar pelo `wa.me`. Nada é enviado sozinho.
- **Pix**: BR Code com o valor do cadastro do serviço, sinal opcional (fixo ou %), confirmado à mão.
- **Retenção**: lembrete de retorno, venda de produtos com estoque e clube de assinaturas da barbearia.

## Uma barbearia por conta

Todas as tabelas têm `tenant_id`, e toda query filtra por ele. O cadastro (`POST /api/auth/cadastro`) cria o tenant, a conta do dono (e-mail e senha, com a senha só em hash), as configurações e os dados de exemplo. O `tenant_id` é o slug da página pública.

O tenant de cada pedido vem do token do dono (painel) ou do endereço `/<slug>` (páginas públicas). Um token de uma barbearia nunca abre outra: o servidor confere o tenant do token.

O tenant `default` é o do piloto, com login por PIN. Ele continua existindo, mas não tem página `/<slug>`.

## Login do dono

O login é do próprio app: e-mail e senha (sempre), ou Google quando `GOOGLE_CLIENT_ID` estiver definido. O resultado é um JWT por tenant. O Cloudflare Access não é usado para os donos, porque cada um teria que ser liberado à mão no Zero Trust. Se a equipe facin quiser o Access, ele pode proteger outra coisa, mas não o `/painel`.

## Plano grátis e assinatura (thelinkpays)

Toda a integração passa por `src/server/lib/cobranca.ts`. O resto do app só conhece a interface `Cobranca`.

- **Métrica**: `agendamentos_mes`. O app conta os agendamentos concluídos no mês (no relógio de São Paulo) e manda o número em cada consulta.
- **Antes de criar um agendamento** (painel ou agenda pública), o app chama `canUse(conta, "agendamentos_mes", usado)`. O limite vem de `plan.limits.agendamentos_mes`, definido em Studio › Apps, e não de um número no código.
- **Ao atingir o limite**: 72 horas de carência com tudo funcionando. Depois, só novos agendamentos pausam até virar o mês ou até assinar. Caixa, agenda já marcada e dados nunca travam. No painel, a tentativa leva para a tela Plano.
- **Upgrade**: o botão "Fazer upgrade" em `/plano` chama `upgradeUrl(conta, "https://<host>/plano?voltou_do_upgrade=1")`. O link vale 30 minutos. Na volta, o app chama `refresh(conta)` e mostra o plano novo.
- **A conta no thelinkpays** é o tenant da criação, guardado em `tenants.conta_id`. Ela não muda quando o dono troca o slug.
- **Se o thelinkpays não responder**, vale a última resposta daquela conta. Sem nenhuma resposta anterior, o app libera e registra o erro.
- **Sem `THELINKPAYS_SECRET` ou sem o SDK** (local, testes, staging), vale o plano manual: teto local de `plano-config.ts` e ativação do pago pelo suporte (`POST /api/suporte/plano`).

### Para ligar o thelinkpays

1. Em Studio › Apps, cadastre o app com o endereço `/comecar` e o limite de `agendamentos_mes`.
2. Troque `src/server/lib/thelinkpays-sdk.ts` pelo arquivo do SDK entregue lá. Ele precisa exportar `SDK_INSTALADO = true` e `criarSdk({ secret, baseUrl })` com `canUse`, `upgradeUrl` e `refresh`. Se os nomes forem outros, ajuste só esse arquivo ou `decisaoDoSdk` em `cobranca.ts`.
3. `wrangler secret put THELINKPAYS_SECRET` com a chave `tlp_sk_...`. A chave nunca vai para o navegador nem para o `wrangler.toml`.
4. Aplique a migração `src/server/migrations/005-thelinkpays.sql` no D1 de produção.

## Como rodar local

```bash
pnpm install
pnpm dev      # UI (Vite) + API (wrangler dev :8787, D1 local)
pnpm test     # testes do servidor (agenda, tenants, plano, thelinkpays)
pnpm build    # build de produção da UI
```

## Variáveis do Worker

| Variável | Para quê |
| --- | --- |
| `THELINKPAYS_SECRET` | Segredo (`wrangler secret put`). Chave `tlp_sk_...` do app no thelinkpays |
| `THELINKPAYS_URL` | Endereço do thelinkpays (padrão `https://thelinkpays.com`) |
| `GOOGLE_CLIENT_ID` | Liga o "Entrar com Google". Sem ele, só e-mail e senha |
| `FACIN_SHOP_NAME` | Nome da barbearia do piloto |
| `FACIN_WHATSAPP` | WhatsApp do piloto (só dígitos, com DDI) |
| `FACIN_PIX_CHAVE`, `FACIN_PIX_NOME`, `FACIN_PIX_CIDADE` | Pix do piloto. Sem a chave, o Pix não aparece |
| `FACIN_OWNER_PIN`, `FACIN_JWT_SECRET` | PIN e segredo do piloto (opcionais; sem eles o PIN fica no D1) |
| `FACIN_SUPORTE_TOKEN` | Liga a ativação manual do plano pelo suporte |
| `FACIN_SUPORTE_WHATSAPP` | WhatsApp do suporte na tela Plano (só no plano manual) |

## Banco

`src/server/schema.sql` cria tudo num banco novo. Num banco que já existe, aplique as migrações de `src/server/migrations/` na ordem, uma instrução por vez (`wrangler d1 execute db-barbearia --remote --command "<instrução>"`).

## Arquitetura (resumo)

```
src/shared/rotas.ts     # endereços do app e slugs reservados (servidor e navegador)
src/server/
  index.ts              # app Hono + rotas do dono (todas filtradas por tenant_id)
  schema.sql            # DDL, tenant_id em todas as tabelas
  routes/auth.ts        # cadastro, login (e-mail/senha, Google), troca de slug
  routes/public.ts      # /api/public/*: serviços, horários, agendar, meus horários
  routes/plano.ts       # /api/plano, /api/plano/upgrade, /api/plano/atualizar, suporte
  routes/privacidade.ts # /privacidade
  lib/cobranca.ts       # interface da cobrança + adaptador do thelinkpays
  lib/thelinkpays-sdk.ts# lugar do SDK do thelinkpays (marcador até ele chegar)
  lib/plano.ts          # uso do mês, carência e pausa
  lib/auth.ts           # guarda do dono (JWT por tenant)
src/client/
  main.tsx              # escolhe a tela pelo endereço
  public/landing.tsx    # / e /comecar
  public/vitrine.tsx    # /<slug>
  public/agendar.tsx    # /<slug>/agendar
  components/           # painel do dono
```

## Licença

MIT (Clawnify, 2026), ver `LICENSE`.
