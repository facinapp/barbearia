/**
 * /agendar — agenda pública da barbearia, mobile-first.
 *
 * 3 passos, um por tela, com progresso visível:
 *   1 Serviço · 2 Horário · 3 Seus dados
 * Só nome + telefone. Sem conta, sem senha, sem app.
 * Sucesso: resumo + "Receber lembrete no WhatsApp" + "Copiar Pix".
 */
import { useEffect, useMemo, useState } from "preact/hooks";
import { api } from "../api";
import { formatPhoneBR, formatBRL, isValidPhoneBR } from "../../shared/format";
import type { Service, Staff } from "../types";

interface Slot {
  horario: string;
  disponivel: boolean;
}

interface BookingResult {
  appointment: { identifier: string; scheduled_date: string; start_time: string; end_time: string; total_price: number };
  total_price: number;
  pix_copia_cola: string | null;
  whatsapp_link: string | null;
}

function todayStr(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d.toISOString().split("T")[0];
}

function dateLabelBR(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

const STEPS = ["Serviço", "Horário", "Seus dados"];

export function Agendar() {
  const [services, setServices] = useState<Service[]>([]);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [step, setStep] = useState(1);
  const [serviceId, setServiceId] = useState<number | null>(null);
  const [staffId, setStaffId] = useState<number | null>(null);
  const [date, setDate] = useState(todayStr(0));
  const [slots, setSlots] = useState<Slot[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [time, setTime] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<BookingResult | null>(null);
  const [copied, setCopied] = useState(false);

  const service = useMemo(() => services.find((s) => s.id === serviceId) ?? null, [services, serviceId]);
  const professional = useMemo(() => staff.find((s) => s.id === staffId) ?? null, [staff, staffId]);

  useEffect(() => {
    (async () => {
      try {
        const [svcs, stf] = await Promise.all([
          api<{ services: Service[] }>("GET", "/api/public/servicos"),
          api<{ staff: Staff[] }>("GET", "/api/public/profissionais"),
        ]);
        setServices(svcs.services);
        setStaff(stf.staff);
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  useEffect(() => {
    if (step !== 2 || !serviceId || !staffId || !date) return;
    setSlotsLoading(true);
    setTime(null);
    api<{ slots: Slot[] }>("GET", `/api/public/disponibilidade?data=${date}&profissional_id=${staffId}&servico_id=${serviceId}`)
      .then((data) => setSlots(data.slots))
      .catch((err) => setError((err as Error).message))
      .finally(() => setSlotsLoading(false));
  }, [step, serviceId, staffId, date]);

  const canBook = serviceId !== null && staffId !== null && time !== null && name.trim().length >= 2 && isValidPhoneBR(phone);

  async function confirm() {
    if (!canBook || !serviceId || !staffId || !time) return;
    setSending(true);
    setError(null);
    try {
      const data = await api<BookingResult>("POST", "/api/public/agendamentos", {
        servico_id: serviceId,
        profissional_id: staffId,
        data: date,
        horario: time,
        nome: name.trim(),
        telefone: phone,
      });
      setResult(data);
      setStep(4);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSending(false);
    }
  }

  async function copyPix() {
    if (!result?.pix_copia_cola) return;
    try {
      await navigator.clipboard.writeText(result.pix_copia_cola);
      setCopied(true);
    } catch {
      setError("Não consegui copiar automaticamente — selecione o código e copie.");
    }
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-md space-y-4 px-4 py-8">
        <div className="h-8 w-48 animate-pulse rounded-full bg-stone-200" />
        <div className="h-28 animate-pulse rounded-[20px] bg-stone-200" />
        <div className="h-28 animate-pulse rounded-[20px] bg-stone-200" />
        <div className="h-28 animate-pulse rounded-[20px] bg-stone-200" />
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-[#faf7f1] text-stone-900">
      <div className="mx-auto max-w-md px-4 pb-16 pt-8">
        <header className="mb-6 text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-emerald-700">Facin Barbearia</p>
          <h1 className="mt-1 text-3xl font-extrabold tracking-tight">Agende seu horário</h1>
          <p className="mt-1 text-sm text-stone-500">Escolha o serviço, o horário e pronto — sem baixar aplicativo.</p>
        </header>

        {step < 4 && (
          <ol className="mb-6 flex items-center gap-2" aria-label="Progresso do agendamento">
            {STEPS.map((label, i) => (
              <li key={label} className="flex flex-1 flex-col items-center gap-1">
                <span
                  className={`flex h-9 w-9 items-center justify-center rounded-full text-sm font-bold transition-all ${
                    step === i + 1 ? "scale-105 bg-emerald-700 text-white shadow-md" : step > i + 1 ? "bg-emerald-100 text-emerald-800" : "bg-stone-200 text-stone-500"
                  }`}
                >
                  {step > i + 1 ? "✓" : i + 1}
                </span>
                <span className={`text-xs ${step === i + 1 ? "font-semibold text-stone-900" : "text-stone-500"}`}>{label}</span>
              </li>
            ))}
          </ol>
        )}

        {error && (
          <div role="alert" className="mb-4 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {error}
          </div>
        )}

        {step === 1 && (
          <section aria-label="Escolha o serviço">
            {services.length === 0 ? (
              <p className="rounded-2xl bg-white px-4 py-8 text-center text-sm text-stone-500 shadow-sm">
                Nenhum serviço cadastrado ainda. O dono da barbearia cadastra os serviços no painel.
              </p>
            ) : (
              <div className="space-y-3">
                {services.map((s) => (
                  <button
                    key={s.id}
                    onClick={() => { setServiceId(s.id); setStep(2); }}
                    className={`flex w-full items-center gap-3 rounded-[20px] bg-white p-4 text-left shadow-sm transition-all active:scale-[0.97] ${
                      serviceId === s.id ? "ring-2 ring-emerald-700" : "hover:shadow-md"
                    }`}
                  >
                    <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl text-lg font-bold text-white" style={{ backgroundColor: s.color || "#15803d" }}>
                      {s.name.slice(0, 1)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-base font-semibold">{s.name}</span>
                      <span className="block text-sm text-stone-500">{s.duration} min{s.description ? ` · ${s.description}` : ""}</span>
                    </span>
                    <span className="shrink-0 text-base font-bold text-emerald-700">{formatBRL(s.price)}</span>
                  </button>
                ))}
              </div>
            )}
          </section>
        )}

        {step === 2 && service && (
          <section aria-label="Escolha o profissional e o horário">
            <div className="mb-3 flex items-center justify-between">
              <button onClick={() => setStep(1)} className="min-h-11 rounded-full px-3 text-sm font-medium text-stone-600 active:scale-95">← Voltar</button>
              <p className="text-sm text-stone-600">
                <strong className="text-stone-900">{service.name}</strong> · {service.duration} min · {formatBRL(service.price)}
              </p>
            </div>

            <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-stone-500">Com quem?</h2>
            <div className="mb-5 flex gap-2 overflow-x-auto pb-1">
              {staff.map((s) => (
                <button
                  key={s.id}
                  onClick={() => setStaffId(s.id)}
                  className={`flex min-h-12 shrink-0 items-center gap-2 rounded-full px-4 text-sm font-medium transition-all active:scale-95 ${
                    staffId === s.id ? "bg-emerald-700 text-white shadow-md" : "bg-white text-stone-700 shadow-sm"
                  }`}
                >
                  <span className="flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold text-white" style={{ backgroundColor: s.color || "#15803d" }}>
                    {s.name.slice(0, 1)}
                  </span>
                  {s.name}
                </button>
              ))}
            </div>

            {staffId !== null && (
              <>
                <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-stone-500">Qual dia?</h2>
                <div className="mb-2 flex gap-2">
                  <button onClick={() => setDate(todayStr(0))} className={`min-h-12 flex-1 rounded-2xl text-sm font-semibold transition-all active:scale-95 ${date === todayStr(0) ? "bg-emerald-700 text-white" : "bg-white shadow-sm"}`}>Hoje</button>
                  <button onClick={() => setDate(todayStr(1))} className={`min-h-12 flex-1 rounded-2xl text-sm font-semibold transition-all active:scale-95 ${date === todayStr(1) ? "bg-emerald-700 text-white" : "bg-white shadow-sm"}`}>Amanhã</button>
                  <input
                    type="date"
                    aria-label="Escolher outra data"
                    value={date}
                    onChange={(e) => setDate((e.target as HTMLInputElement).value)}
                    className="min-h-12 flex-1 rounded-2xl bg-white px-2 text-sm shadow-sm"
                  />
                </div>
                <p className="mb-4 text-center text-xs text-stone-500">{dateLabelBR(date)}</p>

                <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-stone-500">Qual horário?</h2>
                {slotsLoading ? (
                  <div className="grid grid-cols-4 gap-2">
                    {Array.from({ length: 8 }).map((_, i) => (
                      <div key={i} className="h-12 animate-pulse rounded-2xl bg-stone-200" />
                    ))}
                  </div>
                ) : (
                  <div className="grid grid-cols-4 gap-2">
                    {slots.map((slot) => (
                      <button
                        key={slot.horario}
                        disabled={!slot.disponivel}
                        onClick={() => { setTime(slot.horario); setStep(3); }}
                        className={`min-h-12 rounded-2xl text-sm font-semibold transition-all active:scale-[0.97] ${
                          slot.disponivel ? "bg-white shadow-sm hover:ring-2 hover:ring-emerald-600" : "bg-stone-100 text-stone-400 line-through"
                        }`}
                      >
                        {slot.horario}
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </section>
        )}

        {step === 3 && service && professional && time && (
          <section aria-label="Seus dados">
            <div className="mb-4 flex items-center justify-between">
              <button onClick={() => setStep(2)} className="min-h-11 rounded-full px-3 text-sm font-medium text-stone-600 active:scale-95">← Voltar</button>
            </div>
            <div className="mb-5 rounded-[20px] bg-white p-4 shadow-sm">
              <p className="text-sm text-stone-500">Seu horário</p>
              <p className="text-lg font-bold">{service.name} com {professional.name}</p>
              <p className="text-sm text-stone-600">{dateLabelBR(date)} às {time} · {service.duration} min</p>
              <p className="mt-1 text-lg font-bold text-emerald-700">{formatBRL(service.price)}</p>
            </div>
            <label className="mb-1 block text-sm font-semibold" htmlFor="nome">Seu nome</label>
            <input
              id="nome"
              value={name}
              onInput={(e) => setName((e.target as HTMLInputElement).value)}
              placeholder="Ex.: Carlos Silva"
              autoComplete="name"
              className="mb-4 min-h-12 w-full rounded-2xl border border-stone-200 bg-white px-4 text-base shadow-sm outline-none focus:ring-2 focus:ring-emerald-600"
            />
            <label className="mb-1 block text-sm font-semibold" htmlFor="telefone">Seu WhatsApp</label>
            <input
              id="telefone"
              value={phone}
              onInput={(e) => setPhone(formatPhoneBR((e.target as HTMLInputElement).value))}
              placeholder="(11) 99999-9999"
              inputMode="tel"
              autoComplete="tel"
              className="mb-6 min-h-12 w-full rounded-2xl border border-stone-200 bg-white px-4 text-base shadow-sm outline-none focus:ring-2 focus:ring-emerald-600"
            />
            <button
              onClick={confirm}
              disabled={!canBook || sending}
              className="min-h-14 w-full rounded-2xl bg-emerald-700 text-lg font-bold text-white shadow-md transition-all active:scale-[0.97] disabled:opacity-40"
            >
              {sending ? "Confirmando..." : "Confirmar horário"}
            </button>
            <p className="mt-3 text-center text-xs text-stone-500">Sem cadastro, sem senha. Só nome e WhatsApp.</p>
          </section>
        )}

        {step === 4 && result && service && professional && (
          <section aria-label="Agendamento confirmado" className="text-center">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-emerald-700 text-2xl text-white shadow-md">✓</div>
            <h2 className="text-2xl font-extrabold tracking-tight">Horário confirmado!</h2>
            <p className="mt-1 text-sm text-stone-600">Código {result.appointment.identifier}</p>
            <div className="mt-5 rounded-[20px] bg-white p-5 text-left shadow-sm">
              <p className="text-lg font-bold">{service.name} com {professional.name}</p>
              <p className="text-sm text-stone-600">{dateLabelBR(result.appointment.scheduled_date)} às {result.appointment.start_time} – {result.appointment.end_time}</p>
              <p className="mt-1 text-lg font-bold text-emerald-700">{formatBRL(result.total_price)}</p>
            </div>
            {result.whatsapp_link && (
              <a
                href={result.whatsapp_link}
                target="_blank"
                rel="noreferrer"
                className="mt-4 flex min-h-14 items-center justify-center rounded-2xl bg-[#25d366] text-lg font-bold text-white shadow-md transition-all active:scale-[0.97]"
              >
                Receber lembrete no WhatsApp
              </a>
            )}
            {result.pix_copia_cola && (
              <div className="mt-3 rounded-[20px] bg-white p-4 text-left shadow-sm">
                <p className="mb-2 text-sm font-semibold">Pix copia-e-cola</p>
                <p className="mb-3 break-all rounded-xl bg-stone-100 p-3 text-xs text-stone-600">{result.pix_copia_cola}</p>
                <button onClick={copyPix} className="min-h-12 w-full rounded-2xl bg-stone-900 text-base font-bold text-white transition-all active:scale-[0.97]">
                  {copied ? "Copiado!" : "Copiar Pix"}
                </button>
              </div>
            )}
            <button
              onClick={() => { setResult(null); setStep(1); setServiceId(null); setStaffId(null); setTime(null); setName(""); setPhone(""); }}
              className="mt-5 min-h-12 w-full rounded-2xl bg-white text-base font-semibold shadow-sm transition-all active:scale-[0.97]"
            >
              Agendar outro horário
            </button>
          </section>
        )}
      </div>
    </div>
  );
}
