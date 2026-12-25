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
- **Pix**: BR Code com a chave Pix da própria barbearia (em Configurações) e o valor do cadastro do serviço, sinal opcional (fixo ou %), confirmado à mão.
- **Retenção**: lembrete de retorno, venda de produtos com estoque e clube de assinaturas da barbearia.

## Uma barbearia por conta

Todas as tabelas têm `tenant_id`, e toda query filtra por ele. O cadastro (`POST /api/auth/cadastro`) cria o tenant, a conta do dono (e-mail e senha, com a senha só em hash), as configurações e os dados de exemplo. O `tenant_id` é o slug da página pública.

O tenant de cada pedido vem do token do dono (painel) ou do endereço `/<slug>` (páginas públicas). Um token de uma barbearia nunca abre outra: o servidor confere o tenant do token.

O tenant `default` é o do piloto, com login por PIN. Ele continua existindo, mas não tem página `/<slug>` e não troca de endereço. O PIN dele só é criado pelo suporte: `POST /api/owner/setup` com o header `x-facin-suporte: <FACIN_SUPORTE_TOKEN>`; sem o segredo a rota responde 404, e ela nunca regrava um PIN que já existe. Um slug que não existe nunca recebe PIN.

Os ids que chegam no corpo de um pedido (cliente, profissional) são conferidos contra o tenant, e todo JOIN filtra `tenant_id`. Nome, WhatsApp e Pix das variáveis do Worker só valem para o piloto. Cada barbearia cadastrada usa os dados dela.

## Login do dono

O login é do próprio app: e-mail e senha (sempre), ou Google quando `GOOGLE_CLIENT_ID` estiver definido. O resultado é um JWT por tenant. Sem token válido, toda rota do dono responde 401: não existe modo piloto aberto nem PIN global por variável de ambiente.

- **Senhas e PINs** ficam em PBKDF2-SHA256 (100 mil iterações). Um hash antigo (`sal$sha256`) é trocado no próximo login certo.
- **PIN novo** tem 6 a 8 dígitos. PINs antigos de 4 dígitos continuam entrando. O dono cria ou troca o PIN em Configurações (`POST /api/owner/pin`), confirmando com o PIN atual ou a senha da conta; a troca gera um segredo novo e derruba os tokens antigos.
- **Google** entra só pela conta ligada àquele Google (`google_sub`) e com o mesmo e-mail do token. Id plantado em outra conta não basta (409).
- **Limite de tentativas** (tabela `tentativas_login` no D1): 5 erros por e-mail ou por PIN, ou 20 por IP, em 15 minutos, bloqueiam o login por um tempo, com teto por dia. O cadastro aceita 5 contas por IP por hora. Agendar pela página pública: 30 por hora por IP e barbearia, contados depois da validação. Buscar, cancelar ou remarcar: 20 em 15 minutos por IP e barbearia.
- **Código do agendamento** (`APT-123-K7Q2MX`): sufixo aleatório de 30 bits. As rotas abertas só aceitam esse formato; um código antigo (`APT-123`) recebe o aviso para falar com a barbearia, e o dono continua mexendo nele no painel.
- **Mesmo horário**: o agendamento e a remarcação públicos só gravam se o horário continua livre, na mesma instrução. Dois pedidos simultâneos não levam o mesmo horário.
- **Troca de endereço**: uma vez só, e antes do plano pago. O endereço antigo fica reservado para sempre (`slugs_antigos`): ninguém o pega, e as rotas abertas nele respondem 404. Depois disso, quem troca é o suporte. O Cloudflare Access não é usado para os donos, porque cada um teria que ser liberado à mão no Zero Trust. Se a equipe facin quiser o Access, ele pode proteger outra coisa, mas não o `/painel`.

## Plano grátis e assinatura (thelinkpays)

Toda a integração passa por `src/server/lib/cobranca.ts`. O resto do app só conhece a interface `Cobranca`.

