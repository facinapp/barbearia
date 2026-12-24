# facin.app · barbearia

Agenda, caixa do dia e painel para barbearias. Um dos 20 apps da facin, vendido por assinatura no thelinkpays, e o molde de auth, tenancy e cobrança que será copiado para os outros 19. Worker `facin-barbearia`, D1 `db-barbearia` (binding `DB`). Base: fork de `clawnify/OpenSalon`, usa `@clawnify/app` e `@clawnify/db`.

Este arquivo descreve o branch `main` como está hoje. Os PRs 4 e 5, abertos por outro time, trocam auth e tenancy (login próprio sem Cloudflare Access, `/comecar`, `/<slug>`); se entrarem, confira de novo o Mapa e os "Estado atual" abaixo.

## Comandos

```bash
pnpm install --frozen-lockfile
pnpm test         # node --test com SQLite em memória; 129 testes em ~3 s
pnpm run build    # vite build, gera dist/; ~7 s
```

Não existe lint nem typecheck: `npx tsc --noEmit` falha no código atual (mais de 250 erros), então não serve de verificação. A prova de que uma mudança funciona é `pnpm test` e `pnpm run build` passando. O CI (`.github/workflows/ci.yml`) roda os dois em todo PR. O outro workflow, `sync-branches.yml`, só espelha `main` em `master` a cada push e não testa nada.

## Mapa

- `src/server/index.ts`: cria o app com `createApp` do `@clawnify/app`, monta a guarda de `/api/*` e define as rotas do painel (appointments, clients, staff, services, products, blocked-slots). As rotas abertas estão na variável `aberto` da guarda: `/api/public/*`, `/api/auth/*`, `/api/owner/login|setup|status`, `/api/openapi.json` e `/api/suporte/*`.
- `src/server/routes/`: rotas facin (`public`, `owner`, `auth`, `settings`, `plano`, `lembretes`, `mensagens`, `retencao`, `privacidade`). `routes/tenancy.ts` é o middleware que grava o tenant no contexto.
- `src/server/lib/`: `tenancy.ts` resolve a barbearia do pedido (`?tenant=`, depois header `x-facin-tenant`, depois `FACIN_TENANT_ID`, depois `default`), `auth.ts` e `owner-crypto.ts` validam o dono (o token carrega o tenant), `access.ts` valida o JWT do Cloudflare Access, `plano*.ts` e `thelinkpays*.ts` cuidam do plano e do teto mensal.
- `src/server/schema.sql`: o schema inteiro. Migrações em `src/server/migrations/` (`002` a `004`).
- `src/client/`: painel em Preact e Tailwind 4. `public/` são as telas sem login (landing, agendar, vitrine).
- `src/shared/`: código usado pelos dois lados.
- `agent.md`: guia em inglês para o agente que opera o salão pela API (herdado do OpenSalon e apontado por `clawnify.json`). Não é guia de desenvolvimento.

Herança do molde sem uso pelo Worker (nada em `package.json`, `vite.config.ts`, `wrangler.toml` ou `src/` aponta para eles): `demo/seed.sql`, `docs/salonist/`, `docs/squareup/`, `readme-banner.png`.

## Regras que não podem quebrar

1. **Toda query filtra `tenant_id`.** Cada barbearia cliente é um tenant dentro do mesmo D1. Um id que chega no corpo ou na URL (`client_id`, `staff_id`, `service_ids`, `product_id`) é conferido contra o tenant antes de usar, e todo JOIN repete o filtro.
   Estado atual: `POST /api/appointments` grava `client_id` e `staff_id` do corpo sem conferir o tenant (`index.ts:566-569`), e os JOINs com `clients`, `staff` e `services` não repetem `tenant_id` (`index.ts:371-372`, `467-468`, `591-592`; `routes/public.ts:514-515`; `lib/lembretes.ts:92-93`). `appointments.identifier` é `UNIQUE` global, não por tenant (`schema.sql:48`).
