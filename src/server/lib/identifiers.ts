/**
 * Identificador do agendamento (`APT-123-K7Q2MX`).
 *
 * O número vem do contador global; o sufixo são 6 caracteres aleatórios
 * (30 bits, crypto.getRandomValues, base32 sem 0/O/1/I). O número sozinho é
 * sequencial: quem agenda uma vez veria o do vizinho. As rotas abertas
 * (buscar, cancelar, remarcar) só aceitam o formato com sufixo
 * (`codigoPublicoValido`); os códigos antigos `APT-N` continuam no painel.
 *
 * `appointments.identifier` é UNIQUE no D1 inteiro, então o número vem de um
 * contador ÚNICO do D1, incrementado numa instrução só (sem corrida entre dois
 * pedidos). O contador por tenant de antes repetia "APT-1" na segunda
 * barbearia e o agendamento dela falhava.
 *
 * Na primeira chamada de cada isolate, o contador é alinhado ao maior número
 * já usado, para nunca repetir um identificador emitido pelo contador antigo.
 */
import { get, run } from "../db.js";

let alinhado = false;

async function alinharContador(): Promise<void> {
  await run("INSERT OR IGNORE INTO _meta (key, value) VALUES ('appointment_counter', '0')");
  const maior = await get<{ n: number | null }>(
    "SELECT MAX(CAST(SUBSTR(identifier, INSTR(identifier, '-') + 1) AS INTEGER)) as n FROM appointments",
  );
  const n = Number(maior?.n ?? 0);
  if (Number.isFinite(n) && n > 0) {
    await run(
      "UPDATE _meta SET value = CAST(? AS TEXT) WHERE key = 'appointment_counter' AND CAST(value AS INTEGER) < ?",
      [n, n],
    );
  }
  alinhado = true;
}

/** Base32 sem caracteres ambíguos (sem 0, O, 1, I): 32 símbolos = 5 bits cada. */
const ALFABETO = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const TAMANHO_SUFIXO = 6;

/** 6 caracteres aleatórios (30 bits). 256 é múltiplo de 32, então não há viés. */
export function sufixoAleatorio(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(TAMANHO_SUFIXO));
  return Array.from(bytes, (b) => ALFABETO[b % 32]).join("");
}

const CODIGO_PUBLICO_RE = new RegExp(`^[A-Z0-9]{1,10}-\\d{1,12}-[${ALFABETO}]{${TAMANHO_SUFIXO}}$`);

/** Código no formato novo (com sufixo aleatório)? Só esses valem nas rotas abertas. */
export function codigoPublicoValido(codigo: string): boolean {
  return CODIGO_PUBLICO_RE.test(codigo);
}

export async function nextAppointmentIdentifier(_tenant: string): Promise<string> {
  if (!alinhado) await alinharContador();
  const row = await get<{ value: string }>(
    "UPDATE _meta SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT) WHERE key = 'appointment_counter' RETURNING value",
  );
  const next = parseInt(row?.value ?? "", 10);
  if (!Number.isFinite(next)) throw new Error("Contador de agendamentos indisponível.");
  const prefix = await get<{ value: string }>("SELECT value FROM _meta WHERE key = 'appointment_prefix'");
  return `${prefix?.value || "APT"}-${next}-${sufixoAleatorio()}`;
}
