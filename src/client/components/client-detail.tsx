import { useState } from "preact/hooks";
import { useApp } from "../context";
import { ArrowLeft, Trash2, Save, Mail, Phone, Plus, MessageCircle } from "lucide-preact";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { StatusBadge } from "./status-badge";
import { CreateAppointment } from "./create-appointment";
import { EmptyState } from "./page-states";
import { formatBRL, formatISODateBR, formatPhoneBR, isValidPhoneBR } from "../../shared/format";
import { waMeLink } from "../../shared/mensagens";
export function ClientDetail() {
  const { selectedClient: client, selectedClientAppointments: appointments, navigate, updateClient, deleteClient, setError } = useApp();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(client?.name || "");
  const [email, setEmail] = useState(client?.email || "");
  const [phone, setPhone] = useState(client?.phone || "");
  const [notes, setNotes] = useState(client?.notes || "");
  const [naoReceber, setNaoReceber] = useState(client?.nao_receber_whatsapp === 1);
  const [assinante, setAssinante] = useState(client?.assinante_clube === 1);
  const [showCreate, setShowCreate] = useState(false);

  if (!client) return null;

  const handleSave = async () => {
    if (!isValidPhoneBR(phone)) { setError("Informe o telefone com DDD, ex.: (11) 99999-9999"); return; }
    await updateClient(client.id, { name, email, phone, notes, nao_receber_whatsapp: naoReceber ? 1 : 0, assinante_clube: assinante ? 1 : 0 });
    setEditing(false);
  };

  return (
    <div className="space-y-6 p-6">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="ghost" size="sm" onClick={() => navigate("/clients")}>
          <ArrowLeft className="mr-1 h-4 w-4" /> Voltar
        </Button>
        <h1 className="min-w-0 flex-1 text-2xl font-bold">{client.name}</h1>
        <div className="flex w-full gap-2 sm:w-auto">
          <Button size="sm" className="flex-1 sm:flex-none" onClick={() => setShowCreate(true)}>
            <Plus className="mr-1 h-3.5 w-3.5" /> Agendar horário
          </Button>
          <Button variant="destructive" size="sm" className="flex-1 sm:flex-none" onClick={() => deleteClient(client.id)}>
            <Trash2 className="mr-1 h-3.5 w-3.5" /> Excluir
          </Button>
        </div>
      </div>

      {showCreate && (
        <CreateAppointment
          defaultClientId={client.id}
          onClose={() => setShowCreate(false)}
        />
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>Detalhes</CardTitle>
            {!editing ? (
              <Button variant="outline" size="sm" onClick={() => setEditing(true)}>Editar</Button>
            ) : (
              <Button size="sm" onClick={handleSave}><Save className="mr-1 h-3.5 w-3.5" /> Salvar</Button>
            )}
          </CardHeader>
          <CardContent className="space-y-3">
            {editing ? (
              <>
                <div className="space-y-1.5"><Label>Nome</Label><Input value={name} onChange={(e) => setName((e.target as HTMLInputElement).value)} /></div>
                <div className="space-y-1.5">
                  <Label>WhatsApp *</Label>
                  <Input type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(formatPhoneBR((e.target as HTMLInputElement).value))} />
                </div>
                <div className="space-y-1.5"><Label>E-mail (opcional)</Label><Input value={email} onChange={(e) => setEmail((e.target as HTMLInputElement).value)} /></div>
                <div className="space-y-1.5"><Label>Observações</Label><Textarea rows={3} value={notes} onChange={(e) => setNotes((e.target as HTMLTextAreaElement).value)} /></div>
                <label className="flex min-h-12 cursor-pointer items-center gap-2 text-sm font-medium">
                  <input type="checkbox" checked={naoReceber} onChange={(e) => setNaoReceber((e.target as HTMLInputElement).checked)} className="h-5 w-5 accent-emerald-700" />
                  Não receber WhatsApp (opt-out)
                </label>
                <label className="flex min-h-12 cursor-pointer items-center gap-2 text-sm font-medium">
                  <input type="checkbox" checked={assinante} onChange={(e) => setAssinante((e.target as HTMLInputElement).checked)} className="h-5 w-5 accent-emerald-700" />
                  Assinante do clube
                </label>
                <p className="text-xs text-muted-foreground">Opt-out: o cliente não entra na fila de confirmação/lembrete nem na lista "Hora de voltar".</p>
              </>
            ) : (
              <>
                {client.nao_receber_whatsapp === 1 && (
                  <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">Não recebe WhatsApp (opt-out).</p>
                )}
                {client.assinante_clube === 1 && (
                  <p className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">Assinante do clube ✓</p>
                )}
                {client.phone && (() => {
                  const link = waMeLink(client.phone, `Oi ${client.name.split(" ")[0]}, tudo bem? Aqui é da barbearia.`);
                  return link ? (
                    <a href={link} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 text-sm font-medium text-primary hover:underline">
                      <MessageCircle className="h-3.5 w-3.5" />
                      {client.phone}
                    </a>
                  ) : (
                    <div className="flex items-center gap-2 text-sm">
                      <Phone className="h-3.5 w-3.5 text-muted-foreground" />
                      {client.phone}
                    </div>
                  );
                })()}
                {client.email && (
                  <div className="flex items-center gap-2 text-sm">
                    <Mail className="h-3.5 w-3.5 text-muted-foreground" />
                    {client.email}
                  </div>
                )}
                {client.notes && <p className="text-sm text-muted-foreground">{client.notes}</p>}
                <p className="text-xs text-muted-foreground">Cliente desde {new Date(client.created_at).toLocaleDateString("pt-BR")}</p>
              </>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Histórico de agendamentos</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <div className="divide-y lg:hidden">
              {appointments.length === 0 && (
                <EmptyState
                  title="Nenhum agendamento ainda"
                  description="Quando este cliente marcar um horário, o histórico aparece aqui."
                  action={<Button onClick={() => navigate("/appointments")}>Ver agendamentos</Button>}
                />
              )}
              {appointments.map((apt) => (
                <button
                  key={apt.id}
                  type="button"
                  className="w-full p-4 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  onClick={() => navigate(`/appointments/${apt.id}`)}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs text-muted-foreground">{formatISODateBR(apt.scheduled_date)} às {apt.start_time}</p>
                      <p className="font-medium">{apt.service_names || "–"}</p>
                      {apt.latest_note && <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{apt.latest_note}</p>}
                    </div>
                    <StatusBadge status={apt.status} />
                  </div>
                  <div className="mt-3 flex items-center justify-between text-sm">
                    <span className="flex items-center gap-1.5">
                      {apt.staff_name && <span className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: apt.staff_color || "#7c3aed" }} />}
                      <span>{apt.staff_name || "–"}</span>
                    </span>
                    <span className="font-medium">{formatBRL(apt.total_price)}</span>
                  </div>
                </button>
              ))}
            </div>
            <div className="hidden lg:block">
              <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Visita</TableHead>
                  <TableHead>Profissional</TableHead>
                  <TableHead className="w-24">Status</TableHead>
                  <TableHead className="w-20 text-right">Valor</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {appointments.map((apt) => (
                  <TableRow key={apt.id} className="cursor-pointer" onClick={() => navigate(`/appointments/${apt.id}`)}>
                    <TableCell className="min-w-52">
                      <p className="text-xs text-muted-foreground">{formatISODateBR(apt.scheduled_date)} às {apt.start_time}</p>
                      <p className="font-medium">{apt.service_names || "–"}</p>
                      {apt.latest_note && <p className="mt-1 line-clamp-2 max-w-md text-xs text-muted-foreground">{apt.latest_note}</p>}
                    </TableCell>
                    <TableCell>
                      <span className="flex items-center gap-1.5">
                        {apt.staff_name && <span className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: apt.staff_color || "#7c3aed" }} />}
                        <span className="text-sm">{apt.staff_name || "–"}</span>
                      </span>
                    </TableCell>
                    <TableCell><StatusBadge status={apt.status} /></TableCell>
                    <TableCell className="text-right">{formatBRL(apt.total_price)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
