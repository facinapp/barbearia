import { useState } from "preact/hooks";
import { useApp } from "../context";
import { MessageCircle, Send, Trash2 } from "lucide-preact";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { renderMensagem, waMeLink } from "../../shared/mensagens";
import { isValidPhoneBR } from "../../shared/format";
import { DateInput, TimeInput } from "./date-input";
import type { Mensagem } from "../types";

function formatAgendarPara(value: string): string {
  if (!value) return "Enviar quando quiser";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function MessagesView() {
  const { clients, mensagens, createMensagem, markEnvioEnviado, deleteMensagem, setError } = useApp();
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
      setError((err as Error).message);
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
                  className="inline-flex min-h-11 items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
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
          Chama seus clientes de volta no WhatsApp. O Facin não envia sozinho: você toca em Enviar no WhatsApp e o
          WhatsApp abre no seu celular, com a mensagem pronta — é só enviar. O envio sai do número da barbearia, sem custo.
        </p>
      </div>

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
              placeholder="Oi {nome}, tudo bem? Aqui é da barbearia — faz tempo que você não aparece. Que tal marcar um horário essa semana?"
            />
            <p className="text-xs text-muted-foreground">
              Use {"{nome}"} — vira o primeiro nome de cada cliente. Ex.: “Oi {"{nome}"}, tudo bem?”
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
