/**
 * /agendar — agenda pública da barbearia, mobile-first.
 *
 * 3 passos, um por tela, com progresso visível:
 *   1 Serviços (um ou mais) · 2 Horário (profissional ou "Qualquer
 *   profissional") · 3 Seus dados
 * Só nome + telefone. Sem conta, sem senha, sem app.
 * Sucesso: resumo + "Receber lembrete no WhatsApp" + "Copiar Pix".
 *
 * "Meus horários": o cliente busca o agendamento pelo WhatsApp + código
 * (APT-N-XXXXXX) e pode cancelar ou remarcar sozinho, dentro das regras da loja
 * (expediente, antecedência mínima).
 */
import { useEffect, useMemo, useState } from "preact/hooks";
import { api } from "../api";
import { DateInput } from "../components/date-input";
import { friendlyMessage } from "../lib/friendly-message";
import { formatPhoneBR, formatBRL, formatISODateBR, isValidPhoneBR } from "../../shared/format";
import { todayBusiness, shiftBusinessDate } from "../../shared/business-time";
import { waMeLink } from "../../shared/mensagens";
import type { Service, Staff, DiaHorario } from "../types";
import { AgendaPausada, MarcaFacin } from "./marca-facin";

interface Slot {
  horario: string;
  disponivel: boolean;
}

interface ServicoResumo {
  id: number;
  name: string;
  duration: number;
  price: number;
}

interface BookingResult {
  appointment: { identifier: string; scheduled_date: string; start_time: string; end_time: string; total_price: number };
  servicos: ServicoResumo[];
  profissional_nome: string;
  total_price: number;
  pix_copia_cola: string | null;
  whatsapp_link: string | null;
  sinal_valor?: number;
  sinal_status?: string;
  sinal_indisponivel?: boolean;
  clube_cortesia?: boolean;
}

interface MeuAgendamento {
  identifier: string;
  scheduled_date: string;
  start_time: string;
  end_time: string;
  total_price: number;
  status: string;
  staff_id: number | null;
  staff_name: string | null;
  servicos: ServicoResumo[];
}

interface Loja {
  nome: string;
  whatsapp: string;
  endereco: string;
  antecedencia_minima_min: number;
  intervalo_min: number;
  horarios: Record<string, DiaHorario>;
  marca_facin?: boolean;
  agenda_online_pausada?: boolean;
}

const DIAS_CURTO = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

function todayStr(offsetDays = 0): string {
  return shiftBusinessDate(todayBusiness(), offsetDays);
}

