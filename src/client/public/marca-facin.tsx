/** Linha da marca no plano grátis. No plano pago a página sai sem ela. */
export function MarcaFacin({ className = "" }: { className?: string }) {
  return (
    <p className={`text-center text-xs text-stone-500 ${className}`}>
      Agendamento feito com o{" "}
      <a href="https://barbearia.facin.app" target="_blank" rel="noopener" className="font-semibold text-emerald-700 underline-offset-2 hover:underline">
        facin
      </a>
    </p>
  );
}

/** Aviso calmo da página pública quando a agenda online está pausada. */
export function AgendaPausada({ temWhatsapp }: { temWhatsapp: boolean }) {
  return (
    <div role="status" className="mb-6 rounded-[20px] border border-amber-200 bg-amber-50 p-4 text-center shadow-sm">
      <p className="text-base font-bold text-amber-900">Agenda online pausada no momento</p>
      <p className="mt-1 text-sm text-amber-900/80">
        {temWhatsapp ? "Chame a barbearia no WhatsApp para marcar seu horário." : "Fale com a barbearia para marcar seu horário."}
      </p>
    </div>
  );
}
