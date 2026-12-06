/** Identificador do agendamento (`APT-123`) — contador por D1, com chave por tenant. */
import { get, run } from "../db.js";

export async function nextAppointmentIdentifier(tenant: string): Promise<string> {
  const key = `appointment_counter:${tenant}`;
  const scoped = await get<{ value: string }>("SELECT value FROM _meta WHERE key = ?", [key]);
  let counter = scoped ? parseInt(scoped.value || "0", 10) : Number.NaN;
  if (Number.isNaN(counter)) {
    // Contador legado (pré-tenant): herda o valor e passa a gravar na chave do tenant.
    const legacy = await get<{ value: string }>("SELECT value FROM _meta WHERE key = 'appointment_counter'");
    counter = parseInt(legacy?.value || "0", 10);
  }
  const next = counter + 1;
  await run(
    "INSERT INTO _meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    [key, String(next)],
  );
  const prefix = await get<{ value: string }>("SELECT value FROM _meta WHERE key = 'appointment_prefix'");
  return `${prefix?.value || "APT"}-${next}`;
}
