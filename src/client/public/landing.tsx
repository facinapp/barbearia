/**
 * Landing + login — a porta de entrada do subdomínio (fase 3, correção 3).
 *
 * O que é, para quem, como funciona em 3 passos, o slogan e "Teste grátis"
 * sem preço inventado. Login do dono da barbearia em três caminhos:
 *   1. Google via Cloudflare Access (plano A) — link para o painel; o
 *      Access cuida do login quando estiver ligado no dashboard.
 *   2. Google Identity Services (plano B) — botão "Entrar com Google".
 *   3. E-mail/senha — entrar ou criar a conta da barbearia.
 * Sem GOOGLE_CLIENT_ID, o botão do Google fica desabilitado com aviso; o
 * e-mail/senha funciona sozinho. O login por PIN da fase 2 continua no
 * painel do tenant piloto (/painel).
 */
import { useEffect, useRef, useState } from "preact/hooks";
import { api, setOwnerToken, setTenantSlug } from "../api";
import { formatPhoneBR } from "../../shared/format";
import type { AuthConfig } from "../types";

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (opts: { client_id: string; callback: (res: { credential: string }) => void }) => void;
          renderButton: (el: HTMLElement, opts: Record<string, unknown>) => void;
        };
      };
    };
  }
}

const SLOGAN = "Seu negócio crescendo sem complicação. Mais dinheiro no bolso. Simples, barato e no celular.";

