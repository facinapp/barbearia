import { useState } from "preact/hooks";
import { useApp } from "../context";
import { ArrowLeft, Trash2, Send, Clock, User, DollarSign, MessageCircle } from "lucide-preact";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { StatusBadge } from "./status-badge";
import { RescheduleAppointment } from "./reschedule-appointment";
import { conflictsFrom, conflictSentence } from "@/lib/conflicts";
import { formatBRL, formatISODateBR, formatPhoneBR } from "../../shared/format";
import { confirmacaoDonoMessage, waMeLink } from "../../shared/mensagens";
import { FORMAS_PAGAMENTO } from "../types";
import { friendlyMessage } from "../lib/friendly-message";
import { RecursoPagoAviso } from "./plano-view";

const ROTULO_FORMA: Record<string, string> = {
  pix: "Pix",
  dinheiro: "Dinheiro",
  cartao: "Cartão",
};

export function AppointmentDetail() {
  const {
    selectedAppointment: apt, navigate, updateAppointment, deleteAppointment,
    addAppointmentNote, deleteAppointmentNote, staffLookup, setError,
    settings, products, confirmarSinal, aplicarCortesiaClube, venderProduto,
    lembretes, markLembreteEnviado, plano,
  } = useApp();
  const vendaLiberada = plano?.recursos.venda_produtos === true;
  const [noteText, setNoteText] = useState("");
  const [rescheduling, setRescheduling] = useState(false);
  // Concluir pede a forma de pagamento antes de salvar — sem ela não há caixa.
  const [showPagamento, setShowPagamento] = useState(false);
  const [formaPagamento, setFormaPagamento] = useState("");
  // Venda de produtos no atendimento.
  const [vendaProdutoId, setVendaProdutoId] = useState("");
  const [vendaQuantidade, setVendaQuantidade] = useState(1);
  const [vendaForma, setVendaForma] = useState("pix");

  if (!apt) return null;

  // Fila manual: a confirmação deste agendamento, se ainda estiver pendente.
  const confirmacaoPendente = lembretes?.confirmar_hoje.find((f) => f.appointment_id === apt.id)
    ?? lembretes?.lembretes.find((f) => f.appointment_id === apt.id && f.tipo === "confirmacao");
  const confirmacaoTexto = confirmacaoDonoMessage({
    shopName: settings?.nome || "Barbearia",
    clientName: apt.client_name || "",
    serviceName: (apt.appointment_services ?? []).map((s) => s.service_name || "").filter(Boolean).join(" + ") || "atendimento",
    staffName: apt.staff_name || "a equipe",
    date: apt.scheduled_date,
    startTime: apt.start_time,
  });
  const confirmacaoLink = apt.client_phone ? waMeLink(apt.client_phone, confirmacaoTexto) : "";

  // Reassigning can now be refused, because the new person may already be busy.
  const save = async (patch: Partial<typeof apt>) => {
    try {
      await updateAppointment(apt.id, patch);
    } catch (err) {
      const clashes = conflictsFrom(err);
      setError(clashes
        ? conflictSentence(staffLookup.find((s) => s.id === patch.staff_id)?.name ?? "", clashes)
        : (err as Error).message);
    }
  };

  const handleStatusChange = (status: string) => {
    if (status === "completed" && apt.status !== "completed") {
      // Concluir pede a forma de pagamento antes de salvar.
      setFormaPagamento(apt.forma_pagamento || "");
      setShowPagamento(true);
      return;
    }
    setShowPagamento(false);
    save({ status } as Partial<typeof apt>);
  };

  const handleConcluir = async () => {
    if (!formaPagamento) {
      setError("Escolha como o cliente pagou: Pix, dinheiro ou cartão.");
      return;
    }
    setShowPagamento(false);
    await save({ status: "completed", forma_pagamento: formaPagamento } as Partial<typeof apt>);
  };
  const handleStaffChange = (staffId: string) => save({ staff_id: staffId ? parseInt(staffId) : null } as Partial<typeof apt>);

  const handleAddNote = async () => {
    if (!noteText.trim()) return;
    await addAppointmentNote(apt.id, noteText.trim());
    setNoteText("");
  };

  const handleConfirmarSinal = async () => {
    try {
      await confirmarSinal(apt.id);
    } catch (err) {
      setError(friendlyMessage(err));
    }
  };

  const handleCortesiaClube = async () => {
    try {
      await aplicarCortesiaClube(apt.id);
    } catch (err) {
      setError(friendlyMessage(err));
    }
  };

  const handleVender = async () => {
    if (!vendaProdutoId) { setError("Escolha o produto para vender."); return; }
    try {
      await venderProduto(apt.id, {
        produto_id: Number(vendaProdutoId),
        quantidade: vendaQuantidade,
        forma_pagamento: vendaForma,
      });
      setVendaProdutoId("");
      setVendaQuantidade(1);
    } catch (err) {
      setError(friendlyMessage(err));
    }
  };

  const vendasTotal = (apt.vendas ?? []).reduce((s, v) => s + v.total, 0);

  return (
    <div className="space-y-6 p-6">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="ghost" size="sm" onClick={() => navigate("/appointments")}>
          <ArrowLeft className="mr-1 h-4 w-4" /> Voltar
        </Button>
        <h1 className="flex-1 text-2xl font-bold">{apt.identifier}</h1>
        <StatusBadge status={apt.status} />
        {(apt.status === "booked" || apt.status === "in_progress") && (
          <Button variant="outline" size="sm" onClick={() => handleStatusChange("confirmed")}>
            Confirmar
          </Button>
        )}
        {apt.status !== "completed" && apt.status !== "cancelled" && apt.status !== "no_show" && (
          <Button size="sm" onClick={() => handleStatusChange("completed")}>
            Concluir
          </Button>
        )}
        {apt.status !== "cancelled" && apt.status !== "completed" && (
          <Button variant="outline" size="sm" className="text-red-700" onClick={() => handleStatusChange("cancelled")}>
            Cancelar
          </Button>
        )}
        <Button variant="destructive" size="sm" onClick={() => deleteAppointment(apt.id)}>
          <Trash2 className="mr-1 h-3.5 w-3.5" /> Excluir
        </Button>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Detalhes do agendamento</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1">
                  <Label className="flex items-center gap-1.5 text-xs text-muted-foreground"><Clock className="h-3 w-3" /> Data e hora</Label>
                  <p className="text-sm font-medium">{formatISODateBR(apt.scheduled_date)} às {apt.start_time}–{apt.end_time}</p>
                  <Button variant="outline" size="sm" className="px-2" onClick={() => setRescheduling(true)}>Remarcar</Button>
                </div>
                <div className="space-y-1">
                  <Label className="flex items-center gap-1.5 text-xs text-muted-foreground"><User className="h-3 w-3" /> Cliente</Label>
                  <button className="text-sm font-medium text-primary hover:underline" onClick={() => navigate(`/clients/${apt.client_id}`)}>
                    {apt.client_name}
                  </button>
                  {apt.client_phone && <p className="text-xs text-muted-foreground">{formatPhoneBR(apt.client_phone)}</p>}
                </div>
              </div>
              <Separator />
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label className="text-xs text-muted-foreground">Profissional</Label>
                  <select className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={apt.staff_id || ""} onChange={(e) => handleStaffChange((e.target as HTMLSelectElement).value)}>
                    <option value="">Sem profissional</option>
                    {staffLookup.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs text-muted-foreground">Status</Label>
                  <select className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={apt.status} onChange={(e) => handleStatusChange((e.target as HTMLSelectElement).value)}>
                    <option value="booked">Agendado</option>
                    <option value="confirmed">Confirmado</option>
                    <option value="in_progress">Em atendimento</option>
                    <option value="completed">Concluído</option>
                    <option value="cancelled">Cancelado</option>
                    <option value="no_show">Faltou</option>
                  </select>
                </div>
              </div>
              <div className="space-y-1">
                <Label className="flex items-center gap-1.5 text-xs text-muted-foreground"><DollarSign className="h-3 w-3" /> Total</Label>
                <p className="text-lg font-bold">{formatBRL(apt.total_price)}</p>
                {apt.status === "completed" && apt.forma_pagamento && (
                  <p className="text-sm text-muted-foreground">
                    Pago via {ROTULO_FORMA[apt.forma_pagamento] ?? apt.forma_pagamento}
                    {apt.comissao_valor !== undefined && apt.comissao_valor > 0 && (
                      <> · comissão {formatBRL(apt.comissao_valor)}</>
                    )}
                  </p>
                )}
              </div>
              {showPagamento && (
                <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4">
                  <p className="mb-3 text-sm font-semibold">Como o cliente pagou?</p>
                  <div className="mb-3 flex flex-wrap gap-2">
                    {FORMAS_PAGAMENTO.map((f) => (
                      <button
                        key={f.valor}
                        onClick={() => setFormaPagamento(f.valor)}
                        className={`min-h-12 rounded-full px-4 text-sm font-medium transition-all active:scale-95 ${
                          formaPagamento === f.valor ? "bg-emerald-700 text-white shadow-md" : "bg-white shadow-sm"
                        }`}
                      >
                        {f.rotulo}
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <Button onClick={handleConcluir}>Concluir atendimento</Button>
                    <Button variant="outline" onClick={() => setShowPagamento(false)}>Voltar</Button>
                  </div>
                </div>
              )}
              {apt.notes && (
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">Observações</Label>
                  <p className="text-sm">{apt.notes}</p>
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base"><MessageCircle className="h-4 w-4" /> WhatsApp</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm text-muted-foreground">
                O facin.app não envia sozinho: toque e o WhatsApp abre no seu celular, com a mensagem pronta.
              </p>
              <p className="rounded-md border bg-muted/30 p-2.5 text-sm">“{confirmacaoTexto}”</p>
              {confirmacaoLink ? (
                <a
                  href={confirmacaoLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-12 items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
                  onClick={() => { if (confirmacaoPendente) void markLembreteEnviado(confirmacaoPendente.id); }}
                >
                  <Send className="h-4 w-4" /> Confirmar no WhatsApp
                </a>
              ) : (
                <span className="text-sm text-muted-foreground">Sem WhatsApp válido para este cliente</span>
              )}
              {apt.status === "confirmed" && (
                <p className="text-sm font-medium text-emerald-700">Confirmado ✓</p>
              )}
            </CardContent>
          </Card>

          {apt.sinal_valor !== undefined && apt.sinal_valor > 0 && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Sinal via Pix</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <p className="text-sm">
                  Sinal de <strong>{formatBRL(apt.sinal_valor)}</strong> ·{" "}
                  {apt.sinal_status === "confirmado" ? "recebido ✓"
                    : apt.sinal_status === "isento" ? "isento (Pix ainda não disponível nesta barbearia)"
                    : "aguardando recebimento"}
                </p>
                {apt.sinal_status === "aguardando" && (
                  <Button onClick={handleConfirmarSinal}>Confirmar sinal recebido</Button>
                )}
              </CardContent>
            </Card>
          )}
          {apt.clube_cortesia === 1 ? (
            <p className="rounded-2xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-sm text-emerald-800">
              Atendimento coberto pelo clube do cliente: valor 0 (cortesia).
            </p>
          ) : settings?.clube_ativo && apt.status !== "completed" && apt.status !== "cancelled" && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-4 py-3 text-sm">
              <span className="text-muted-foreground">Cliente do clube? Confira quem é e aplique a cortesia (valor 0).</span>
              <Button variant="outline" size="sm" onClick={handleCortesiaClube}>Usar cortesia do clube</Button>
            </div>
          )}

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Produtos vendidos</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {(!apt.vendas || apt.vendas.length === 0) ? (
                <p className="text-sm text-muted-foreground">Nenhum produto vendido neste atendimento</p>
              ) : (
                <div className="space-y-2">
                  {apt.vendas.map((v) => (
                    <div key={v.id} className="flex items-center justify-between text-sm">
                      <span>{v.produto_nome} × {v.quantidade}</span>
                      <span className="font-medium">{formatBRL(v.total)}</span>
                    </div>
                  ))}
                  <p className="flex items-center justify-between border-t pt-2 text-sm font-bold">
                    <span>Total em produtos</span>
                    <span>{formatBRL(vendasTotal)}</span>
                  </p>
                </div>
              )}
              {!vendaLiberada ? (
                <div className="border-t pt-3">
                  <RecursoPagoAviso
                    titulo="Venda de produtos faz parte do plano pago"
                    descricao="Registre pomada, óleo e outros itens no atendimento, com baixa automática do estoque."
                  />
                </div>
              ) : (
              <div className="space-y-2 border-t pt-3">
                <Label className="text-xs text-muted-foreground">Vender produto neste atendimento</Label>
                <select
                  className="flex h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
                  value={vendaProdutoId}
                  onChange={(e) => setVendaProdutoId((e.target as HTMLSelectElement).value)}
                >
                  <option value="">Escolher produto</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}: {formatBRL(p.price)} (estoque: {p.stock})</option>
                  ))}
                </select>
                <div className="flex gap-2">
                  <Input
                    type="number" min={1} max={100} value={vendaQuantidade}
                    onChange={(e) => setVendaQuantidade(Math.max(1, Number((e.target as HTMLInputElement).value) || 1))}
                    className="w-20"
                    aria-label="Quantidade"
                  />
                  <select
                    className="flex h-11 flex-1 rounded-md border border-input bg-background px-3 text-sm"
                    value={vendaForma}
                    onChange={(e) => setVendaForma((e.target as HTMLSelectElement).value)}
                  >
                    {FORMAS_PAGAMENTO.map((f) => (
                      <option key={f.valor} value={f.valor}>{f.rotulo}</option>
                    ))}
                  </select>
                  <Button onClick={handleVender}>Vender</Button>
                </div>
                <p className="text-xs text-muted-foreground">A venda baixa o estoque na hora. Acima do estoque, é recusada.</p>
              </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Serviços</CardTitle>
            </CardHeader>
            <CardContent>
              {(!apt.appointment_services || apt.appointment_services.length === 0) ? (
                <p className="text-sm text-muted-foreground">Nenhum serviço adicionado</p>
              ) : (
                <div className="space-y-2">
                  {apt.appointment_services.map((svc) => (
                    <div key={svc.id} className="flex items-center justify-between text-sm">
                      <span>{svc.service_name || `Serviço #${svc.service_id}`}</span>
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-muted-foreground">{svc.duration} min</span>
                        <span className="font-medium">{formatBRL(svc.price)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Atividade</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex gap-2">
                <Input
                  placeholder="Adicionar uma observação..."
                  value={noteText}
                  onChange={(e) => setNoteText((e.target as HTMLInputElement).value)}
                  onKeyDown={(e) => e.key === "Enter" && handleAddNote()}
                />
                <Button variant="outline" size="icon" onClick={handleAddNote}>
                  <Send className="h-4 w-4" />
                </Button>
              </div>
              {(!apt.appointment_notes || apt.appointment_notes.length === 0) ? (
                <p className="text-sm text-muted-foreground">Nenhuma observação ainda</p>
              ) : (
                <div className="space-y-2">
                  {apt.appointment_notes.map((note) => (
                    <div key={note.id} className="rounded-md border bg-muted/30 p-2.5">
                      <p className="text-sm">{note.content}</p>
                      <div className="mt-1 flex items-center justify-between">
                        <span className="text-[10px] text-muted-foreground">{new Date(note.created_at).toLocaleString("pt-BR")}</span>
                        <Button variant="ghost" size="icon" className="h-5 w-5 text-muted-foreground hover:text-destructive" onClick={() => deleteAppointmentNote(note.id)}>
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
      {rescheduling && <RescheduleAppointment key={apt.id} appointment={apt} onClose={() => setRescheduling(false)} />}
    </div>
  );
}
