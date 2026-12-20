# facin.app — piloto barbearia

Micro SaaS low ticket para barbearias. Um subdomínio = um produto = um Worker + um D1 (`barbearia.facin.app` → Worker `facin-barbearia` + D1 `db-barbearia`). Sem D1 global, sem login global.

Base: fork de [clawnify/OpenSalon](https://github.com/clawnify/OpenSalon) (MIT, ver `LICENSE`). A adaptação facin é o que está neste repo.

## O que já tem

- **Agenda pública `/agendar`** — 3 passos, um por tela: 1 Serviço · 2 Horário · 3 Seus dados. Só nome + telefone, sem conta. Sucesso com lembrete no WhatsApp (`wa.me`) e Pix copia-e-cola. O cliente pode escolher **vários serviços** (preço e duração somados), **"Qualquer profissional"** (o servidor aloca quem estiver livre) e, em "Meus horários", **cancelar e remarcar** pelo WhatsApp + código (ex. `APT-1`).
- **Painel do dono** — Hoje em primeiro lugar, com **Caixa do dia** em um card (total concluído, quantidade, próximos 3 horários, fechamento por forma de pagamento e comissão de cada barbeiro no dia), agenda por profissional, clientes, profissionais e serviços — tudo em pt-BR.
- **Anti-conflito** — o mesmo profissional não é agendado duas vezes no mesmo horário (409 com o conflito), exceto com override explícito do dono.
- **`tenant_id` em todas as tabelas** — toda query é filtrada pelo tenant do pedido; token de uma barbearia não abre outra. O contador de identificadores (`APT-123`) é por tenant.
- **Login do dono (tela + guarda de rota)** — todas as rotas do painel exigem token JWT; sem token, volta ao login. `/agendar` continua público. Botão "Sair" no sidebar.
- **Primeira entrada (sem PIN)** — a tela de login oferece "Criar PIN de acesso" (uma única vez). O PIN é guardado SÓ como hash (sal + SHA-256) na tabela `owner_auth` do D1 e o segredo JWT é gerado pelo servidor. Também dá para usar `FACIN_OWNER_PIN` + `FACIN_JWT_SECRET` no ambiente (prioridade). Sem nada configurado, o painel opera em modo piloto (aberto). **Nunca inventar PIN/segredo.**
- **Configurações (`/settings`)** — nome da barbearia, WhatsApp da loja, endereço, horários por dia da semana (domingo fechado por padrão, editável), intervalo entre atendimentos, antecedência mínima e folgas por barbeiro. `/agendar` lê essas configurações (horários reais, dias fechados, dados da loja).
- **Forma de pagamento + comissão** — concluir um agendamento exige forma de pagamento (Pix, dinheiro, cartão). Cada profissional tem % de comissão configurável; na conclusão o servidor trava a comissão (total × %).
- **Pix** — BR Code gerado no servidor, valor sempre do cadastro do serviço. Sem `FACIN_PIX_CHAVE`, o Pix não aparece.
- **WhatsApp manual (sem API, regra permanente)** — ao agendar, o servidor gera a fila de confirmação + lembretes (janelas configuráveis nas Configurações, padrão 1 dia e 2h antes). Nada é enviado sozinho: o dono toca "Confirmar no WhatsApp" / "Enviar no WhatsApp" e o wa.me abre no celular dele com a mensagem pronta. Painel: card "Confirmar hoje" no dashboard e seções na tela Mensagens; opt-out do cliente é respeitado; 1 lembrete por agendamento por janela.
- **Retenção** — **sinal via Pix** (fixo ou % do total, configurável; confirmado à mão pelo dono; sem chave Pix o sinal não pode ser exigido e o agendamento segue normal), **lembrete de retorno** (clientes sem visita há X dias, padrão 30, com mensagem pronta via wa.me), **venda de produtos** ao concluir (baixa de estoque, soma no Caixa do dia; estoque nunca fica negativo) e **clube de assinaturas mínimo** (plano mensal configurável, assinante não paga os cortes inclusos, pagamento registrado à mão — sem cobrança recorrente automática).
- **Landing + login do subdomínio (`/`)** — o que é, para quem, como funciona, slogan e "Teste grátis" (sem preço inventado). Login com **Google** (Cloudflare Access com Google como IdP, plano A — ver abaixo; Google Identity Services, plano B) ou **e-mail e senha** (senha só como hash). O login por PIN da fase 2 continua para o tenant piloto.
- **Página pública por barbearia (`/p/<slug>`)** — nome, endereço, WhatsApp, horários, serviços com preços e botão para agendar naquele tenant. **Cadastro de barbearias** — o dono cria a conta (nome, WhatsApp, e-mail/senha ou Google) e ganha um tenant próprio isolado, com seed próprio; slug único, editável. O painel vive em `/painel`.
- **Login com Google via Cloudflare Access (plano A)** — o Worker valida o JWT do Access (`CF-Access-JWT-Assertion`, RS256 contra o JWKS do time) e mapeia o e-mail para a conta do tenant (criando o tenant na primeira entrada). **Status 06/12/2026: o Access NÃO está habilitado na conta usefacin** (API devolve 403 `access.api.error.not_enabled`) e o token Jewel-facin não tem permissão de Zero Trust. Para ligar, o Tales precisa, no dashboard da Cloudflare (conta usefacin): habilitar o Access (Zero Trust), criar a aplicação protegendo o hostname do painel, adicionar o Google como IdP e configurar no Worker `CF_ACCESS_TEAM_DOMAIN` e `CF_ACCESS_AUD`. Sem essas vars o Worker entende que o Access está desligado e segue com PIN/e-mail/senha (+ GIS quando `GOOGLE_CLIENT_ID` existir). Autorização do Tales (06/12 20:58): a Jewel pode ir configurando o Access no navegador via extensão.

## O que falta

- Nome da barbearia, número do WhatsApp e chave Pix de verdade (variáveis de ambiente — ver abaixo).
- Ligar o login com Google: Cloudflare Access (dashboard, ver acima) ou OAuth Client ID no Google Cloud (`GOOGLE_CLIENT_ID`).
- O subdomínio (barbearia.facin.app) só liga depois do move do facin.app em 16/12/2026 — até lá, tudo no staging workers.dev.

## Como rodar local

```bash
pnpm install
pnpm dev      # sobe a UI (Vite) + a API (wrangler dev :8787, D1 local)
pnpm test     # testes de agendamento, anti-conflito, tenant e facin
pnpm build    # build de produção da UI
```

## Variáveis de ambiente (Worker)

| Variável | Para quê |
| --- | --- |
| `FACIN_TENANT_ID` | Tenant deste deploy (padrão: `default`) |
| `FACIN_SHOP_NAME` | Nome da barbearia na `/agendar` |
| `FACIN_WHATSAPP` | Número da barbearia (só dígitos, com DDI) p/ o lembrete |
| `FACIN_PIX_CHAVE` | Chave Pix da barbearia (sem ela, sem Pix) |
| `FACIN_PIX_NOME` / `FACIN_PIX_CIDADE` | Nome/cidade no BR Code |
| `FACIN_OWNER_PIN` | PIN do dono |
| `FACIN_JWT_SECRET` | Segredo do JWT do dono (um por produto, nunca compartilhar) |
| `GOOGLE_CLIENT_ID` | OAuth Client ID (Web) do Google Cloud p/ o login com Google via GIS (plano B); sem ele, o botão do Google fica desabilitado e o e-mail/senha funciona sozinho |
| `CF_ACCESS_TEAM_DOMAIN` | Domínio do time Zero Trust (ex. `facin.cloudflareaccess.com`) — sem ele, o Access é tratado como desligado |
| `CF_ACCESS_AUD` | Application Audience Tag da aplicação Access do painel |

## Arquitetura (resumo)

```
src/server/
  index.ts            # app Hono + rotas do dono (todas filtradas por tenant_id)
  schema.sql          # DDL, tenant_id em todas as tabelas + índices (tenant_id, …)
  routes/public.ts    # /api/public/* — serviços, profissionais, disponibilidade, agendar, meus horários
  routes/owner.ts     # /api/caixa-do-dia, /api/owner/login|setup|status|me
  routes/settings.ts  # /api/settings, /api/settings/folgas, /api/public/loja
  routes/tenancy.ts   # middleware que resolve o tenant do pedido
  routes/auth.ts      # /api/auth/* — cadastro/login e-mail/senha, Google (GIS), Access; /api/tenants/slug
  routes/lembretes.ts # /api/lembretes — fila manual de WhatsApp (confirmar hoje / lembretes)
  routes/retencao.ts  # /api/retencao/retorno, sinal-confirmado, vendas, clube
  lib/tenancy.ts      # resolução do tenant (contexto > ?tenant= > header > env > default)
  lib/auth.ts         # guarda do dono + credencial (env ou D1) + JWT do Access
  lib/access.ts       # validação do JWT RS256 do Cloudflare Access (JWKS, iss/aud/exp)
  lib/lembretes.ts    # fila de confirmação/lembrete (idempotente, opt-out, janelas)
  lib/retencao.ts     # sinal, clube (uso no mês) e retorno
  lib/owner-crypto.ts # JWT HMAC-SHA256 + hash do PIN (puro, sem banco)
  lib/settings.ts     # configurações da loja + expediente + folgas + fase 3 (janelas, sinal, clube)
  lib/pix.ts          # BR Code copia-e-cola + CRC16
  lib/whatsapp.ts     # links wa.me (lembrete / confirmação)
  lib/identifiers.ts  # APT-123, contador por tenant
src/client/
  public/agendar.tsx  # superfície pública, mobile-first
  public/landing.tsx  # landing + login do subdomínio (Access / Google / e-mail+senha)
  public/vitrine.tsx  # página pública por slug (/p/<slug>)
  components/         # painel do dono (pt-BR, sem inventário na navegação)
```

## Licença

MIT (Clawnify, 2026) — ver `LICENSE`. Uso, modificação e venda permitidos, mantendo o aviso de copyright.

## Publicação e plano pago

- Todo merge no `main` publica o Worker `facin-barbearia` sozinho (Cloudflare Workers Builds: `npm run build` e `npx wrangler deploy`).
- O plano pago é vendido no thelinkpays. O Worker precisa do segredo `THELINKPAYS_SECRET` (chave `tlp_sk_` do Studio › Apps, gravada no painel do Cloudflare) e da var `THELINKPAYS_URL` (já no `wrangler.toml`). A conta no thelinkpays é o `tenant_id` da barbearia; o limite do grátis é `agendamentos_mes`, definido no Studio.
