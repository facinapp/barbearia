import { useEffect, useState } from "preact/hooks";
import { paginaDaLoja } from "../../shared/rotas";
import { useApp } from "../context";
import { api, getTenantSlug } from "../api";
import { formatBRL } from "../../shared/format";
import { formatLongDateBusiness } from "../../shared/business-time";
import { statusLabel } from "@/lib/status-labels";
import { CalendarDays, Users, Clock, DollarSign, Wallet } from "lucide-preact";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { today } from "@/lib/dates";
import { EmptyState, StateError } from "./page-states";
import { friendlyMessage } from "../lib/friendly-message";
import { PlanoResumoCard } from "./plano-view";

interface CaixaDoDia {
  data: string;
  quantidade: number;
  valor_concluido: number;
  por_status: { status: string; quantidade: number }[];
  por_forma_pagamento: { forma_pagamento: string; quantidade: number; valor: number }[];
  comissoes: { staff_id: number; staff_name: string; comissao: number }[];
  vendas_hoje?: { quantidade: number; valor: number };
  proximos: { id: number; start_time: string; client_name: string; staff_name: string; total_price: number }[];
}

const ROTULO_FORMA: Record<string, string> = {
  pix: "Pix",
  dinheiro: "Dinheiro",
  cartao: "Cartão",
};

