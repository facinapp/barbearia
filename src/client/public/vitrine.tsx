/**
 * Página pública da barbearia — /p/<slug> (fase 3, correção 3).
 *
 * A página individual de cada tenant, para enviar aos clientes para
 * marcação: nome, endereço, WhatsApp, horários de funcionamento, serviços
 * com preços e durações, e o botão para agendar (leva ao /agendar daquele
 * tenant). Tudo vem das Configurações e dos cadastros do tenant — nada de
 * dado inventado. /loja é o atalho para a página do tenant atual.
 * Um tenant nunca vê os dados de outro: o slug da URL é o tenant do pedido.
 */
import { useEffect, useState } from "preact/hooks";
import { api, setTenantSlug, getTenantSlug } from "../api";
import { formatBRL, formatPhoneBR } from "../../shared/format";
import { waMeLink } from "../../shared/mensagens";
import type { Service, Staff, DiaHorario } from "../types";
import { friendlyMessage } from "../lib/friendly-message";
import { AgendaPausada, MarcaFacin } from "./marca-facin";

interface Loja {
  nome: string;
  whatsapp: string;
  endereco: string;
  antecedencia_minima_min: number;
  intervalo_min: number;
  horarios: Record<string, DiaHorario>;
  sinal_tipo: string;
  sinal_valor: number;
  clube_ativo: boolean;
  clube_nome: string;
  clube_preco: number;
  clube_cortes_mes: number;
  marca_facin?: boolean;
  agenda_online_pausada?: boolean;
}

const DIAS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

function slugDaUrl(): string {
  const path = window.location.pathname;
  if (path.startsWith("/p/")) {
    const slug = path.split("/")[2] || "";
    if (slug) return slug;
  }
  return getTenantSlug() || "default";
}

