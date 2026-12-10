import { useEffect, useState } from "preact/hooks";
import { useApp } from "../context";
import { api, getTenantSlug } from "../api";
import { formatBRL } from "../../shared/format";
import { statusLabel } from "@/lib/status-labels";
import { CalendarDays, Users, Clock, DollarSign, Wallet } from "lucide-preact";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { today } from "@/lib/dates";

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
  const { stats, navigate, calendarAppointments, lembretes, settings } = useApp();
  const [caixa, setCaixa] = useState<CaixaDoDia | null>(null);

  useEffect(() => {
    api<CaixaDoDia>("GET", "/api/caixa-do-dia").then(setCaixa).catch(() => setCaixa(null));
  }, []);

  const confirmarHoje = lembretes?.confirmar_hoje.length ?? 0;
  const todayStr = today();
  const todayAppointments = calendarAppointments
    .filter((a) => a.scheduled_date === todayStr)
    .sort((a, b) => a.start_time.localeCompare(b.start_time));

  const publicSlug = getTenantSlug() || "default";
  const publicName = settings?.nome || "sua barbearia";

  const statCards = [
    { label: "Agendamentos de hoje", value: stats.today_appointments, icon: CalendarDays, color: "text-emerald-700 bg-emerald-50", onClick: () => navigate("/calendar") },
    { label: "Próximos", value: stats.upcoming_appointments, icon: Clock, color: "text-blue-600 bg-blue-50", onClick: () => navigate("/appointments") },
    { label: "Clientes", value: stats.clients, icon: Users, color: "text-emerald-600 bg-emerald-50", onClick: () => navigate("/clients") },
    { label: "Valor concluído", value: formatBRL(stats.revenue), icon: DollarSign, color: "text-amber-600 bg-amber-50" },
  ];

  return (
    <div className="space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight">Painel — Hoje</h1>
        <Button onClick={() => window.open(`/p/${publicSlug}`, "_blank")} title={publicName}>
          Ver página pública
        </Button>
      </div>

      {confirmarHoje > 0 && (
        <Card className="border-emerald-200 bg-emerald-50/60">
          <CardContent className="flex flex-wrap items-center gap-4 p-5">
            <div>
              <p className="font-bold text-emerald-800">
                {confirmarHoje} {confirmarHoje === 1 ? "agendamento" : "agendamentos"} para confirmar hoje no WhatsApp
              </p>
              <p className="text-sm text-muted-foreground">Toque e o WhatsApp abre no seu celular, com a mensagem pronta — nada é enviado sozinho.</p>
            </div>
            <Button className="ml-auto" onClick={() => navigate("/messages")}>Confirmar no WhatsApp</Button>
          </CardContent>
        </Card>
      )}

      {caixa && (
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
                  <> · próximo às {caixa.proximos[0].start_time} — {caixa.proximos[0].client_name}</>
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

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        {statCards.map((stat) => (
          <Card
            key={stat.label}
            className={stat.onClick ? "cursor-pointer transition-shadow hover:shadow-md" : ""}
            onClick={stat.onClick}
          >
            <CardContent className="flex items-center gap-3 p-4">
              <div className={`flex h-10 w-10 items-center justify-center rounded-lg ${stat.color}`}>
                <stat.icon className="h-5 w-5" />
              </div>
              <div>
                <div className="text-xl font-bold">{stat.value}</div>
                <div className="text-xs text-muted-foreground">{stat.label}</div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between pb-3">
          <CardTitle className="text-lg">Agenda de hoje</CardTitle>
          <Button variant="outline" size="sm" onClick={() => navigate("/calendar")}>Ver agenda</Button>
        </CardHeader>
        <CardContent>
          {todayAppointments.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">Nenhum agendamento para hoje</p>
          ) : (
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
                        {apt.staff_name || "—"}
                      </span>
                    </TableCell>
                    <TableCell className="text-right">{formatBRL(apt.total_price)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
