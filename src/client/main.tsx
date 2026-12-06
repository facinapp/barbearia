import { render } from "preact";
import { App } from "./app";
import { Agendar } from "./public/agendar";
import "./styles.css";

// /agendar é uma superfície separada: sem sidebar de dono, sem login.
if (window.location.pathname.startsWith("/agendar")) {
  render(<Agendar />, document.getElementById("app")!);
} else {
  render(<App />, document.getElementById("app")!);
}
