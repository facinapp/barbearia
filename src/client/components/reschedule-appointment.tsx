import { useState } from "preact/hooks";
import { useApp } from "../context";
import type { Appointment } from "../types";
import { conflictsFrom, describeConflict, type Conflict } from "@/lib/conflicts";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { DateInput, TimeInput } from "./date-input";
import { formatISODateBR } from "../../shared/format";
import { friendlyMessage } from "../lib/friendly-message";

export function RescheduleAppointment({ appointment, onClose }: { appointment: Appointment; onClose: () => void }) {
  const { updateAppointment } = useApp();
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  const [date, setDate] = useState(appointment.scheduled_date);
  const [startTime, setStartTime] = useState(appointment.start_time);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<Conflict[] | null>(null);
  const unchanged = date === appointment.scheduled_date && startTime === appointment.start_time;

  const clearFeedback = () => { setError(null); setConflicts(null); };
  const close = () => { if (!saving) onClose(); };
  const submit = async (allowConflict: boolean) => {
    if (saving || unchanged) return;
    setSaving(true);
    clearFeedback();
    try {
      await updateAppointment(appointment.id, {
        scheduled_date: date,
        start_time: startTime,
        ...(allowConflict ? { allow_conflict: true } : {}),
      });
      onClose();
    } catch (err) {
      const clashes = conflictsFrom(err);
      if (clashes) setConflicts(clashes);
      else setError(friendlyMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={close}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto" onCloseAutoFocus={(event: Event) => {
        event.preventDefault();
        opener?.focus();
      }}>
        <DialogHeader>
          <DialogTitle>Remarcar agendamento</DialogTitle>
          <DialogDescription>
            {appointment.client_name} · {appointment.identifier}. Escolha uma nova data e hora. O agendamento mantém duração, serviços e profissional.
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={(event) => {
          event.preventDefault();
          submit(false);
        }}>
          <p className="text-sm text-muted-foreground">
            Atualmente {formatISODateBR(appointment.scheduled_date)}, {appointment.start_time}–{appointment.end_time}
            {appointment.staff_name ? ` com ${appointment.staff_name}` : " · Sem profissional"}
          </p>
          <fieldset disabled={saving} className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="reschedule-date">Nova data</Label>
              <DateInput id="reschedule-date" ariaLabel="Nova data (dia/mês/ano)" value={date} onChange={(iso) => { setDate(iso); clearFeedback(); }} />
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="reschedule-time">Hora de início</Label>
              <TimeInput id="reschedule-time" ariaLabel="Hora de início (24 horas)" value={startTime} onChange={(t) => { setStartTime(t); clearFeedback(); }} />
            </div>
          </fieldset>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          {conflicts && (
            <div role="alert" className="space-y-1 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
              <p className="font-medium">{appointment.staff_name || "Esse profissional"} não está livre nesse horário.</p>
              <ul className="text-muted-foreground">
                {conflicts.map((conflict, index) => <li key={index}>{describeConflict(conflict)}</li>)}
              </ul>
              <p>Escolha outro horário ou remarque mesmo assim.</p>
            </div>
          )}
          <DialogFooter className="gap-2 sm:space-x-0">
            <Button type="button" variant="outline" disabled={saving} onClick={close}>Cancelar</Button>
            {conflicts && <Button type="button" variant="outline" disabled={saving} onClick={(event: MouseEvent) => {
              if ((event.currentTarget as HTMLButtonElement).form?.reportValidity()) submit(true);
            }}>Remarcar mesmo assim</Button>}
            <Button type="submit" disabled={saving || unchanged}>{saving ? "Salvando..." : "Salvar alterações"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
