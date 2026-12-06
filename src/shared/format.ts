/** Formatação pt-BR compartilhada entre cliente e servidor (funções puras). */

export function digitsOnly(value: string): string {
  return (value ?? "").replace(/\D/g, "");
}

/**
 * Máscara de telefone brasileiro: (00) 00000-0000.
 * Aceita parcial enquanto o usuário digita; 10 dígitos viram (00) 0000-0000.
 */
export function formatPhoneBR(value: string): string {
  const d = digitsOnly(value).slice(0, 11);
  if (d.length === 0) return "";
  if (d.length <= 2) return `(${d}`;
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}

/** Telefone válido para agendar: DDD + 8 ou 9 dígitos. */
export function isValidPhoneBR(value: string): boolean {
  const d = digitsOnly(value);
  if (d.length !== 10 && d.length !== 11) return false;
  const ddd = Number(d.slice(0, 2));
  return ddd >= 11 && ddd <= 99;
}

export function formatBRL(value: number): string {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value ?? 0);
}
