import { useState } from "preact/hooks";
import { useApp } from "../context";
import { MessageCircle, Send, Trash2, Clock, RotateCcw } from "lucide-preact";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { renderMensagem, waMeLink } from "../../shared/mensagens";
import { isValidPhoneBR, formatISODateBR } from "../../shared/format";
import { DateInput, TimeInput } from "./date-input";
import { EmptyState } from "./page-states";
import { friendlyMessage } from "../lib/friendly-message";
import type { Mensagem, LembreteItem } from "../types";

function janelaRotulo(item: LembreteItem): string {
  if (item.tipo === "confirmacao") return "Confirmar";
  if (item.janela_min === 1440) return "Lembrete · 1 dia antes";
  if (item.janela_min === 120) return "Lembrete · 2h antes";
  if (item.janela_min === 30) return "Lembrete · 30 min antes";
  if (item.janela_min) return `Lembrete · ${item.janela_min} min antes`;
  return "Lembrete";
}

function enviarAposRotulo(enviarApos: string): string {
  if (!enviarApos) return "";
  const [data, hora] = enviarApos.split("T");
  return `${formatISODateBR(data)} às ${hora}`;
}

function formatAgendarPara(value: string): string {
  if (!value) return "Enviar quando quiser";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function MessagesView() {
  const { clients, mensagens, createMensagem, markEnvioEnviado, deleteMensagem, setError,
    lembretes, markLembreteEnviado, gerarLembretes, retorno, retornoDias, fetchLembretes } = useApp();
  const [texto, setTexto] = useState("");
  const [agendarData, setAgendarData] = useState("");
  const [agendarHora, setAgendarHora] = useState("");
  const [modo, setModo] = useState<"todos" | "escolher">("todos");
  const [selecionados, setSelecionados] = useState<number[]>([]);
  const [saving, setSaving] = useState(false);

  const comWhatsApp = clients.filter((c) => isValidPhoneBR(c.phone || ""));

  const handleSalvar = async () => {
    if (!texto.trim()) { setError("Escreva a mensagem antes de salvar."); return; }
    if (modo === "escolher" && selecionados.length === 0) {
      setError("Escolha pelo menos um cliente para receber.");
      return;
    }
    setSaving(true);
    try {
      await createMensagem({
        mensagem: texto.trim(),
        // Data e hora em pt-BR, sem depender do locale do celular.
        agendar_para: agendarData ? `${agendarData}T${agendarHora || "19:00"}` : undefined,
        client_ids: modo === "escolher" ? selecionados : undefined,
      });
      setTexto("");
      setAgendarData("");
      setAgendarHora("");
      setSelecionados([]);
      setModo("todos");
    } catch (err) {
      setError(friendlyMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const toggleSelecionado = (id: number) => {
    setSelecionados((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const paraEnviar = mensagens.filter((m) => m.envios.some((e) => e.status !== "enviado"));
  const enviadas = mensagens.filter((m) => m.envios.length > 0 && m.envios.every((e) => e.status === "enviado"));

  const renderMensagemCard = (m: Mensagem, enviada: boolean) => (
    <Card key={m.id}>
      <CardHeader className="flex flex-row items-start justify-between gap-3">
        <div className="min-w-0">
          <CardTitle className="text-base font-medium whitespace-pre-wrap break-words">{m.mensagem}</CardTitle>
          <p className="mt-1 text-xs text-muted-foreground">
            {formatAgendarPara(m.agendar_para)} · {m.envios.length} {m.envios.length === 1 ? "cliente" : "clientes"}
          </p>
        </div>
        <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive" onClick={() => deleteMensagem(m.id)}>
          <Trash2 className="h-4 w-4" />
        </Button>
      </CardHeader>
      <CardContent className="space-y-2">
        {m.envios.filter((e) => (enviada ? e.status === "enviado" : e.status !== "enviado")).map((e) => {
          const textoPronto = renderMensagem(m.mensagem, e.client_name);
          const link = waMeLink(e.client_phone, textoPronto);
          return (
            <div key={e.id} className="flex flex-wrap items-center gap-2 rounded-md border p-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{e.client_name}</p>
                <p className="text-sm text-muted-foreground">{e.client_phone}</p>
                <p className="mt-1 text-sm text-muted-foreground">“{textoPronto}”</p>
              </div>
              {link ? (
                <a
                  href={link}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-12 items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
                  onClick={() => { if (!enviada) void markEnvioEnviado(m.id, e.id); }}
                >
                  <Send className="h-4 w-4" /> {enviada ? "Enviar novamente" : "Enviar no WhatsApp"}
                </a>
              ) : (
                <span className="text-sm text-muted-foreground">Sem WhatsApp válido</span>
              )}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );

  return (
    <div className="space-y-4 p-4 sm:p-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <MessageCircle className="h-6 w-6" /> Mensagens
        </h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Chama seus clientes de volta no WhatsApp. O facin.app não envia sozinho: você toca em Enviar no WhatsApp e o
          WhatsApp abre no seu celular, com a mensagem pronta. É só enviar. O envio sai do número da barbearia, sem custo.
        </p>
      </div>

      {/* Fila manual de confirmação + lembretes (fase 3) */}
      <Card className="border-emerald-200 bg-emerald-50/60">
        <CardHeader className="flex flex-row items-center justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2"><Clock className="h-5 w-5" /> Confirmar hoje</CardTitle>
            <p className="mt-1 text-xs text-muted-foreground">
              Agendamentos de hoje esperando confirmação. Toque e o WhatsApp abre no seu celular com a mensagem pronta.
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={() => { void gerarLembretes(); void fetchLembretes(); }}>Atualizar fila</Button>
        </CardHeader>
        <CardContent className="space-y-2">
          {(!lembretes || lembretes.confirmar_hoje.length === 0) && (
            <EmptyState
              className="py-6"
              title="Nada para confirmar hoje"
              description="Quando houver agendamentos do dia esperando confirmação, eles aparecem aqui."
            />
          )}
          {(lembretes?.confirmar_hoje ?? []).map((item) => (
            <div key={item.id} className="flex flex-wrap items-center gap-2 rounded-md border bg-white p-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{item.client_name} · {item.identifier}</p>
                <p className="text-sm text-muted-foreground">{formatISODateBR(item.scheduled_date)} às {item.start_time}</p>
                <p className="mt-1 text-sm text-muted-foreground">“{item.mensagem}”</p>
              </div>
              {item.whatsapp_link ? (
                <a
                  href={item.whatsapp_link}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-12 items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
                  onClick={() => { void markLembreteEnviado(item.id); }}
                >
                  <Send className="h-4 w-4" /> Confirmar no WhatsApp
                </a>
              ) : (
                <span className="text-sm text-muted-foreground">Sem WhatsApp válido</span>
              )}
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Lembretes para enviar</CardTitle>
          <p className="mt-1 text-xs text-muted-foreground">
            Lembretes de 1 dia / 2h antes (conforme as Configurações). Na hora, você toca e envia pelo seu celular. Nada sai sozinho.
          </p>
        </CardHeader>
        <CardContent className="space-y-2">
          {(!lembretes || lembretes.lembretes.length === 0) && (
            <EmptyState
              className="py-6"
              title="Nenhum lembrete pendente"
              description="Os lembretes das janelas configuradas aparecem aqui na hora de enviar."
            />
          )}
          {(lembretes?.lembretes ?? []).map((item) => (
            <div key={item.id} className="flex flex-wrap items-center gap-2 rounded-md border p-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{item.client_name} · {item.identifier}</p>
                <p className="text-sm text-muted-foreground">
                  {janelaRotulo(item)} · enviar {enviarAposRotulo(item.enviar_apos)}
                  {item.vencido ? " · na hora de enviar" : ""} · {formatISODateBR(item.scheduled_date)} às {item.start_time}
                </p>
                <p className="mt-1 text-sm text-muted-foreground">“{item.mensagem}”</p>
              </div>
              {item.whatsapp_link ? (
                <a
                  href={item.whatsapp_link}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-12 items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
                  onClick={() => { void markLembreteEnviado(item.id); }}
                >
                  <Send className="h-4 w-4" /> Enviar no WhatsApp
                </a>
              ) : (
                <span className="text-sm text-muted-foreground">Sem WhatsApp válido</span>
              )}
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><RotateCcw className="h-5 w-5" /> Hora de voltar</CardTitle>
          <p className="mt-1 text-xs text-muted-foreground">
            Clientes sem visita há {retornoDias} dias ou mais. Chama de volta no WhatsApp.
          </p>
        </CardHeader>
        <CardContent className="space-y-2">
          {retorno.length === 0 && (
            <EmptyState
              className="py-6"
              title="Ninguém para chamar de volta agora"
              description="Clientes sem visita há bastante tempo entram nesta lista para você chamar no WhatsApp."
            />
          )}
          {retorno.map((r) => (
            <div key={r.client_id} className="flex flex-wrap items-center gap-2 rounded-md border p-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{r.client_name}</p>
                <p className="text-sm text-muted-foreground">
                  Última visita {formatISODateBR(r.ultima_visita)} · {r.dias_sem_visita} dias sem aparecer
                </p>
                <p className="mt-1 text-sm text-muted-foreground">“{r.mensagem}”</p>
              </div>
              {r.whatsapp_link ? (
                <a
                  href={r.whatsapp_link}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-12 items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
                >
                  <Send className="h-4 w-4" /> Chamar no WhatsApp
                </a>
              ) : (
                <span className="text-sm text-muted-foreground">Sem WhatsApp válido</span>
              )}
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Nova mensagem</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="space-y-1.5">
            <Label>Mensagem</Label>
            <Textarea
              rows={3}
              value={texto}
              onChange={(e) => setTexto((e.target as HTMLTextAreaElement).value)}
              placeholder="Oi {nome}, tudo bem? Aqui é da barbearia. Faz tempo que você não aparece. Que tal marcar um horário essa semana?"
            />
            <p className="text-xs text-muted-foreground">
              Use {"{nome}"}. vira o primeiro nome de cada cliente. Ex.: “Oi {"{nome}"}, tudo bem?”
            </p>
          </div>
          <div className="space-y-2">
            <Label>Quem recebe</Label>
            <div className="flex flex-wrap gap-2">
              <Button variant={modo === "todos" ? "default" : "outline"} size="sm" onClick={() => setModo("todos")}>
                Todos com WhatsApp ({comWhatsApp.length})
              </Button>
              <Button variant={modo === "escolher" ? "default" : "outline"} size="sm" onClick={() => setModo("escolher")}>
                Escolher clientes
              </Button>
            </div>
            {modo === "escolher" && (
              <div className="max-h-48 space-y-1 overflow-y-auto rounded-md border p-2">
                {comWhatsApp.length === 0 && (
                  <p className="p-2 text-sm text-muted-foreground">Nenhum cliente com WhatsApp ainda.</p>
                )}
                {comWhatsApp.map((c) => (
                  <label key={c.id} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted/50">
                    <input
                      type="checkbox"
                      checked={selecionados.includes(c.id)}
                      onChange={() => toggleSelecionado(c.id)}
                      className="h-4 w-4"
                    />
                    <span className="flex-1">{c.name}</span>
                    <span className="text-muted-foreground">{c.phone}</span>
                  </label>
                ))}
              </div>
            )}
          </div>
          <div className="space-y-1.5">
            <Label>Enviar depois (opcional)</Label>
            <div className="grid grid-cols-2 gap-3">
              <DateInput ariaLabel="Data para enviar depois (dia/mês/ano)" value={agendarData} onChange={setAgendarData} />
              <TimeInput ariaLabel="Hora para enviar depois (24 horas)" value={agendarHora} onChange={setAgendarHora} />
            </div>
            <p className="text-xs text-muted-foreground">
              Sem data, a mensagem já fica na lista “Para enviar”. Com data e sem hora, vale 19:00. Na hora, você toca em Enviar no WhatsApp.
            </p>
          </div>
          <Button disabled={saving} onClick={handleSalvar}>{saving ? "Salvando..." : "Salvar mensagem"}</Button>
        </CardContent>
      </Card>

      <div className="space-y-3">
        <h2 className="text-lg font-semibold">Para enviar</h2>
        {paraEnviar.length === 0 && (
          <p className="text-sm text-muted-foreground">Nenhuma mensagem esperando. Escreva uma acima e chame seus clientes de volta.</p>
        )}
        {paraEnviar.map((m) => renderMensagemCard(m, false))}
      </div>

      {enviadas.length > 0 && (
        <div className="space-y-3">
          <h2 className="text-lg font-semibold">Enviadas</h2>
          {enviadas.map((m) => renderMensagemCard(m, true))}
        </div>
      )}
    </div>
  );
}