function dateLabelBR(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

function weekdayShort(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return DIAS_CURTO[new Date(y, m - 1, d, 12).getDay()];
}

const STEPS = ["Serviços", "Horário", "Seus dados"];

export function Agendar() {
  const [services, setServices] = useState<Service[]>([]);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [loja, setLoja] = useState<Loja | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [mode, setMode] = useState<"agendar" | "meus">("agendar");
  const [step, setStep] = useState(1);
  const [serviceIds, setServiceIds] = useState<number[]>([]);
  const [staffId, setStaffId] = useState<number | null>(null); // null = "Qualquer profissional"
  const [date, setDate] = useState(todayStr(0));
  const [slots, setSlots] = useState<Slot[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [slotsFechado, setSlotsFechado] = useState<string | null>(null);
  const [time, setTime] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<BookingResult | null>(null);
  const [copied, setCopied] = useState(false);

  // Meus horários
  const [lookupPhone, setLookupPhone] = useState("");
  const [lookupCodigo, setLookupCodigo] = useState("");
  const [meu, setMeu] = useState<MeuAgendamento | null>(null);
  const [meuLoading, setMeuLoading] = useState(false);
  const [meuData, setMeuData] = useState(todayStr(0));
  const [meuSlots, setMeuSlots] = useState<Slot[]>([]);
  const [meuSlotsLoading, setMeuSlotsLoading] = useState(false);
  const [meuSlotsFechado, setMeuSlotsFechado] = useState<string | null>(null);
  const [meuTime, setMeuTime] = useState<string | null>(null);
  const [remarcando, setRemarcando] = useState(false);

  const chosenServices = useMemo(
    () => services.filter((s) => serviceIds.includes(s.id)),
    [services, serviceIds],
  );
  const totalDuration = chosenServices.reduce((sum, s) => sum + s.duration, 0);
  const totalPrice = chosenServices.reduce((sum, s) => sum + s.price, 0);
  const professional = useMemo(() => staff.find((s) => s.id === staffId) ?? null, [staff, staffId]);
  const shopName = loja?.nome || "Barbearia";

  useEffect(() => {
    (async () => {
      try {
        const [svcs, stf, lj] = await Promise.all([
          api<{ services: Service[] }>("GET", "/api/public/servicos"),
          api<{ staff: Staff[] }>("GET", "/api/public/profissionais"),
          api<{ loja: Loja }>("GET", "/api/public/loja").catch(() => null),
        ]);
        setServices(svcs.services);
        setStaff(stf.staff);
        if (lj) setLoja(lj.loja);
      } catch (err) {
        setError(friendlyMessage(err));
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  useEffect(() => {
    if (mode !== "agendar" || step !== 2 || serviceIds.length === 0 || !date) return;
    setSlotsLoading(true);
    setSlotsFechado(null);
    setTime(null);
    const params = new URLSearchParams({
      data: date,
      servico_ids: serviceIds.join(","),
      ...(staffId !== null ? { profissional_id: String(staffId) } : {}),
    });
    api<{ slots: Slot[]; fechado?: boolean; motivo?: string }>("GET", `/api/public/disponibilidade?${params}`)
      .then((data) => {
        setSlots(data.slots);
        setSlotsFechado(data.fechado ? (data.motivo ?? "Fechado neste dia.") : null);
      })
      .catch((err) => setError(friendlyMessage(err)))
      .finally(() => setSlotsLoading(false));
  }, [mode, step, serviceIds, staffId, date]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!remarcando || !meu) return;
    setMeuSlotsLoading(true);
    setMeuSlotsFechado(null);
    setMeuTime(null);
    const params = new URLSearchParams({
      data: meuData,
      servico_ids: meu.servicos.map((s) => s.id).join(","),
      ...(meu.staff_id ? { profissional_id: String(meu.staff_id) } : {}),
    });
    api<{ slots: Slot[]; fechado?: boolean; motivo?: string }>("GET", `/api/public/disponibilidade?${params}`)
      .then((data) => {
        setMeuSlots(data.slots);
        setMeuSlotsFechado(data.fechado ? (data.motivo ?? "Fechado neste dia.") : null);
      })
      .catch((err) => setError(friendlyMessage(err)))
      .finally(() => setMeuSlotsLoading(false));
  }, [remarcando, meu, meuData]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleService = (id: number) => {
    setServiceIds((prev) => (prev.includes(id) ? prev.filter((s) => s !== id) : [...prev, id]));
  };

  const canBook = serviceIds.length > 0 && time !== null && name.trim().length >= 2 && isValidPhoneBR(phone);

  async function confirm() {
    if (!canBook || !time) return;
    setSending(true);
    setError(null);
    try {
      const data = await api<BookingResult>("POST", "/api/public/agendamentos", {
        servico_ids: serviceIds,
        profissional_id: staffId,
        data: date,
        horario: time,
        nome: name.trim(),
        telefone: phone,
      });
      setResult(data);
      setStep(4);
    } catch (err) {
      setError(friendlyMessage(err));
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
      setError("Não consegui copiar automaticamente. Selecione o código e copie.");
    }
  }

  async function buscarMeu() {
    if (!isValidPhoneBR(lookupPhone) || lookupCodigo.trim().length < 3) {
      setError("Informe o WhatsApp e o código do agendamento (ex.: APT-12-K7Q2MX).");
      return;
    }
    setMeuLoading(true);
    setError(null);
    setMeu(null);
    try {
      const data = await api<{ appointment: MeuAgendamento }>("POST", "/api/public/meus-agendamentos", {
        telefone: lookupPhone,
        codigo: lookupCodigo.trim(),
      });
      setMeu(data.appointment);
      setMeuData(data.appointment.scheduled_date);
    } catch (err) {
      setError(friendlyMessage(err));
    } finally {
      setMeuLoading(false);
    }
  }

  async function cancelarMeu() {
    if (!meu) return;
    setMeuLoading(true);
    setError(null);
    try {
      await api("POST", `/api/public/agendamentos/${meu.identifier}/cancelar`, { telefone: lookupPhone });
      setMeu({ ...meu, status: "cancelled" });
    } catch (err) {
      setError(friendlyMessage(err));
    } finally {
      setMeuLoading(false);
    }
  }

  async function remarcarMeu() {
    if (!meu || !meuTime) return;
    setMeuLoading(true);
    setError(null);
    try {
      const data = await api<{ appointment: { identifier: string; scheduled_date: string; start_time: string; end_time: string; total_price: number }; profissional_nome: string }>(
        "POST",
        `/api/public/agendamentos/${meu.identifier}/remarcar`,
        { telefone: lookupPhone, data: meuData, horario: meuTime },
      );
      setMeu({
        ...meu,
        scheduled_date: data.appointment.scheduled_date,
        start_time: data.appointment.start_time,
        end_time: data.appointment.end_time,
        staff_name: data.profissional_nome,
      });
      setRemarcando(false);
    } catch (err) {
      setError(friendlyMessage(err));
    } finally {
      setMeuLoading(false);
    }
  }

  const resetAgendar = () => {
    setResult(null);
    setStep(1);
    setServiceIds([]);
    setStaffId(null);
    setTime(null);
    setName("");
    setPhone("");
    setDate(todayStr(0));
  };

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
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-emerald-700">{shopName}</p>
          <h1 className="mt-1 text-3xl font-extrabold tracking-tight">Agende seu horário</h1>
          <p className="mt-1 text-sm text-stone-500">Escolha os serviços, o horário e pronto, sem baixar aplicativo.</p>
          {loja?.endereco && (
            <p className="mt-1 text-xs text-stone-500">{loja.endereco}</p>
          )}
        </header>

        {mode === "agendar" && step < 4 && (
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
          <div role="alert" className="mb-4 flex flex-col items-start gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-4 text-sm text-red-800">
            <p>{error}</p>
            <button
              type="button"
              className="min-h-12 rounded-2xl border border-red-200 bg-white px-4 text-sm font-semibold text-red-800"
              onClick={() => window.location.reload()}
            >
              Tentar de novo
            </button>
          </div>
        )}

        {mode === "agendar" && step === 1 && loja?.agenda_online_pausada && (
          <section aria-label="Agenda online pausada">
            <AgendaPausada temWhatsapp={!!loja.whatsapp} />
            {loja.whatsapp && (
              <a
                href={waMeLink(loja.whatsapp, `Olá! Queria marcar um horário na ${shopName}.`)}
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-h-14 items-center justify-center rounded-2xl bg-[#25d366] text-lg font-bold text-white shadow-md transition-all active:scale-[0.97]"
              >
                Falar no WhatsApp
              </a>
            )}
            <button
              onClick={() => { setMode("meus"); setError(null); }}
              className="mt-5 min-h-12 w-full text-center text-sm font-medium text-emerald-700 underline"
            >
              Já agendou? Ver, cancelar ou remarcar seu horário
            </button>
          </section>
        )}

        {mode === "agendar" && step === 1 && !loja?.agenda_online_pausada && (
          <section aria-label="Escolha os serviços">
            {services.length === 0 ? (
              <p className="rounded-2xl bg-white px-4 py-8 text-center text-sm text-stone-500 shadow-sm">
                Nenhum serviço cadastrado ainda. O dono da barbearia cadastra os serviços no painel.
              </p>
            ) : (
              <>
                <p className="mb-3 text-sm text-stone-600">Toque para escolher. Pode ser mais de um, ex.: corte + barba.</p>
                <div className="space-y-3">
                  {services.map((s) => {
                    const selected = serviceIds.includes(s.id);
                    return (
                      <button
                        key={s.id}
                        onClick={() => toggleService(s.id)}
                        aria-pressed={selected}
                        className={`flex w-full items-center gap-3 rounded-[20px] bg-white p-4 text-left shadow-sm transition-all active:scale-[0.97] ${
                          selected ? "ring-2 ring-emerald-700" : "hover:shadow-md"
                        }`}
                      >
                        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl text-lg font-bold text-white" style={{ backgroundColor: s.color || "#15803d" }}>
                          {selected ? "✓" : s.name.slice(0, 1)}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-base font-semibold">{s.name}</span>
                          <span className="block text-sm text-stone-500">{s.duration} min{s.description ? ` · ${s.description}` : ""}</span>
                        </span>
                        <span className="shrink-0 text-base font-bold text-emerald-700">{formatBRL(s.price)}</span>
                      </button>
                    );
                  })}
                </div>
                {serviceIds.length > 0 && (
                  <div className="mt-4 rounded-[20px] bg-white p-4 shadow-sm">
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-stone-600">{chosenServices.map((s) => s.name).join(" + ")}</span>
                      <span className="font-bold">{totalDuration} min</span>
                    </div>
                    <div className="mt-1 flex items-center justify-between">
                      <span className="text-sm text-stone-600">Total</span>
                      <span className="text-lg font-bold text-emerald-700">{formatBRL(totalPrice)}</span>
                    </div>
                    <button
                      onClick={() => setStep(2)}
                      className="mt-3 min-h-14 w-full rounded-2xl bg-emerald-700 text-lg font-bold text-white shadow-md transition-all active:scale-[0.97]"
                    >
                      Escolher horário
                    </button>
                  </div>
                )}
                <button
                  onClick={() => { setMode("meus"); setError(null); }}
                  className="mt-5 w-full text-center text-sm font-medium text-emerald-700 underline"
                >
                  Já agendou? Ver, cancelar ou remarcar seu horário
                </button>
              </>
            )}
          </section>
        )}

        {mode === "agendar" && step === 2 && chosenServices.length > 0 && (
          <section aria-label="Escolha o profissional e o horário">
            <div className="mb-3 flex items-center justify-between">
              <button onClick={() => setStep(1)} className="min-h-12 rounded-full px-3 text-sm font-medium text-stone-600 active:scale-95">← Voltar</button>
              <p className="text-sm text-stone-600">
                <strong className="text-stone-900">{chosenServices.map((s) => s.name).join(" + ")}</strong> · {totalDuration} min · {formatBRL(totalPrice)}
              </p>
            </div>

            <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-stone-500">Com quem?</h2>
            <div className="mb-5 flex flex-wrap gap-2">
              <button
                onClick={() => setStaffId(null)}
                aria-pressed={staffId === null}
                className={`flex min-h-12 items-center gap-2 rounded-full px-4 text-sm font-medium transition-all active:scale-95 ${
                  staffId === null ? "bg-emerald-700 text-white shadow-md" : "bg-white text-stone-700 shadow-sm"
                }`}
              >
                ✨ Qualquer profissional
              </button>
              {staff.map((s) => (
                <button
                  key={s.id}
                  onClick={() => setStaffId(s.id)}
                  aria-pressed={staffId === s.id}
                  className={`flex min-h-12 items-center gap-2 rounded-full px-4 text-sm font-medium transition-all active:scale-95 ${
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
            {staffId === null && (
              <p className="-mt-3 mb-5 text-xs text-stone-500">A gente aloca quem estiver livre no horário que você escolher.</p>
            )}

            <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-stone-500">Qual dia?</h2>
            <div className="mb-2 flex gap-2">
              <button onClick={() => setDate(todayStr(0))} className={`min-h-12 flex-1 rounded-2xl text-sm font-semibold transition-all active:scale-95 ${date === todayStr(0) ? "bg-emerald-700 text-white" : "bg-white shadow-sm"}`}>Hoje</button>
              <button onClick={() => setDate(todayStr(1))} className={`min-h-12 flex-1 rounded-2xl text-sm font-semibold transition-all active:scale-95 ${date === todayStr(1) ? "bg-emerald-700 text-white" : "bg-white shadow-sm"}`}>Amanhã</button>
              <DateInput
                ariaLabel="Escolher outra data (dia/mês/ano)"
                value={date}
                onChange={(iso) => setDate(iso)}
                className="min-h-12 flex-1 rounded-2xl border-0 bg-white px-3 text-sm shadow-sm"
              />
            </div>
            <p className="mb-4 text-center text-xs text-stone-500">{weekdayShort(date)} · {dateLabelBR(date)}</p>

            <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-stone-500">Qual horário?</h2>
            {slotsLoading ? (
              <div className="grid grid-cols-4 gap-2">
                {Array.from({ length: 8 }).map((_, i) => (
                  <div key={i} className="h-12 animate-pulse rounded-2xl bg-stone-200" />
                ))}
              </div>
            ) : slotsFechado ? (
              <p className="rounded-2xl bg-white px-4 py-8 text-center text-sm text-stone-500 shadow-sm">{slotsFechado}</p>
            ) : slots.length === 0 ? (
              <p className="rounded-2xl bg-white px-4 py-8 text-center text-sm text-stone-500 shadow-sm">Nenhum horário neste dia. Tente outro dia.</p>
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
          </section>
        )}

        {mode === "agendar" && step === 3 && chosenServices.length > 0 && time && (
          <section aria-label="Seus dados">
            <div className="mb-4 flex items-center justify-between">
              <button onClick={() => setStep(2)} className="min-h-12 rounded-full px-3 text-sm font-medium text-stone-600 active:scale-95">← Voltar</button>
            </div>
            <div className="mb-5 rounded-[20px] bg-white p-4 shadow-sm">
              <p className="text-sm text-stone-500">Seu horário</p>
              <p className="text-lg font-bold">
                {`${chosenServices.map((s) => s.name).join(" + ")} com ${professional ? professional.name : "quem estiver livre"}`}
              </p>
              <p className="text-sm text-stone-600">
                {`${weekdayShort(date)} · ${dateLabelBR(date)} às ${time} · ${totalDuration} min`}
              </p>
              <p className="mt-1 text-lg font-bold text-emerald-700">{formatBRL(totalPrice)}</p>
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

        {mode === "agendar" && step === 4 && result && (
          <section aria-label="Agendamento confirmado" className="text-center">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-emerald-700 text-2xl text-white shadow-md">✓</div>
            <h2 className="text-2xl font-extrabold tracking-tight">Horário confirmado!</h2>
            <p className="mt-1 text-sm text-stone-600">
              {`Código ${result.appointment.identifier}. Guarde para cancelar ou remarcar.`}
            </p>
            <div className="mt-5 rounded-[20px] bg-white p-5 text-left shadow-sm">
              <p className="text-lg font-bold">
                {`${result.servicos.map((s) => s.name).join(" + ")} com ${result.profissional_nome}`}
              </p>
              <p className="text-sm text-stone-600">
                {`${dateLabelBR(result.appointment.scheduled_date)} às ${result.appointment.start_time} – ${result.appointment.end_time}`}
              </p>
              <p className="mt-1 text-lg font-bold text-emerald-700">{formatBRL(result.total_price)}</p>
              {result.clube_cortesia && (
                <p className="mt-1 text-sm font-medium text-emerald-700">Coberto pelo seu clube: valor 0 neste atendimento ✓</p>
              )}
            </div>
            <button
              onClick={() => {
                setLookupPhone(phone);
                setLookupCodigo(result.appointment.identifier);
                setMode("meus");
                setError(null);
                setRemarcando(false);
              }}
              className="mt-4 flex min-h-14 w-full items-center justify-center rounded-2xl bg-stone-900 text-lg font-bold text-white shadow-md transition-all active:scale-[0.97]"
            >
              Meus horários
            </button>
            <p className="mt-2 text-center text-xs text-stone-500">Ver, remarcar ou cancelar este horário</p>
            {result.sinal_valor !== undefined && result.sinal_valor > 0 && (
              <div className="mt-3 rounded-[20px] bg-white p-4 text-left shadow-sm">
                <p className="mb-1 text-sm font-semibold">Sinal via Pix: {formatBRL(result.sinal_valor)}</p>
                <p className="text-sm text-stone-600">
                  {result.sinal_status === "aguardando"
                    ? "Pague o sinal abaixo para garantir o horário. O dono confirma o recebimento."
                    : "O sinal não pôde ser cobrado por Pix agora. Seu horário está agendado normalmente."}
                </p>
              </div>
            )}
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
              onClick={resetAgendar}
              className="mt-5 min-h-12 w-full rounded-2xl bg-white text-base font-semibold shadow-sm transition-all active:scale-[0.97]"
            >
              Agendar outro horário
            </button>
            {loja?.marca_facin !== false && <MarcaFacin className="mt-6" />}
          </section>
        )}

        {mode === "meus" && (
          <section aria-label="Meus horários">
            <div className="mb-4 flex items-center justify-between">
              <button onClick={() => { setMode("agendar"); setMeu(null); setError(null); setRemarcando(false); }} className="min-h-12 rounded-full px-3 text-sm font-medium text-stone-600 active:scale-95">← Voltar para agendar</button>
            </div>
            <h2 className="mb-1 text-xl font-extrabold tracking-tight">Meus horários</h2>
            <p className="mb-4 text-sm text-stone-500">Informe o WhatsApp que você usou e o código do agendamento para ver, cancelar ou remarcar.</p>
            <label className="mb-1 block text-sm font-semibold" htmlFor="meu-telefone">Seu WhatsApp</label>
            <input
              id="meu-telefone"
              value={lookupPhone}
              onInput={(e) => setLookupPhone(formatPhoneBR((e.target as HTMLInputElement).value))}
              placeholder="(11) 99999-9999"
              inputMode="tel"
              autoComplete="tel"
              className="mb-4 min-h-12 w-full rounded-2xl border border-stone-200 bg-white px-4 text-base shadow-sm outline-none focus:ring-2 focus:ring-emerald-600"
            />
            <label className="mb-1 block text-sm font-semibold" htmlFor="meu-codigo">Código do agendamento</label>
            <input
              id="meu-codigo"
              value={lookupCodigo}
              onInput={(e) => setLookupCodigo((e.target as HTMLInputElement).value.toUpperCase())}
              placeholder="Ex.: APT-12-K7Q2MX"
              autoComplete="off"
              className="mb-4 min-h-12 w-full rounded-2xl border border-stone-200 bg-white px-4 text-base shadow-sm outline-none focus:ring-2 focus:ring-emerald-600"
            />
            <button
              onClick={buscarMeu}
              disabled={meuLoading}
              className="min-h-14 w-full rounded-2xl bg-emerald-700 text-lg font-bold text-white shadow-md transition-all active:scale-[0.97] disabled:opacity-40"
            >
              {meuLoading ? "Buscando..." : "Buscar meu horário"}
            </button>

            {meu && (
              <div className="mt-5 rounded-[20px] bg-white p-5 text-left shadow-sm">
                <p className="text-sm text-stone-500">Código {meu.identifier}</p>
                <p className="text-lg font-bold">{meu.servicos.map((s) => s.name).join(" + ")} com {meu.staff_name ?? "a equipe"}</p>
                <p className="text-sm text-stone-600">{weekdayShort(meu.scheduled_date)} · {formatISODateBR(meu.scheduled_date)} às {meu.start_time} – {meu.end_time}</p>
                <p className="mt-1 text-lg font-bold text-emerald-700">{formatBRL(meu.total_price)}</p>
                <p className="mt-1 text-sm font-medium">
                  {meu.status === "cancelled" ? "Cancelado" : meu.status === "completed" ? "Concluído" : meu.status === "confirmed" ? "Confirmado" : meu.status === "in_progress" ? "Em atendimento" : meu.status === "no_show" ? "Faltou" : "Agendado"}
                </p>
                {meu.status !== "cancelled" && meu.status !== "completed" && (
                  <div className="mt-4 space-y-3">
                    {!remarcando ? (
                      <div className="flex gap-2">
                        <button onClick={() => setRemarcando(true)} className="min-h-12 flex-1 rounded-2xl bg-stone-900 text-base font-bold text-white transition-all active:scale-[0.97]">
                          Remarcar
                        </button>
                        <button onClick={cancelarMeu} disabled={meuLoading} className="min-h-12 flex-1 rounded-2xl border border-red-200 bg-red-50 text-base font-bold text-red-700 transition-all active:scale-[0.97] disabled:opacity-40">
                          Cancelar horário
                        </button>
                      </div>
                    ) : (
                      <div>
                        <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-stone-500">Escolher novo dia e horário</h3>
                        <div className="mb-2 flex gap-2">
                          <button onClick={() => setMeuData(todayStr(0))} className={`min-h-12 flex-1 rounded-2xl text-sm font-semibold transition-all active:scale-95 ${meuData === todayStr(0) ? "bg-emerald-700 text-white" : "bg-white shadow-sm"}`}>Hoje</button>
                          <button onClick={() => setMeuData(todayStr(1))} className={`min-h-12 flex-1 rounded-2xl text-sm font-semibold transition-all active:scale-95 ${meuData === todayStr(1) ? "bg-emerald-700 text-white" : "bg-white shadow-sm"}`}>Amanhã</button>
                          <DateInput
                            ariaLabel="Escolher outra data (dia/mês/ano)"
                            value={meuData}
                            onChange={(iso) => setMeuData(iso)}
                            className="min-h-12 flex-1 rounded-2xl border-0 bg-white px-3 text-sm shadow-sm"
                          />
                        </div>
                        <p className="mb-4 text-center text-xs text-stone-500">{weekdayShort(meuData)} · {dateLabelBR(meuData)}</p>
                        {meuSlotsLoading ? (
                          <div className="grid grid-cols-4 gap-2">
                            {Array.from({ length: 8 }).map((_, i) => (
                              <div key={i} className="h-12 animate-pulse rounded-2xl bg-stone-200" />
                            ))}
                          </div>
                        ) : meuSlotsFechado ? (
                          <p className="rounded-2xl bg-stone-100 px-4 py-6 text-center text-sm text-stone-500">{meuSlotsFechado}</p>
                        ) : (
                          <div className="grid grid-cols-4 gap-2">
                            {meuSlots.map((slot) => (
                              <button
                                key={slot.horario}
                                disabled={!slot.disponivel}
                                onClick={() => setMeuTime(slot.horario)}
                                className={`min-h-12 rounded-2xl text-sm font-semibold transition-all active:scale-[0.97] ${
                                  meuTime === slot.horario ? "bg-emerald-700 text-white" : slot.disponivel ? "bg-white shadow-sm hover:ring-2 hover:ring-emerald-600" : "bg-stone-100 text-stone-400 line-through"
                                }`}
                              >
                                {slot.horario}
                              </button>
                            ))}
                          </div>
                        )}
                        <div className="mt-3 flex gap-2">
                          <button
                            onClick={remarcarMeu}
                            disabled={!meuTime || meuLoading}
                            className="min-h-12 flex-1 rounded-2xl bg-emerald-700 text-base font-bold text-white transition-all active:scale-[0.97] disabled:opacity-40"
                          >
                            {meuLoading ? "Remarcando..." : "Confirmar remarcação"}
                          </button>
                          <button onClick={() => setRemarcando(false)} className="min-h-12 rounded-2xl bg-white px-4 text-base font-semibold shadow-sm">
                            Voltar
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {loja?.whatsapp && mode === "agendar" && (
          <p className="mt-6 text-center text-xs text-stone-500">
            Dúvidas? Fale com a barbearia no WhatsApp {formatPhoneBR(loja.whatsapp)}
            {loja.endereco ? ` · ${loja.endereco}` : ""}
          </p>
        )}
      </div>
    </div>
  );
}
