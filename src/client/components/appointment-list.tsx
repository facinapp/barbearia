import { useState } from "preact/hooks";
import { useApp } from "../context";
import { Plus, Search, Trash2, Check, CheckCircle2, XCircle } from "lucide-preact";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { StatusBadge } from "./status-badge";
import { Pagination } from "./pagination";
import { CreateAppointment } from "./create-appointment";
import { formatBRL, formatISODateBR } from "../../shared/format";

export function AppointmentList() {
  const {
    appointments, appointmentsPag, setAppointmentsPage,
    appointmentsSearch, setAppointmentsSearch,
    appointmentsStatusFilter, setAppointmentsStatusFilter,
    deleteAppointment, updateAppointment, navigate, setError,
  } = useApp();
  const [showCreate, setShowCreate] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);

  async function runAction(id: number, patch: { status: string; forma_pagamento?: string }) {
    setBusyId(id);
    setError(null);
    try {
      await updateAppointment(id, patch as never);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  function ActionButtons({ aptId, status, identifier }: { aptId: number; status: string; identifier: string }) {
    const disabled = busyId === aptId;
    return (
      <div className="flex flex-wrap items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
        {(status === "booked" || status === "in_progress") && (
          <Button
            variant="outline" size="sm" className="h-9"
            disabled={disabled}
            aria-label={`Confirmar agendamento ${identifier}`}
            onClick={() => runAction(aptId, { status: "confirmed" })}
          >
            <Check className="mr-1 h-3.5 w-3.5" /> Confirmar
          </Button>
        )}
        {status !== "completed" && status !== "cancelled" && status !== "no_show" && (
          <Button
            variant="outline" size="sm" className="h-9"
            disabled={disabled}
            aria-label={`Concluir agendamento ${identifier}`}
            onClick={() => navigate(`/appointments/${aptId}`)}
          >
            <CheckCircle2 className="mr-1 h-3.5 w-3.5" /> Concluir
          </Button>
        )}
        {status !== "cancelled" && status !== "completed" && (
          <Button
            variant="outline" size="sm" className="h-9 text-red-700"
            disabled={disabled}
            aria-label={`Cancelar agendamento ${identifier}`}
            onClick={() => runAction(aptId, { status: "cancelled" })}
          >
            <XCircle className="mr-1 h-3.5 w-3.5" /> Cancelar
          </Button>
        )}
        <Button
          aria-label={`Excluir agendamento ${identifier}`}
          variant="ghost" size="icon"
          className="h-9 w-9 text-muted-foreground hover:text-destructive"
          disabled={disabled}
          onClick={() => deleteAppointment(aptId)}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4 p-4 sm:p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold tracking-tight">Agendamentos</h1>
        <Button size="sm" className="min-h-11 sm:min-h-0" onClick={() => setShowCreate(true)}>
          <Plus className="mr-1 h-3.5 w-3.5" /> Novo agendamento
        </Button>
      </div>

      {showCreate && <CreateAppointment onClose={() => setShowCreate(false)} />}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="h-11 pl-9 sm:h-9"
            placeholder="Buscar agendamentos..."
            value={appointmentsSearch}
            onInput={(e) => setAppointmentsSearch((e.target as HTMLInputElement).value)}
          />
        </div>
        <select
          aria-label="Filtrar agendamentos por status"
          className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm sm:h-9 sm:w-auto"
          value={appointmentsStatusFilter}
          onChange={(e) => setAppointmentsStatusFilter((e.target as HTMLSelectElement).value)}
        >
          <option value="">Todos os status</option>
          <option value="booked">Agendado</option>
          <option value="confirmed">Confirmado</option>
          <option value="in_progress">Em atendimento</option>
          <option value="completed">Concluído</option>
          <option value="cancelled">Cancelado</option>
          <option value="no_show">Faltou</option>
        </select>
      </div>

      <Card>
        <CardContent className="p-0">
          <div className="divide-y lg:hidden">
            {appointments.length === 0 && (
              <p className="py-8 text-center text-sm text-muted-foreground">Nenhum agendamento encontrado</p>
            )}
            {appointments.map((apt) => (
              <div key={apt.id} className="p-4">
                <button
                  type="button"
                  className="w-full text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => navigate(`/appointments/${apt.id}`)}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs text-muted-foreground">{formatISODateBR(apt.scheduled_date)} às {apt.start_time}</p>
                      <p className="break-words font-medium">{apt.client_name || "—"}</p>
                      <span className="mt-1 flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground">
                        {apt.staff_name && <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: apt.staff_color || "#15803d" }} />}
                        <span className="truncate">{apt.staff_name || "—"}</span>
                      </span>
                    </div>
                    <StatusBadge status={apt.status} />
                  </div>
                  <div className="mt-3 flex items-center justify-between gap-3 text-sm">
                    <span className="text-primary">{apt.identifier}</span>
                    <span className="font-medium">{formatBRL(apt.total_price)}</span>
                  </div>
                </button>
                <div className="mt-3">
                  <ActionButtons aptId={apt.id} status={apt.status} identifier={apt.identifier} />
                </div>
              </div>
            ))}
          </div>
          <div className="hidden lg:block">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-20">ID</TableHead>
                <TableHead className="w-24">Data</TableHead>
                <TableHead className="w-16">Hora</TableHead>
                <TableHead>Cliente</TableHead>
                <TableHead className="w-28">Profissional</TableHead>
                <TableHead className="w-24">Status</TableHead>
                <TableHead className="w-20 text-right">Valor</TableHead>
                <TableHead className="w-64 text-right">Ações</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {appointments.length === 0 && (
                <TableRow>
                  <TableCell colSpan={8} className="py-8 text-center text-muted-foreground">Nenhum agendamento encontrado</TableCell>
                </TableRow>
              )}
              {appointments.map((apt) => (
                <TableRow key={apt.id} className="cursor-pointer" onClick={() => navigate(`/appointments/${apt.id}`)}>
                  <TableCell className="font-medium text-primary">{apt.identifier}</TableCell>
                  <TableCell className="text-xs">{formatISODateBR(apt.scheduled_date)}</TableCell>
                  <TableCell className="text-xs">{apt.start_time}</TableCell>
                  <TableCell>{apt.client_name}</TableCell>
                  <TableCell>
                    <span className="flex items-center gap-1.5">
                      {apt.staff_name && <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ backgroundColor: apt.staff_color || "#15803d" }} />}
                      <span className="text-sm">{apt.staff_name || "—"}</span>
                    </span>
                  </TableCell>
                  <TableCell><StatusBadge status={apt.status} /></TableCell>
                  <TableCell className="text-right">{formatBRL(apt.total_price)}</TableCell>
                  <TableCell className="text-right">
                    <ActionButtons aptId={apt.id} status={apt.status} identifier={apt.identifier} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          </div>
        </CardContent>
      </Card>
      <Pagination pag={appointmentsPag} setPage={setAppointmentsPage} />
    </div>
  );
}
