/**
 * Endereços do app (servidor e navegador usam a mesma lista).
 *
 * Cada barbearia tem a página pública em `/<slug>` e a agenda em
 * `/<slug>/agendar`. Por isso um slug nunca pode ter o nome de uma rota do
 * próprio app: `/painel`, `/comecar`, `/calendar` etc. ficam reservados.
 */
export const ROTAS_RESERVADAS: readonly string[] = [
  // superfícies públicas e de entrada
  "", "comecar", "entrar", "login", "agendar", "p", "loja", "privacidade",
  "api", "assets", "static", "favicon.ico", "robots.txt", "manifest.json", "icon.svg", "llms.txt",
  // painel do dono (uma rota por tela, ver hooks/use-router.ts)
  "painel", "dashboard", "calendar", "appointments", "clients", "staff",
  "services", "products", "messages", "settings", "plano",
  // o tenant do piloto e nomes que confundiriam o cliente ou imitariam o app
  "default", "admin", "suporte", "facin", "upgrade",
  "ajuda", "contato", "termos", "pagamento", "pagar", "checkout", "assinatura",
  "conta", "cadastro", "cadastrar", "sair", "logout", "signup", "signin",
  "recuperar", "senha", "oficial", "www", "app", "status", "blog", "docs",
  "thelinkpays", "pix", "whatsapp", "seguranca", "sobre", "precos", "planos",
];

export function slugReservado(slug: string): boolean {
  return ROTAS_RESERVADAS.includes((slug ?? "").toLowerCase());
}

/** Página pública da barbearia. */
export function paginaDaLoja(slug: string): string {
  return `/${slug}`;
}

/** Agenda pública da barbearia. */
export function agendaDaLoja(slug: string): string {
  return `/${slug}/agendar`;
}

/**
 * Lê o endereço do navegador e diz qual superfície abrir.
 * `/<slug>` e `/<slug>/agendar` só valem para slugs que não são rota do app.
 */
export type Superficie =
  | { tipo: "landing"; modo: "entrar" | "criar" }
  | { tipo: "agendar"; slug: string | null }
  | { tipo: "vitrine"; slug: string }
  | { tipo: "redirecionar"; para: string }
  | { tipo: "painel" };

export function superficieDoEndereco(pathname: string): Superficie {
  const partes = (pathname || "/").replace(/^\/+|\/+$/g, "").split("/");
  const primeira = (partes[0] || "").toLowerCase();
  if (primeira === "") return { tipo: "landing", modo: "entrar" };
  if (primeira === "comecar") return { tipo: "landing", modo: "criar" };
  if (primeira === "entrar") return { tipo: "landing", modo: "entrar" };
  if (primeira === "agendar") return { tipo: "agendar", slug: null };
  // Endereço antigo da página pública: /p/<slug> -> /<slug>
  if (primeira === "p") {
    const slug = (partes[1] || "").toLowerCase();
    return { tipo: "redirecionar", para: slug && !slugReservado(slug) ? paginaDaLoja(slug) : "/" };
  }
  if (slugReservado(primeira)) return { tipo: "painel" };
  if (partes.length === 1) return { tipo: "vitrine", slug: primeira };
  if (partes.length === 2 && partes[1].toLowerCase() === "agendar") return { tipo: "agendar", slug: primeira };
  return { tipo: "painel" };
}
