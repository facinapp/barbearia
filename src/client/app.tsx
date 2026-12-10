import { reportLocation } from "@clawnify/app/client";
import { useEffect, useMemo, useState } from "preact/hooks";
import { AppContext } from "./context";
import { useAppState } from "./hooks/use-app";
import { useRouter } from "./hooks/use-router";
import { Sidebar } from "./components/sidebar";
import { Dashboard } from "./components/dashboard";
import { CalendarView } from "./components/calendar-view";
import { AppointmentList } from "./components/appointment-list";
import { AppointmentDetail } from "./components/appointment-detail";
import { ClientList } from "./components/client-list";
import { ClientDetail } from "./components/client-detail";
import { StaffList } from "./components/staff-list";
import { ServiceList } from "./components/service-list";
import { MessagesView } from "./components/messages-view";
import { SettingsView } from "./components/settings-view";
import { LoginView } from "./components/login-view";
import { ErrorBanner } from "./components/error-banner";
import { ownerStatus, ownerMe, getOwnerToken, type OwnerStatus } from "./lib/auth";
import { api, setOwnerToken, setTenantSlug } from "./api";

/**
 * Guarda de rota do painel: sem PIN configurado, a primeira tela é
 * "Criar PIN de acesso"; com PIN, sem token válido, é o login. O painel
 * (e o carregamento de dados) só monta com o token conferido.
 * A /agendar é outra superfície (main.tsx) e nunca passa por aqui.
 */
type AuthState = "checking" | "setup" | "login" | "ok";

function Painel() {
  const isAgent = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    return params.has("agent") || params.get("mode") === "agent";
  }, []);

  useEffect(() => {
    if (isAgent) {
      document.documentElement.setAttribute("data-agent", "");
    }
  }, [isAgent]);

  const { view, id, navigate } = useRouter();
  const appState = useAppState(isAgent, navigate);
  useEffect(() => { reportLocation(window.location.pathname + window.location.search); }, [view, id]);

  useEffect(() => {
    if (view === "appointments" && id) {
      appState.selectAppointment(parseInt(id, 10));
    } else if (view === "clients" && id) {
      appState.selectClient(parseInt(id, 10));
    }
  }, [view, id]); // eslint-disable-line react-hooks/exhaustive-deps

  const renderMain = () => {
    if (view === "appointments" && id) {
      if (appState.selectedAppointment && String(appState.selectedAppointment.id) === id) {
        return <AppointmentDetail />;
      }
      return (
        <div className="flex h-full items-center justify-center text-muted-foreground">
          Abrindo agendamento...
        </div>
      );
    }
    if (view === "clients" && id) {
      if (appState.selectedClient && String(appState.selectedClient.id) === id) {
        return <ClientDetail />;
      }
      return (
        <div className="flex h-full items-center justify-center text-muted-foreground">
          Abrindo cliente...
        </div>
      );
    }
    switch (view) {
      case "calendar": return <CalendarView />;
      case "appointments": return <AppointmentList />;
      case "clients": return <ClientList />;
      case "staff": return <StaffList />;
      case "services": return <ServiceList />;
      case "messages": return <MessagesView />;
      case "settings": return <SettingsView />;
      default: return <Dashboard />;
    }
  };

  return (
    <AppContext.Provider value={appState}>
      <div className="flex h-dvh flex-col overflow-hidden md:flex-row">
        <Sidebar currentView={view} />
        <main className="min-h-0 min-w-0 flex-1 overflow-auto bg-background">
          {appState.loading ? (
            <div className="flex h-full items-center justify-center text-muted-foreground">Carregando...</div>
          ) : (
            renderMain()
          )}
        </main>
      </div>
      <ErrorBanner />
    </AppContext.Provider>
  );
}

export function App() {
  const { view, navigate } = useRouter();
  const [auth, setAuth] = useState<AuthState>("checking");
  const [status, setStatus] = useState<OwnerStatus>({ configurado: false, fonte: null });

  useEffect(() => {
    (async () => {
      // Cloudflare Access (plano A do Google): se o navegador passou pelo
      // Access, o Worker troca o JWT do Access pelo token do app. Sem
      // Access configurado, a rota devolve 503 e nada muda.
      try {
        const exchanged = await api<{ token?: string; tenant?: string }>("POST", "/api/auth/access/token", {});
        if (exchanged.token && exchanged.tenant) {
          setOwnerToken(exchanged.token);
          setTenantSlug(exchanged.tenant);
          setAuth("ok");
          return;
        }
      } catch { /* sem Access — segue para o PIN / login por conta */ }
      try {
        // Token válido primeiro: conta criada por e-mail/Google já chega
        // em /painel?tenant=... com o JWT — se checarmos pin===false antes,
        // a sessão é jogada de volta para a landing.
        if (getOwnerToken() && (await ownerMe())) {
          setAuth("ok");
          return;
        }
        const st = await ownerStatus();
        setStatus(st);
        if (!st.configurado) {
          setAuth("setup");
          return;
        }
        // Conta de e-mail/Google/Access sem token: o login é na landing.
        if (st.pin === false) {
          window.location.href = "/";
          return;
        }
        setAuth("login");
      } catch {
        // Sem conseguir falar com o servidor, mostra o login — ele explica.
        setAuth("login");
      }
    })();
  }, []);

  useEffect(() => {
    if (auth === "ok" && view === "login") navigate("/painel");
  }, [auth, view]); // eslint-disable-line react-hooks/exhaustive-deps

  if (auth === "checking") {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#faf7f1] text-stone-500">
        Carregando...
      </div>
    );
  }

  if (auth !== "ok") {
    return <LoginView status={status} onSuccess={() => { setAuth("ok"); navigate("/painel"); }} />;
  }

  return <Painel />;
}