export function Dashboard() {
  const { stats, navigate, calendarAppointments, lembretes, settings, plano } = useApp();
  // Carência e pausa sobem para o topo; uso tranquilo fica depois do caixa.
  const planoEmDestaque = plano?.estado === "carencia" || plano?.estado === "pausado";
  const [caixa, setCaixa] = useState<CaixaDoDia | null>(null);
  const [caixaLoading, setCaixaLoading] = useState(true);
  const [caixaError, setCaixaError] = useState<string | null>(null);

  const loadCaixa = () => {
    setCaixaLoading(true);
    setCaixaError(null);
    api<CaixaDoDia>("GET", "/api/caixa-do-dia")
      .then((data) => {
        setCaixa(data);
        setCaixaLoading(false);
      })
      .catch((err) => {
        setCaixa(null);
        setCaixaError(friendlyMessage(err));
        setCaixaLoading(false);
      });
  };

  useEffect(() => {
    loadCaixa();
  }, []);

  const confirmarHoje = lembretes?.confirmar_hoje.length ?? 0;
  const todayStr = today();
  const todayAppointments = calendarAppointments
    .filter((a) => a.scheduled_date === todayStr)
    .sort((a, b) => a.start_time.localeCompare(b.start_time));

  const publicSlug = getTenantSlug() || "default";
  const publicName = settings?.nome || "sua barbearia";
  const dataExtenso = formatLongDateBusiness();

  const statCards = [
    { label: "Agendamentos de hoje", value: stats.today_appointments, icon: CalendarDays, color: "text-emerald-700 bg-emerald-50", onClick: () => navigate("/calendar") },
    { label: "Próximos", value: stats.upcoming_appointments, icon: Clock, color: "text-blue-600 bg-blue-50", onClick: () => navigate("/appointments") },
    { label: "Clientes", value: stats.clients, icon: Users, color: "text-emerald-600 bg-emerald-50", onClick: () => navigate("/clients") },
    { label: "Valor concluído", value: formatBRL(stats.revenue), icon: DollarSign, color: "text-amber-600 bg-amber-50" },
  ];

  return (
    <div className="space-y-6 overflow-x-hidden p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight">Painel</h1>
          <p className="mt-0.5 text-sm text-muted-foreground first-letter:uppercase">{dataExtenso}</p>
        </div>
        <Button className="min-h-12" onClick={() => window.open(publicSlug === "default" ? "/agendar" : paginaDaLoja(publicSlug), "_blank")} title={publicName}>
          Ver página pública
        </Button>
      </div>

      {planoEmDestaque && <PlanoResumoCard />}

      {confirmarHoje > 0 && (
        <Card className="border-emerald-200 bg-emerald-50/60">
          <CardContent className="flex flex-wrap items-center gap-4 p-5">
            <div>
              <p className="font-bold text-emerald-800">
                {confirmarHoje} {confirmarHoje === 1 ? "agendamento" : "agendamentos"} para confirmar hoje no WhatsApp
              </p>
              <p className="text-sm text-muted-foreground">
                Toque e o WhatsApp abre no seu celular, com a mensagem pronta. Nada é enviado sozinho.
              </p>
            </div>
            <Button className="ml-auto min-h-12" onClick={() => navigate("/messages")}>Confirmar no WhatsApp</Button>
          </CardContent>
        </Card>
      )}

      {caixaLoading && (
        <div className="h-28 animate-pulse rounded-2xl bg-muted" aria-busy="true" aria-label="Carregando caixa" />
      )}
      {caixaError && !caixaLoading && (
        <StateError message={caixaError} onRetry={loadCaixa} />
      )}
      {caixa && !caixaLoading && (
        <Card className="border-emerald-200 bg-emerald-50/60">
          <CardContent className="flex flex-wrap items-center gap-6 p-5">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-700 text-white">
              <Wallet className="h-6 w-6" />
            </div>
            <div>
              <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Caixa de hoje</div>
              <div className="text-3xl font-extrabold tracking-tight text-emerald-800">{formatBRL(caixa.valor_concluido)}</div>
              <div className="text-sm text-muted-foreground">
                {caixa.quantidade} agendamento{caixa.quantidade === 1 ? "" : "s"} hoje
                {caixa.proximos.length > 0 && (
                  <> · próximo às {caixa.proximos[0].start_time}: {caixa.proximos[0].client_name}</>
                )}
              </div>
            </div>
            <div className="ml-auto flex flex-wrap gap-2">
              {caixa.por_status.map((s) => (
                <span key={s.status} className="rounded-full bg-white px-3 py-1 text-xs font-medium shadow-sm">
                  {statusLabel(s.status)}: {s.quantidade}
                </span>
              ))}
              {(caixa.por_forma_pagamento ?? []).map((f) => (
                <span key={f.forma_pagamento} className="rounded-full bg-emerald-700 px-3 py-1 text-xs font-medium text-white shadow-sm">
                  {ROTULO_FORMA[f.forma_pagamento] ?? f.forma_pagamento}: {formatBRL(f.valor)}
                </span>
              ))}
            </div>
          </CardContent>
          {(caixa.comissoes ?? []).length > 0 && (
            <CardContent className="border-t border-emerald-100 px-5 py-3">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Comissões de hoje</p>
              <div className="mt-1 flex flex-wrap gap-x-5 gap-y-1">
                {caixa.comissoes.map((c) => (
                  <span key={c.staff_id} className="text-sm">
                    {c.staff_name}: <strong className="text-emerald-800">{formatBRL(c.comissao)}</strong>
                  </span>
                ))}
              </div>
            </CardContent>
          )}
          {caixa.vendas_hoje && caixa.vendas_hoje.quantidade > 0 && (
            <CardContent className="border-t border-emerald-100 px-5 py-3">
              <p className="text-sm">
                Produtos vendidos hoje: <strong className="text-emerald-800">{formatBRL(caixa.vendas_hoje.valor)}</strong>
                {" "}({caixa.vendas_hoje.quantidade} {caixa.vendas_hoje.quantidade === 1 ? "item" : "itens"})
              </p>
            </CardContent>
          )}
        </Card>
      )}

      {!planoEmDestaque && <PlanoResumoCard />}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
        {statCards.map((stat) => (
          <Card
            key={stat.label}
            className={stat.onClick ? "cursor-pointer transition-shadow hover:shadow-md" : ""}
            onClick={stat.onClick}
          >
            <CardContent className="flex items-center gap-3 p-4">
              <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${stat.color}`}>
                <stat.icon className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="truncate text-xl font-bold">{stat.value}</div>
                <div className="text-xs text-muted-foreground">{stat.label}</div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
          <CardTitle className="text-lg">Agenda de hoje</CardTitle>
          <Button variant="outline" onClick={() => navigate("/calendar")}>Ver agenda</Button>
        </CardHeader>
        <CardContent>
          {todayAppointments.length === 0 ? (
            <EmptyState
              title="Nenhum horário marcado para hoje"
              description="Abra a agenda ou crie um agendamento para preencher o dia."
              action={
                <>
                  <Button variant="outline" onClick={() => navigate("/calendar")}>Abrir agenda</Button>
                  <Button onClick={() => navigate("/appointments")}>Novo agendamento</Button>
                </>
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-20">Hora</TableHead>
                    <TableHead>Cliente</TableHead>
                    <TableHead className="w-36">Profissional</TableHead>
                    <TableHead className="w-24 text-right">Valor</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {todayAppointments.map((apt) => (
                    <TableRow key={apt.id} className="cursor-pointer" onClick={() => navigate(`/appointments/${apt.id}`)}>
                      <TableCell className="font-medium">{apt.start_time}</TableCell>
                      <TableCell>{apt.client_name}</TableCell>
                      <TableCell>
                        <span className="flex items-center gap-2">
                          {apt.staff_name && (
                            <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ backgroundColor: apt.staff_color || "#15803d" }} />
                          )}
                          {apt.staff_name || "–"}
                        </span>
                      </TableCell>
                      <TableCell className="text-right">{formatBRL(apt.total_price)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
