import { render } from "preact";
import { App } from "./app";
import { Agendar } from "./public/agendar";
import { dismissClawnifyNotice } from "./lib/clawnify-notice";
import "./styles.css";

// Dispensa o "clone notice" da Clawnify antes de qualquer render — ver
// lib/clawnify-notice.ts. O script inline no index.html faz o mesmo
// ainda antes; esta chamada é a segunda camada.
dismissClawnifyNotice();

// /agendar é uma superfície separada: sem sidebar de dono, sem login.
if (window.location.pathname.startsWith("/agendar")) {
  render(<Agendar />, document.getElementById("app")!);
} else {
  render(<App />, document.getElementById("app")!);
}
