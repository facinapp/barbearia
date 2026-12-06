/** Lembrete e confirmação por WhatsApp — só link `wa.me`, sem API paga. */
import { digitsOnly } from "../../shared/format.ts";

export function buildWhatsAppLink(phone: string, message: string): string {
  let digits = digitsOnly(phone);
  // wa.me exige DDI; número brasileiro sem DDI ganha o 55.
  if (digits.length === 10 || digits.length === 11) digits = `55${digits}`;
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

export function reminderMessage(opts: {
  shopName: string;
  clientName: string;
  serviceName: string;
  staffName: string;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:MM
}): string {
  const [y, m, d] = opts.date.split("-");
  const dateBR = `${d}/${m}/${y}`;
  return (
    `Olá, ${opts.clientName}! Lembrete do seu horário na ${opts.shopName}:\n` +
    `${opts.serviceName} com ${opts.staffName}, dia ${dateBR} às ${opts.startTime}.\n` +
    `Qualquer coisa, responde aqui. Até lá!`
  );
}

/** Texto que o cliente envia para a barbearia para confirmar o horário. */
export function confirmMessage(opts: {
  clientName: string;
  serviceName: string;
  staffName: string;
  date: string;
  startTime: string;
}): string {
  const [y, m, d] = opts.date.split("-");
  return (
    `Olá! Sou ${opts.clientName} e quero confirmar meu horário: ` +
    `${opts.serviceName} com ${opts.staffName}, dia ${d}/${m}/${y} às ${opts.startTime}.`
  );
}
