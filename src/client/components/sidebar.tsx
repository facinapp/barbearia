import { AppNav } from "@clawnify/app/client";
import { useEffect, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { useApp } from "../context";
import { Scissors, Menu, LayoutDashboard, CalendarDays, Clock, Users, UserCog, Sparkles, MessageCircle, Settings, LogOut, Gauge } from "lucide-preact";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";
import type { View } from "../types";

const navItems: { view: View; path: string; label: string; icon: typeof LayoutDashboard }[] = [
  { view: "dashboard", path: "/painel", label: "Painel", icon: LayoutDashboard },
  { view: "calendar", path: "/calendar", label: "Agenda", icon: CalendarDays },
  { view: "appointments", path: "/appointments", label: "Agendamentos", icon: Clock },
  { view: "clients", path: "/clients", label: "Clientes", icon: Users },
  { view: "staff", path: "/staff", label: "Profissionais", icon: UserCog },
  { view: "services", path: "/services", label: "Serviços", icon: Sparkles },
  { view: "messages", path: "/messages", label: "Mensagens", icon: MessageCircle },
  { view: "settings", path: "/settings", label: "Configurações", icon: Settings },
  { view: "plano", path: "/plano", label: "Plano", icon: Gauge },
];

function SidebarContent({ currentView, onNavigate, card }: { currentView: View; onNavigate?: () => void; card?: ComponentChildren }) {
  const { navigate, stats, logout, plano } = useApp();
  const avisoPlano = plano?.estado === "carencia" || plano?.estado === "pausado";

  return (
    <div className="flex h-full min-h-0 flex-col bg-sidebar">
      <div className="flex items-center gap-2 px-4 py-5">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
          <Scissors className="h-4 w-4" />
        </div>
        <span className="text-base font-semibold text-sidebar-foreground">facin.app</span>
      </div>
      <Separator />
      <nav aria-label="Navegação principal" className="min-h-0 flex-1 space-y-1 overflow-y-auto px-2 py-3">
        <p className="mb-2 px-3 text-xs font-medium uppercase tracking-wider text-muted-foreground">Menu</p>
        {navItems.map((item) => (
          <button
            key={item.view}
            className={cn(
              "flex min-h-12 w-full items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              currentView === item.view
                ? "bg-sidebar-accent text-sidebar-accent-foreground"
                : "text-sidebar-foreground/70 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground"
            )}
            aria-current={currentView === item.view ? "page" : undefined}
            onClick={() => { navigate(item.path); onNavigate?.(); }}
          >
            <item.icon className="h-4 w-4" />
            <span className="flex-1 text-left">{item.label}</span>
            {item.view === "appointments" && stats.appointments > 0 && (
              <Badge variant="secondary" className="h-5 px-1.5 text-xs">{stats.appointments}</Badge>
            )}
            {item.view === "clients" && stats.clients > 0 && (
              <Badge variant="secondary" className="h-5 px-1.5 text-xs">{stats.clients}</Badge>
            )}
            {item.view === "plano" && avisoPlano && (
              <span className="h-2.5 w-2.5 rounded-full bg-amber-500" aria-label="O plano pede atenção" />
            )}

          </button>
        ))}
      </nav>
      {card && <div className="px-2 pb-2">{card}</div>}
      <Separator />
      <button
        onClick={() => { logout(); onNavigate?.(); }}
        className="mx-2 mt-2 flex min-h-12 items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-sidebar-foreground/70 transition-colors hover:bg-sidebar-accent/50 hover:text-sidebar-foreground"
      >
        <LogOut className="h-4 w-4" />
        <span className="flex-1 text-left">Sair</span>
      </button>
      <div className="flex items-center justify-around px-4 py-4">
        <div className="text-center">
          <div className="text-lg font-bold text-sidebar-foreground">{stats.today_appointments}</div>
          <div className="text-xs text-muted-foreground">Hoje</div>
        </div>
        <div className="text-center">
          <div className="text-lg font-bold text-sidebar-foreground">{stats.upcoming_appointments}</div>
          <div className="text-xs text-muted-foreground">Próximos</div>
        </div>
      </div>
    </div>
  );
}

export function Sidebar({ currentView }: { currentView: View }) {
  const [open, setOpen] = useState(false);
  const { navigate, stats } = useApp();

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 768px)");
    const closeOnDesktop = () => { if (desktop.matches) setOpen(false); };
    const closeOnHistory = () => setOpen(false);
    desktop.addEventListener("change", closeOnDesktop);
    window.addEventListener("popstate", closeOnHistory);
    return () => {
      desktop.removeEventListener("change", closeOnDesktop);
      window.removeEventListener("popstate", closeOnHistory);
    };
  }, []);

  // One <AppNav>: inside Clawnify the dashboard draws this navigation, and
  // anywhere else the salon's own sidebar below is drawn from it.
  const icons = ["home", "calendar-days", "clock", "users", "users", "sparkles", "message-circle", "settings", "gauge"];
  return <AppNav title="facin.app" icon="calendar-days" active={currentView}
    groups={[{ items: navItems.map((item, index) => ({
      id: item.view, label: item.label, href: item.path, icon: icons[index],
      home: item.view === "dashboard",
      count: item.view === "appointments" ? stats.appointments || undefined
        : item.view === "clients" ? stats.clients || undefined : undefined,
    })) }]}
    onNavigate={(item) => navigate(item.href || "/")}
    standalone={(nav) => (
    <>
      <aside className="hidden w-60 shrink-0 border-r md:block">
        <SidebarContent currentView={currentView} card={nav.card} />
      </aside>
      <header className="flex shrink-0 items-center justify-between gap-3 border-b bg-sidebar px-4 py-2 md:hidden">
        <span className="flex items-center gap-2 text-sm font-semibold">
          <Scissors className="h-4 w-4 text-primary" />
          facin.app
        </span>
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger asChild>
            <Button variant="outline" className="min-h-12" aria-label="Abrir menu de navegação">
              <Menu className="h-4 w-4" />
              Menu
            </Button>
          </DialogTrigger>
          <DialogContent aria-describedby={undefined} className="left-0 top-0 flex h-dvh w-80 max-w-[calc(100%-2rem)] translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none border-0 p-0 sm:rounded-none [&>button]:flex [&>button]:h-11 [&>button]:w-11 [&>button]:items-center [&>button]:justify-center [&>button]:right-2 [&>button]:top-3">
            <DialogTitle className="sr-only">Menu de navegação</DialogTitle>
            <SidebarContent currentView={currentView} onNavigate={() => setOpen(false)} />
          </DialogContent>
        </Dialog>
      </header>
    </>
    )} />;
}