- **Métrica**: `agendamentos_mes`. O app conta os agendamentos concluídos no mês (no relógio de São Paulo) e manda o número em cada consulta.
- **Antes de criar um agendamento** (painel ou agenda pública), o app chama `canUse(conta, "agendamentos_mes", usado)`. O limite vem de `plan.limits.agendamentos_mes`, definido em Studio › Apps, e não de um número no código.
- **Ao atingir o limite**: 72 horas de carência com tudo funcionando. Depois, só novos agendamentos pausam até virar o mês ou até assinar. Caixa, agenda já marcada e dados nunca travam. No painel, a tentativa leva para a tela Plano.
- **Upgrade**: o botão "Fazer upgrade" em `/plano` chama `upgradeUrl(conta, "https://<host>/plano?voltou_do_upgrade=1")`. O link vale 30 minutos. Na volta, o app chama `refresh(conta)` e mostra o plano novo.
- **A conta no thelinkpays** é um id aleatório gerado na criação, guardado em `tenants.conta_id`. Ela não muda quando o dono troca o slug, e quem pegar um slug antigo ganha outra conta.
- **Rotas públicas** (página e agenda) consultam o plano, e uma resposta do thelinkpays vale 60 segundos para o mesmo uso. Assim, uma visita não vira uma chamada ao thelinkpays.
- **Se o thelinkpays não responder**, vale a última resposta daquela conta. Sem nenhuma resposta anterior, o app libera e registra o erro.
- **Sem `THELINKPAYS_SECRET` ou sem o SDK** (local, testes, staging), vale o plano manual: teto local de `plano-config.ts` e ativação do pago pelo suporte (`POST /api/suporte/plano`).

### Para ligar o thelinkpays

1. Em Studio › Apps, cadastre o app com o endereço `/comecar` e o limite de `agendamentos_mes`.
2. O SDK oficial do Studio já está em `src/server/core/thelinkpays-sdk.ts` (o mesmo arquivo nos 20 apps). Se o Studio entregar uma versão nova, troque o arquivo aqui e sincronize o núcleo nos outros apps.
3. `wrangler secret put THELINKPAYS_SECRET` com a chave `tlp_sk_...`. A chave nunca vai para o navegador nem para o `wrangler.toml`.
4. Aplique as migrações `src/server/migrations/005-thelinkpays.sql` e `006-seguranca.sql` no D1 de produção.

## Núcleo comum dos 20 apps

`src/server/core/` é igual em todos os apps facin, e a cópia de referência é esta. Ali ficam o hash de PIN e senha, o token do dono, o limite de tentativas, a verificação do Google, o Pix e o adaptador do thelinkpays. Para mudar, edite aqui e rode `node scripts/sincronizar-core.mjs ../<app> ...`. O teste `core/core.test.ts` falha num app cuja cópia foi editada à mão. Detalhes em `src/server/core/README.md`.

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
| `FACIN_PIX_CHAVE`, `FACIN_PIX_NOME`, `FACIN_PIX_CIDADE` | Pix só do piloto (`default`). As barbearias cadastram o Pix delas em Configurações |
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
  core/                 # núcleo comum dos 20 apps (cripto, limite, Google, Pix, thelinkpays)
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

## Publicação e plano pago

- Todo merge no `main` publica o Worker `facin-barbearia` sozinho (Cloudflare Workers Builds: `npm run build` e `npx wrangler deploy`). A migração do D1 **não** roda sozinha: aplique as de `src/server/migrations/` à mão (ver "Banco"), uma instrução por vez, **antes** do merge. O código anterior aceita o schema novo; o código novo não roda no schema antigo.
- O plano pago é vendido no thelinkpays. O Worker precisa do segredo `THELINKPAYS_SECRET` (chave `tlp_sk_` do Studio › Apps, gravada no painel do Cloudflare) e da var `THELINKPAYS_URL` (já no `wrangler.toml`). A conta no thelinkpays é o `tenants.conta_id` da barbearia: as lojas antigas ficam com o próprio `tenant_id` (a migração 005 copia), as novas ganham um id aleatório no cadastro. O limite do grátis é `agendamentos_mes`, definido no Studio; sem ele (ou com o thelinkpays fora do ar) vale o teto local do grátis.
