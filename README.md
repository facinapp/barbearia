# Facin Barbearia — piloto

Micro SaaS low ticket para barbearias. Um subdomínio = um produto = um Worker + um D1 (`barbearia.facin.app` → Worker `facin-barbearia` + D1 `db-barbearia`). Sem D1 global, sem login global.

Base: fork de [clawnify/OpenSalon](https://github.com/clawnify/OpenSalon) (MIT, ver `LICENSE`). A adaptação facin é o que está neste repo.

## O que já tem

- **Agenda pública `/agendar`** — 3 passos, um por tela: 1 Serviço · 2 Horário · 3 Seus dados. Só nome + telefone, sem conta. Sucesso com lembrete no WhatsApp (`wa.me`) e Pix copia-e-cola.
- **Painel do dono** — Hoje em primeiro lugar, com **Caixa do dia** em um card (total concluído, quantidade, próximos 3 horários), agenda por profissional, clientes, profissionais e serviços — tudo em pt-BR.
- **Anti-conflito** — o mesmo profissional não é agendado duas vezes no mesmo horário (409 com o conflito), exceto com override explícito do dono.
- **`tenant_id` em todas as tabelas** — toda query é filtrada pelo tenant do pedido; token de uma barbearia não abre outra. O contador de identificadores (`APT-123`) é por tenant.
- **Auth do dono (JWT por produto)** — `POST /api/owner/login` com PIN; o segredo (`FACIN_JWT_SECRET`) é um por Worker/produto. Sem segredo configurado, as rotas do dono operam em modo piloto (sem bloqueio).
- **Pix** — BR Code gerado no servidor, valor sempre do cadastro do serviço. Sem `FACIN_PIX_CHAVE`, o Pix não aparece.

## O que falta

- Nome da barbearia, número do WhatsApp e chave Pix de verdade (variáveis de ambiente — ver abaixo).
- Renomear os dados de exemplo (serviços/profissionais em inglês) para o português da barbearia, no painel.
- Login do dono com PIN em produção (`FACIN_OWNER_PIN` + `FACIN_JWT_SECRET`).
- D1 `db-barbearia` em staging na conta Cloudflare `usefacin` (decisão separada — nada de deploy aqui).
- WhatsApp automático (hoje é link `wa.me`, sem API paga).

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

## Arquitetura (resumo)

```
src/server/
  index.ts            # app Hono + rotas do dono (todas filtradas por tenant_id)
  schema.sql          # DDL, tenant_id em todas as tabelas + índices (tenant_id, …)
  routes/public.ts    # /api/public/* — serviços, profissionais, disponibilidade, agendar
  routes/owner.ts     # /api/caixa-do-dia, /api/owner/login
  routes/tenancy.ts   # middleware que resolve o tenant do pedido
  lib/tenancy.ts      # resolução do tenant (contexto > env > header > default)
  lib/auth.ts         # JWT HMAC-SHA256 do dono
  lib/pix.ts          # BR Code copia-e-cola + CRC16
  lib/whatsapp.ts     # links wa.me (lembrete / confirmação)
  lib/identifiers.ts  # APT-123, contador por tenant
src/client/
  public/agendar.tsx  # superfície pública, mobile-first
  components/         # painel do dono (pt-BR, sem inventário na navegação)
```

## Licença

MIT (Clawnify, 2026) — ver `LICENSE`. Uso, modificação e venda permitidos, mantendo o aviso de copyright.