2. **Sem credencial válida, `/api/*` responde 401.** Não existe modo aberto. O PIN só é criado ou trocado por dono já logado. Login tem limite de tentativas e hash PBKDF2. Rota nova de API nasce protegida; só entra na lista `aberto` ou em `/api/public/` com motivo escrito no PR.
   Estado atual: enquanto nenhum tenant tem linha em `owner_auth`, `requireOwner` deixa passar sem token (`lib/auth.ts:113-123`). `/api/owner/setup` é aberto e cria o PIN de qualquer tenant sem `owner_auth`, inclusive slug que ainda não existe (`index.ts:55`, `routes/owner.ts:61-79`). Não há limite de tentativas e o hash de PIN e senha é SHA-256 com sal (`lib/owner-crypto.ts:46-50`). `FACIN_OWNER_PIN` com `FACIN_JWT_SECRET`, se definidos, valem para qualquer tenant (`lib/auth.ts:78-83`). O login Google já confere o token no tokeninfo (`routes/auth.ts:110-129`).
3. **Rota pública não devolve dado pessoal só com o telefone** e não dispara chamada ao thelinkpays.
   Estado atual: a consulta pública já exige telefone e código (`routes/public.ts:528-534`). Mas `GET /api/public/loja` e `POST /api/public/agendamentos` chamam `estadoDoPlano`, que consulta o thelinkpays quando a chave existe (`routes/settings.ts:244`, `routes/public.ts:339`, `lib/plano.ts:44-47`).
4. **O plano só muda pelo thelinkpays ou pelo suporte.** O dono não se promove sozinho. Hoje isso está cumprido: o plano manual só entra por `POST /api/suporte/plano` com o header `x-facin-suporte` igual ao secret `FACIN_SUPORTE_TOKEN` (`routes/plano.ts`).
5. **Segredos nunca entram no git**: `THELINKPAYS_SECRET`, `FACIN_JWT_SECRET`, `FACIN_SUPORTE_TOKEN` e `FACIN_OWNER_PIN` são secrets do Worker. `wrangler.toml` só leva vars públicas.
   Estado atual: `data.db-shm` e `data.db-wal` (banco SQLite local) estão versionados na raiz, apesar de constarem no `.gitignore`. Não os atualize nem os inclua em commit.

Mudança que encosta em auth, tenancy, cobrança ou rota pública vem com teste que prova a regra (por exemplo, a barbearia B tentando ler a barbearia A e recebendo 404 ou 401).

## Testes

Não há cliente de teste compartilhado. Cada arquivo tem um `setup(t)` que empacota `src/server/index.ts` com o esbuild, sobe `schema.sql` num `node:sqlite` em memória e entrega o banco ao app como `env.STORAGE` (veja `src/server/facin.test.ts`). O `call(method, path, body, headers)` devolvido faz o pedido; o tenant vai no header `x-facin-tenant` e o token em `authorization`. Os testes ficam em `src/server/*.test.ts` e `src/shared/*.test.ts`.

## Entrega

- Branch padrão: `main`. Segundo o README, **todo merge nela publica em produção** pelo Workers Builds. Por isso o trabalho termina em PR aberto com CI verde; merge e deploy são do Tales.
- Nunca rodar `wrangler deploy`, `wrangler d1 execute --remote` nem `wrangler secret` sem pedido explícito. Atenção: `pnpm dev` roda `wrangler d1 execute --local`, só no banco local.
- Mudança de schema: `schema.sql` sozinho não altera o D1 de produção, que já tem dados. Inclua a migração em `src/server/migrations/` e diga no PR qual comando o Tales precisa rodar.
- Faça o que foi pedido. Não corrija, otimize nem estenda nada fora do pedido, a menos que o pedido não funcione sem isso; o que encontrar pelo caminho vai como nota no PR.
- Antes de dizer que terminou, rode `pnpm test` e `pnpm run build` e relate o resultado real.

## Os outros 19 apps

Os repositórios `facinapp/*` repetem `lib/auth.ts`, `lib/tenancy.ts`, `lib/owner-crypto.ts` e a camada do thelinkpays, e o plano é copiar o núcleo daqui para eles. Uma correção nesses arquivos quase sempre vale para os outros, então avise no PR quando for o caso em vez de corrigir só aqui em silêncio.
