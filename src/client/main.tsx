import { render } from "preact";
import { App } from "./app";
import { Agendar } from "./public/agendar";
import { Landing } from "./public/landing";
import { Vitrine } from "./public/vitrine";
import { dismissClawnifyNotice } from "./lib/clawnify-notice";
import { getTenantSlug, setPublicTenant } from "./api";
import { superficieDoEndereco, paginaDaLoja } from "../shared/rotas";
import "./styles.css";

// Dispensa o "clone notice" da Clawnify antes de qualquer render — ver
// lib/clawnify-notice.ts. O script inline no index.html faz o mesmo
// ainda antes; esta chamada é a segunda camada.
dismissClawnifyNotice();

// Superfícies (ver shared/rotas.ts):
//   /                    landing + login do dono
//   /comecar             "Comece grátis": cadastro da barbearia
//   /<slug>              página pública da barbearia
//   /<slug>/agendar      agenda pública da barbearia
//   /agendar?tenant=     agenda pública (endereço antigo, segue valendo)
//   /p/<slug>            endereço antigo, redireciona para /<slug>
//   /painel, /calendar, ...   painel do dono (login por conta ou PIN)
const path = window.location.pathname;
const root = document.getElementById("app")!;
const superficie = superficieDoEndereco(path);
if (path === "/loja" || path.startsWith("/loja/")) {
  // /loja saiu: leva para a página pública do tenant salvo.
  const tenant = new URLSearchParams(window.location.search).get("tenant") || getTenantSlug();
  window.location.replace(tenant && tenant !== "default" ? paginaDaLoja(tenant) : "/");
} else if (superficie.tipo === "redirecionar") {
  window.location.replace(superficie.para + window.location.search);
} else if (superficie.tipo === "agendar") {
  if (superficie.slug) setPublicTenant(superficie.slug);
  render(<Agendar />, root);
} else if (superficie.tipo === "landing") {
  render(<Landing modoInicial={superficie.modo} />, root);
} else if (superficie.tipo === "vitrine") {
  setPublicTenant(superficie.slug);
  render(<Vitrine slug={superficie.slug} />, root);
} else {
  render(<App />, root);
}
