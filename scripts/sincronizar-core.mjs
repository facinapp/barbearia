#!/usr/bin/env node
/**
 * Sincroniza o núcleo comum (src/server/core/) da barbearia com os outros apps.
 *
 *   node scripts/sincronizar-core.mjs               regrava o MANIFEST.json daqui
 *   node scripts/sincronizar-core.mjs ../salao ...  copia o núcleo para cada app
 *   node scripts/sincronizar-core.mjs --verificar ../salao ...
 *                                                  só diz quem está diferente
 *
 * Cada caminho é a raiz de um repositório facin. A pasta core/ do destino é
 * substituída inteira (arquivo que não existe mais aqui é apagado lá).
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, copyFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ORIGEM = join(RAIZ, "src/server/core");

function hashes(pasta) {
  const arquivos = {};
  for (const f of readdirSync(pasta).filter((f) => f !== "MANIFEST.json").sort()) {
    arquivos[f] = createHash("sha256").update(readFileSync(join(pasta, f))).digest("hex");
  }
  return arquivos;
}

function gravarManifesto() {
  const manifesto = { origem: "facinapp/barbearia", arquivos: hashes(ORIGEM) };
  writeFileSync(join(ORIGEM, "MANIFEST.json"), JSON.stringify(manifesto, null, 2) + "\n");
  return manifesto;
}

const args = process.argv.slice(2);
const verificar = args[0] === "--verificar";
const destinos = verificar ? args.slice(1) : args;
// Só regrava o MANIFEST.json daqui quando é chamado sem destinos. Ao copiar,
// lê o que está gravado e recusa se o núcleo daqui mudou depois (rode sem
// argumentos primeiro). Assim várias cópias em paralelo nunca leem um
// MANIFEST.json pela metade.
const gravado = () => JSON.parse(readFileSync(join(ORIGEM, "MANIFEST.json"), "utf8"));
const manifesto = verificar ? gravado() : destinos.length === 0 ? gravarManifesto() : gravado();
if (!verificar && destinos.length > 0 && JSON.stringify(hashes(ORIGEM)) !== JSON.stringify(manifesto.arquivos)) {
  console.error("O núcleo daqui mudou depois do MANIFEST.json. Rode `node scripts/sincronizar-core.mjs` sem argumentos antes de copiar.");
  process.exit(1);
}

let diferentes = 0;
for (const destino of destinos) {
  const raiz = resolve(destino);
  if (!existsSync(join(raiz, "src/server/db.ts"))) {
    console.error(`${destino}: não parece um app facin (falta src/server/db.ts)`);
    process.exitCode = 1;
    continue;
  }
  const alvo = join(raiz, "src/server/core");
  const atual = existsSync(alvo) ? hashes(alvo) : {};
  const igual = JSON.stringify(atual) === JSON.stringify(manifesto.arquivos);
  if (verificar) {
    console.log(`${destino}: ${igual ? "igual" : "DIFERENTE"}`);
    if (!igual) diferentes++;
    continue;
  }
  rmSync(alvo, { recursive: true, force: true });
  mkdirSync(alvo, { recursive: true });
  for (const f of readdirSync(ORIGEM)) copyFileSync(join(ORIGEM, f), join(alvo, f));
  console.log(`${destino}: núcleo ${igual ? "já estava igual" : "atualizado"}`);
}
if (verificar && diferentes > 0) process.exitCode = 1;
if (destinos.length === 0) console.log("MANIFEST.json regravado.");