export function Vitrine() {
  const slug = slugDaUrl();
  const [loja, setLoja] = useState<Loja | null>(null);
  const [services, setServices] = useState<Service[]>([]);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [loading, setLoading] = useState(true);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    setTenantSlug(slug);
    (async () => {
      try {
        const [lj, svcs, stf] = await Promise.all([
          api<{ loja: Loja }>("GET", "/api/public/loja"),
          api<{ services: Service[] }>("GET", "/api/public/servicos"),
          api<{ staff: Staff[] }>("GET", "/api/public/profissionais"),
        ]);
        setLoja(lj.loja);
        setServices(svcs.services);
        setStaff(stf.staff);
      } catch (err) {
        setErro(friendlyMessage(err));
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  if (loading) {
    return (
      <div className="mx-auto max-w-md space-y-4 px-4 py-8">
        <div className="h-8 w-48 animate-pulse rounded-full bg-stone-200" />
        <div className="h-28 animate-pulse rounded-[20px] bg-stone-200" />
        <div className="h-28 animate-pulse rounded-[20px] bg-stone-200" />
      </div>
    );
  }

  if (erro || !loja) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#faf7f1] px-4 text-stone-900">
        <div className="max-w-md text-center">
          <h1 className="text-2xl font-extrabold">Barbearia não encontrada</h1>
          <p className="mt-2 text-sm text-stone-600">
            Esse endereço não existe ou a barbearia ainda não publicou a página dela.
          </p>
          <a href="/" className="mt-5 inline-flex min-h-12 items-center rounded-2xl bg-emerald-700 px-6 font-bold text-white shadow-md">
            Criar minha barbearia
          </a>
        </div>
      </div>
    );
  }

  const whatsappLink = loja.whatsapp
    ? waMeLink(loja.whatsapp, `Olá! Vim pela página da ${loja.nome} e queria marcar um horário.`)
    : "";
  const marca = loja.marca_facin !== false;
  const pausada = loja.agenda_online_pausada === true;

  return (
    <div className="min-h-dvh bg-[#faf7f1] text-stone-900">
      <div className="mx-auto max-w-md px-4 pb-16 pt-8">
        <header className="mb-6 text-center">
          {marca && <p className="text-xs font-semibold uppercase tracking-[0.2em] text-emerald-700">facin.app</p>}
          <h1 className="mt-1 text-3xl font-extrabold tracking-tight">{loja.nome}</h1>
          {loja.endereco && <p className="mt-1 text-sm text-stone-500">{loja.endereco}</p>}
          {loja.whatsapp && (
            <p className="mt-1 text-sm text-stone-500">WhatsApp {formatPhoneBR(loja.whatsapp)}</p>
          )}
        </header>

        {pausada ? <AgendaPausada temWhatsapp={!!whatsappLink} /> : (
          <a
            href={`/agendar?tenant=${slug}`}
            className="mb-6 flex min-h-14 items-center justify-center rounded-2xl bg-emerald-700 text-lg font-bold text-white shadow-md transition-all active:scale-[0.97]"
          >
            Agendar horário
          </a>
        )}

        {services.length > 0 && (
          <section aria-label="Serviços" className="mb-6">
            <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-stone-500">Serviços e preços</h2>
            <div className="space-y-3">
              {services.map((s) => (
                <div key={s.id} className="flex items-center gap-3 rounded-[20px] bg-white p-4 shadow-sm">
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl text-lg font-bold text-white" style={{ backgroundColor: s.color || "#15803d" }}>
                    {s.name.slice(0, 1)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-base font-semibold">{s.name}</span>
                    <span className="block text-sm text-stone-500">{s.duration} min{s.description ? ` · ${s.description}` : ""}</span>
                  </span>
                  <span className="shrink-0 text-base font-bold text-emerald-700">{formatBRL(s.price)}</span>
                </div>
              ))}
            </div>
          </section>
        )}

        {staff.length > 0 && (
          <section aria-label="Profissionais" className="mb-6">
            <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-stone-500">Quem atende</h2>
            <div className="flex flex-wrap gap-2">
              {staff.map((s) => (
                <span key={s.id} className="flex min-h-12 items-center gap-2 rounded-full bg-white px-4 text-sm font-medium shadow-sm">
                  <span className="flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold text-white" style={{ backgroundColor: s.color || "#15803d" }}>
                    {s.name.slice(0, 1)}
                  </span>
                  {s.name}{s.title ? ` · ${s.title}` : ""}
                </span>
              ))}
            </div>
          </section>
        )}

        <section aria-label="Horários de funcionamento" className="mb-6 rounded-[20px] bg-white p-4 shadow-sm">
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-stone-500">Horários</h2>
          <div className="space-y-1">
            {DIAS.map((dia, i) => {
              const h = loja.horarios[String(i)];
              return (
                <div key={dia} className="flex items-center justify-between text-sm">
                  <span className="text-stone-600">{dia}</span>
                  <span className="font-medium">{h?.aberto ? `${h.inicio} às ${h.fim}` : "Fechado"}</span>
                </div>
              );
            })}
          </div>
        </section>

        {loja.clube_ativo && loja.clube_nome && (
          <section aria-label="Clube de assinaturas" className="mb-6 rounded-[20px] border border-emerald-200 bg-emerald-50/70 p-4 shadow-sm">
            <h2 className="text-base font-bold text-emerald-800">{loja.clube_nome}</h2>
            <p className="mt-1 text-sm text-stone-700">
              {loja.clube_cortes_mes} {loja.clube_cortes_mes === 1 ? "corte" : "cortes"} por mês por {formatBRL(loja.clube_preco)}.
              Pergunte na barbearia para assinar.
            </p>
          </section>
        )}

        {loja.sinal_tipo !== "nenhum" && loja.sinal_valor > 0 && (
          <p className="mb-6 rounded-[20px] bg-white p-4 text-sm text-stone-600 shadow-sm">
            Para confirmar o horário, a barbearia pede um sinal via Pix de{" "}
            {loja.sinal_tipo === "fixo" ? formatBRL(loja.sinal_valor) : `${loja.sinal_valor}% do valor`}.
          </p>
        )}

        {whatsappLink && (
          <a
            href={whatsappLink}
            target="_blank"
            rel="noopener noreferrer"
            className="mb-3 flex min-h-14 items-center justify-center rounded-2xl bg-[#25d366] text-lg font-bold text-white shadow-md transition-all active:scale-[0.97]"
          >
            Falar no WhatsApp
          </a>
        )}
        {!pausada && (
          <a
            href={`/agendar?tenant=${slug}`}
            className="mb-6 flex min-h-14 items-center justify-center rounded-2xl bg-stone-900 text-lg font-bold text-white shadow-md transition-all active:scale-[0.97]"
          >
            Agendar horário
          </a>
        )}

        {marca && (
          <footer className="space-y-1 border-t border-stone-200 pt-5">
            <MarcaFacin />
            <p className="text-center text-xs text-stone-500">
              Tem uma barbearia? <a href="/" className="font-medium text-emerald-700 underline">Crie a sua página grátis</a>
            </p>
          </footer>
        )}
      </div>
    </div>
  );
}