export function Landing() {
  const [config, setConfig] = useState<AuthConfig | null>(null);
  const [modo, setModo] = useState<"entrar" | "criar">("entrar");
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [nomeDono, setNomeDono] = useState("");
  const [nomeBarbearia, setNomeBarbearia] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [sucessoCadastro, setSucessoCadastro] = useState<{ tenant: string; nome: string } | null>(null);
  const [googleCadastro, setGoogleCadastro] = useState<{ id_token: string; email: string; nome: string } | null>(null);
  const googleBtnRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api<AuthConfig>("GET", "/api/public/auth-config")
      .then(setConfig)
      .catch(() => setConfig({ google_enabled: false, access_enabled: false, email_enabled: true }));
  }, []);

  // Google Identity Services (plano B): carrega o script só quando ligado.
  useEffect(() => {
    if (!config?.google_enabled || !config.google_client_id || !googleBtnRef.current) return;
    if (window.google?.accounts?.id) {
      initGoogle(config.google_client_id);
      return;
    }
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.onload = () => initGoogle(config.google_client_id!);
    document.head.appendChild(script);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config?.google_enabled]);

  function initGoogle(clientId: string) {
    if (!window.google?.accounts?.id || !googleBtnRef.current) return;
    window.google.accounts.id.initialize({
      client_id: clientId,
      callback: (res) => void entrarComGoogle(res.credential),
    });
    window.google.accounts.id.renderButton(googleBtnRef.current, {
      theme: "outline", size: "large", width: 320, text: "continue_with",
    });
  }

  async function entrarNoPainel(token: string, tenant: string) {
    setOwnerToken(token);
    setTenantSlug(tenant);
    window.location.href = `/painel?tenant=${tenant}`;
  }

  async function entrarComGoogle(idToken: string) {
    setCarregando(true);
    setErro(null);
    try {
      const data = await api<{ token?: string; tenant?: string; precisa_cadastro?: boolean; email?: string; nome?: string }>(
        "POST", "/api/auth/google", { id_token: idToken },
      );
      if (data.token && data.tenant) {
        await entrarNoPainel(data.token, data.tenant);
        return;
      }
      if (data.precisa_cadastro) {
        setGoogleCadastro({ id_token: idToken, email: data.email ?? "", nome: data.nome ?? "" });
        setNomeBarbearia("");
        setOk("Conta Google confirmada — só falta o nome da sua barbearia para criar a conta.");
        return;
      }
      setErro("Não consegui entrar com o Google — tente de novo.");
    } catch (err) {
      setErro((err as Error).message);
    } finally {
      setCarregando(false);
    }
  }

  async function confirmarGoogleCadastro() {
    if (!googleCadastro) return;
    if (nomeBarbearia.trim().length < 2) { setErro("Informe o nome da sua barbearia."); return; }
    setCarregando(true);
    setErro(null);
    try {
      const data = await api<{ token: string; tenant: string }>("POST", "/api/auth/google/cadastro", {
        id_token: googleCadastro.id_token, nome_barbearia: nomeBarbearia.trim(), whatsapp,
      });
      await entrarNoPainel(data.token, data.tenant);
    } catch (err) {
      setErro((err as Error).message);
    } finally {
      setCarregando(false);
    }
  }

  async function enviarEmail() {
    if (!email.includes("@") || senha.length < 8) {
      setErro("Informe um e-mail válido e uma senha com pelo menos 8 caracteres.");
      return;
    }
    setCarregando(true);
    setErro(null);
    setOk(null);
    try {
      if (modo === "entrar") {
        const data = await api<{ token: string; tenant: string }>("POST", "/api/auth/login", { email, senha });
        await entrarNoPainel(data.token, data.tenant);
      } else {
        if (nomeBarbearia.trim().length < 2 || nomeDono.trim().length < 2) {
          setErro("Informe o nome da barbearia e o seu nome.");
          setCarregando(false);
          return;
        }
        const data = await api<{ token: string; tenant: string }>("POST", "/api/auth/cadastro", {
          nome_barbearia: nomeBarbearia.trim(), nome_dono: nomeDono.trim(),
          email, senha, whatsapp,
        });
        setOwnerToken(data.token);
        setTenantSlug(data.tenant);
        setSucessoCadastro({ tenant: data.tenant, nome: nomeBarbearia.trim() });
        setOk(`Conta criada! Sua página pública é /p/${data.tenant}. Abrindo o painel...`);
        window.setTimeout(() => {
          window.location.href = `/painel?tenant=${data.tenant}`;
        }, 1200);
      }
    } catch (err) {
      const msg = (err as Error).message;
      setErro(msg === "Failed to fetch" || msg.startsWith("Erro do servidor")
        ? "Não consegui falar com o servidor. Confira a conexão e tente de novo."
        : msg);
    } finally {
      setCarregando(false);
    }
  }

  return (
    <div className="min-h-dvh bg-[#faf7f1] text-stone-900">
      <div className="mx-auto max-w-2xl px-4 pb-16 pt-10">
        <header className="text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.25em] text-emerald-700">facin.app</p>
          <h1 className="mt-3 text-4xl font-extrabold leading-tight tracking-tight">
            {SLOGAN}
          </h1>
          <p className="mx-auto mt-3 max-w-lg text-base text-stone-600">
            A agenda da sua barbearia no celular do cliente: ele marca o horário sozinho,
            você confirma no WhatsApp e o caixa do dia se fecha em segundos.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
            <a href="#criar-conta" className="inline-flex min-h-14 items-center rounded-2xl bg-emerald-700 px-6 text-lg font-bold text-white shadow-md transition-all active:scale-[0.97]">
              Começar grátis
            </a>
            <a href="/p/default" className="inline-flex min-h-14 items-center rounded-2xl bg-white px-6 text-lg font-semibold shadow-sm transition-all active:scale-[0.97]">
              Ver uma barbearia
            </a>
          </div>
          <p className="mt-2 text-xs text-stone-500">Teste grátis — sem cartão. O preço será definido e avisado antes de qualquer cobrança.</p>
        </header>

        <section aria-label="Para quem" className="mt-10 grid gap-3 sm:grid-cols-3">
          {[
            { t: "Para o dono", d: "Agenda, clientes, caixa do dia e comissões — tudo no celular, sem planilha." },
            { t: "Para o cliente", d: "Marca o horário em 3 toques, sem baixar aplicativo e sem cadastro." },
            { t: "Para a barbearia", d: "Lembrete no WhatsApp, sinal via Pix e clube de assinaturas para o cliente voltar." },
          ].map((c) => (
            <div key={c.t} className="rounded-[20px] bg-white p-4 shadow-sm">
              <p className="font-bold">{c.t}</p>
              <p className="mt-1 text-sm text-stone-600">{c.d}</p>
            </div>
          ))}
        </section>

        <section aria-label="Como funciona" className="mt-6 rounded-[20px] bg-white p-5 shadow-sm">
          <h2 className="text-lg font-bold">Como funciona</h2>
          <ol className="mt-3 space-y-3">
            {[
              "Você cria a conta da sua barbearia e ganha sua página pública (ex.: /p/sua-barbearia).",
              "O cliente abre a sua página, escolhe o serviço e o horário — e pronto, sem aplicativo.",
              "Você confirma no WhatsApp com 1 toque, recebe o sinal via Pix e fecha o caixa do dia.",
            ].map((passo, i) => (
              <li key={i} className="flex gap-3 text-sm">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-700 text-sm font-bold text-white">{i + 1}</span>
                <span className="pt-1 text-stone-700">{passo}</span>
              </li>
            ))}
          </ol>
        </section>

        <section id="criar-conta" aria-label="Entrar ou criar conta" className="mt-6 rounded-[20px] bg-white p-5 shadow-sm">
          <h2 className="text-lg font-bold">{googleCadastro ? "Quase lá — sua barbearia" : modo === "entrar" ? "Entrar no painel" : "Criar a conta da barbearia"}</h2>
          <p className="mt-1 text-sm text-stone-500">
            {googleCadastro
              ? `Conta Google ${googleCadastro.email} confirmada.`
              : "Entre com e-mail e senha para abrir o painel da sua barbearia."}
          </p>

          {erro && (
            <div role="alert" className="mt-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{erro}</div>
          )}
          {ok && (
            <div role="status" className="mt-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{ok}</div>
          )}

          {config?.access_enabled && (
            <a href="/painel" className="mt-4 flex min-h-14 items-center justify-center gap-2 rounded-2xl bg-white text-base font-bold shadow-sm ring-1 ring-stone-200 transition-all active:scale-[0.97]">
              Entrar com Google
            </a>
          )}

          {config?.google_enabled && (
            <div ref={googleBtnRef} className="mt-3 flex justify-center" />
          )}

          <div className="my-4 flex items-center gap-3 text-xs text-stone-400">
            <span className="h-px flex-1 bg-stone-200" />
            {(config?.access_enabled || config?.google_enabled) ? "ou com e-mail e senha" : "Entre com e-mail e senha"}
            <span className="h-px flex-1 bg-stone-200" />
          </div>

          {sucessoCadastro ? (
            <div className="mt-4 space-y-3 text-center">
              <p className="text-base font-semibold text-emerald-800">Barbearia pronta</p>
              <p className="text-sm text-stone-600">
                {sucessoCadastro.nome} · página pública{" "}
                <a className="font-medium text-emerald-700 underline" href={`/p/${sucessoCadastro.tenant}`}>
                  /p/{sucessoCadastro.tenant}
                </a>
              </p>
              <a
                href={`/painel?tenant=${sucessoCadastro.tenant}`}
                className="flex min-h-14 items-center justify-center rounded-2xl bg-emerald-700 text-lg font-bold text-white shadow-md"
              >
                Ir para o painel
              </a>
            </div>
          ) : googleCadastro ? (
            <div className="space-y-3">
              <label className="block text-sm font-semibold" htmlFor="lg-nome-barbearia">Nome da barbearia</label>
              <input
                id="lg-nome-barbearia" value={nomeBarbearia}
                onInput={(e) => setNomeBarbearia((e.target as HTMLInputElement).value)}
                placeholder="Ex.: Barbearia do Carlos"
                className="min-h-12 w-full rounded-2xl border border-stone-200 bg-white px-4 text-base shadow-sm outline-none focus:ring-2 focus:ring-emerald-600"
              />
              <label className="block text-sm font-semibold" htmlFor="lg-whatsapp">WhatsApp da barbearia (opcional)</label>
              <input
                id="lg-whatsapp" value={whatsapp} inputMode="tel"
                onInput={(e) => setWhatsapp(formatPhoneBR((e.target as HTMLInputElement).value))}
                placeholder="(11) 99999-9999"
                className="min-h-12 w-full rounded-2xl border border-stone-200 bg-white px-4 text-base shadow-sm outline-none focus:ring-2 focus:ring-emerald-600"
              />
              <button onClick={confirmarGoogleCadastro} disabled={carregando} className="min-h-14 w-full rounded-2xl bg-emerald-700 text-lg font-bold text-white shadow-md transition-all active:scale-[0.97] disabled:opacity-40">
                {carregando ? "Criando..." : "Criar minha barbearia"}
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex gap-2">
                <button onClick={() => { setModo("entrar"); setErro(null); }} className={`min-h-11 flex-1 rounded-full text-sm font-semibold transition-all active:scale-95 ${modo === "entrar" ? "bg-emerald-700 text-white" : "bg-stone-100"}`}>Já tenho conta</button>
                <button onClick={() => { setModo("criar"); setErro(null); }} className={`min-h-11 flex-1 rounded-full text-sm font-semibold transition-all active:scale-95 ${modo === "criar" ? "bg-emerald-700 text-white" : "bg-stone-100"}`}>Criar conta grátis</button>
              </div>
              {modo === "criar" && (
                <>
                  <label className="block text-sm font-semibold" htmlFor="lg-nome-barbearia">Nome da barbearia</label>
                  <input
                    id="lg-nome-barbearia" value={nomeBarbearia}
                    onInput={(e) => setNomeBarbearia((e.target as HTMLInputElement).value)}
                    placeholder="Ex.: Barbearia do Carlos"
                    className="min-h-12 w-full rounded-2xl border border-stone-200 bg-white px-4 text-base shadow-sm outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                  <label className="block text-sm font-semibold" htmlFor="lg-nome-dono">Seu nome</label>
                  <input
                    id="lg-nome-dono" value={nomeDono}
                    onInput={(e) => setNomeDono((e.target as HTMLInputElement).value)}
                    placeholder="Ex.: Carlos Silva"
                    className="min-h-12 w-full rounded-2xl border border-stone-200 bg-white px-4 text-base shadow-sm outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                  <label className="block text-sm font-semibold" htmlFor="lg-whatsapp">WhatsApp da barbearia (opcional)</label>
                  <input
                    id="lg-whatsapp" value={whatsapp} inputMode="tel"
                    onInput={(e) => setWhatsapp(formatPhoneBR((e.target as HTMLInputElement).value))}
                    placeholder="(11) 99999-9999"
                    className="min-h-12 w-full rounded-2xl border border-stone-200 bg-white px-4 text-base shadow-sm outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </>
              )}
              <label className="block text-sm font-semibold" htmlFor="lg-email">E-mail</label>
              <input
                id="lg-email" type="email" value={email} autoComplete="email"
                onInput={(e) => setEmail((e.target as HTMLInputElement).value)}
                placeholder="voce@barbearia.com"
                className="min-h-12 w-full rounded-2xl border border-stone-200 bg-white px-4 text-base shadow-sm outline-none focus:ring-2 focus:ring-emerald-600"
              />
              <label className="block text-sm font-semibold" htmlFor="lg-senha">Senha (mínimo 8 caracteres)</label>
              <input
                id="lg-senha" type="password" value={senha} autoComplete={modo === "criar" ? "new-password" : "current-password"}
                onInput={(e) => setSenha((e.target as HTMLInputElement).value)}
                placeholder="••••••••"
                className="min-h-12 w-full rounded-2xl border border-stone-200 bg-white px-4 text-base shadow-sm outline-none focus:ring-2 focus:ring-emerald-600"
              />
              <button onClick={enviarEmail} disabled={carregando} className="min-h-14 w-full rounded-2xl bg-emerald-700 text-lg font-bold text-white shadow-md transition-all active:scale-[0.97] disabled:opacity-40">
                {carregando ? "Aguarde..." : modo === "entrar" ? "Entrar no painel" : "Criar minha barbearia grátis"}
              </button>
              <p className="text-center text-xs text-stone-500">
                É da barbearia piloto e entra com PIN? <a href="/painel" className="font-medium text-emerald-700 underline">Abrir o painel</a>
              </p>
            </div>
          )}
        </section>

        <footer className="mt-8 text-center text-xs text-stone-500">
          facin.app — feito para barbearias. Sem aplicativo para o cliente, sem complicação para o dono.
        </footer>
      </div>
    </div>
  );
}
