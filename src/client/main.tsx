import { render } from "preact";
import { App } from "./app";
import { Agendar } from "./public/agendar";
import { Landing } from "./public/landing";
import { Vitrine } from "./public/vitrine";
import { dismissClawnifyNotice } from "./lib/clawnify-notice";
import "./styles.css";

// Dispensa o "clone notice" da Clawnify antes de qualquer render — ver
// lib/clawnify-notice.ts. O script inline no index.html faz o mesmo
// ainda antes; esta chamada é a segunda camada.
dismissClawnifyNotice();

// Superfícies (fase 3):
//   /                landing + login do subdomínio (porta de entrada)
//   /painel, /calendar, ...   painel do dono (login por PIN ou por conta)
//   /agendar         agenda pública do tenant (?tenant= ou o piloto)
//   /p/<slug>        página pública da barbearia (vitrine + agendamento)
//   /loja            vitrine do tenant atual (atalho para /p/<slug>)
const path = window.location.pathname;
if (path.startsWith("/agendar")) {
  render(<Agendar />, document.getElementById("app")!);
} else if (path === "/" || path === "") {
  render(<Landing />, document.getElementById("app")!);
} else if (path.startsWith("/p/") || path === "/loja") {
  render(<Vitrine />, document.getElementById("app")!);
} else {
  render(<App />, document.getElementById("app")!);
}
