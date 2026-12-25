/**
 * Configurações da barbearia — o que o dono edita para a loja funcionar
 * do jeito dele: nome, WhatsApp, endereço, antecedência mínima, intervalo
 * entre atendimentos, expediente por dia da semana e folga fixa por barbeiro.
 * Tudo vai para a /agendar: horário real, dia fechado, endereço e WhatsApp.
 */
import { useEffect, useState } from "preact/hooks";
import { useApp } from "../context";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { TimeInput } from "./date-input";
import { PageSkeleton } from "./page-states";
import { formatPhoneBR } from "../../shared/format";
import type { DiaHorario, Settings } from "../types";
import { friendlyMessage } from "../lib/friendly-message";
import { ownerTrocarPin } from "../lib/auth";

const DIAS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

const ANTECEDENCIAS = [
  { valor: 0, rotulo: "Sem antecedência mínima" },
  { valor: 30, rotulo: "30 minutos antes" },
  { valor: 60, rotulo: "1 hora antes" },
  { valor: 120, rotulo: "2 horas antes" },
  { valor: 240, rotulo: "4 horas antes" },
  { valor: 1440, rotulo: "1 dia antes" },
];

const INTERVALOS = [
  { valor: 15, rotulo: "15 minutos" },
  { valor: 30, rotulo: "30 minutos" },
  { valor: 60, rotulo: "1 hora" },
];

export function SettingsView() {
  const { settings, saveSettings, folgas, addFolga, deleteFolga, staffMembers, setError } = useApp();
  const [form, setForm] = useState<Settings | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (settings && !form) setForm(settings);
  }, [settings]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!form) {
    return <PageSkeleton rows={5} />;
  }

  const setDia = (dia: number, patch: Partial<DiaHorario>) => {
    setForm({
      ...form,
      horarios: { ...form.horarios, [String(dia)]: { ...form.horarios[String(dia)], ...patch } },
    });
    setSaved(false);
  };

  async function save() {
    setSaving(true);
    setError(null);
    try {
      await saveSettings({
        nome: form.nome,
        whatsapp: form.whatsapp,
        endereco: form.endereco,
        antecedencia_minima_min: form.antecedencia_minima_min,
        intervalo_min: form.intervalo_min,
        horarios: form.horarios,
        lembrete_janelas: form.lembrete_janelas,
        retorno_dias: form.retorno_dias,
        sinal_tipo: form.sinal_tipo,
        sinal_valor: form.sinal_valor,
        clube_nome: form.clube_nome,
        clube_preco: form.clube_preco,
        clube_cortes_mes: form.clube_cortes_mes,
        clube_ativo: form.clube_ativo,
        pix_chave: form.pix_chave,
        pix_nome: form.pix_nome,
        pix_cidade: form.pix_cidade,
      });
      setSaved(true);
    } catch (err) {
      setError(friendlyMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function toggleFolga(staffId: number, dia: number, tem: boolean, folgaId?: number) {
    try {
      if (tem && folgaId !== undefined) {
        await deleteFolga(folgaId);
      } else {
        await addFolga(staffId, dia);
      }
    } catch (err) {
      setError(friendlyMessage(err));
    }
  }

  return (
    <div className="space-y-6 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight">Configurações</h1>
        <Button onClick={save} disabled={saving} className="min-h-12">
          {saving ? "Salvando..." : saved ? "Salvo ✓" : "Salvar configurações"}
        </Button>
      </div>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-lg">A barbearia</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="cfg-nome">Nome da barbearia</Label>
            <Input id="cfg-nome" value={form.nome} onChange={(e) => { setForm({ ...form, nome: (e.target as HTMLInputElement).value }); setSaved(false); }} placeholder="Ex.: Barbearia do Carlos" />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="cfg-whatsapp">WhatsApp da loja</Label>
              <Input id="cfg-whatsapp" type="tel" inputMode="tel" value={form.whatsapp} onChange={(e) => { setForm({ ...form, whatsapp: formatPhoneBR((e.target as HTMLInputElement).value) }); setSaved(false); }} placeholder="(11) 99999-9999" />
              <p className="text-xs text-muted-foreground">É o número que aparece na página pública e recebe os lembretes.</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cfg-endereco">Endereço</Label>
              <Input id="cfg-endereco" value={form.endereco} onChange={(e) => { setForm({ ...form, endereco: (e.target as HTMLInputElement).value }); setSaved(false); }} placeholder="Rua, número, bairro, cidade" />
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-lg">Horário de funcionamento</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {DIAS.map((rotulo, dia) => {
            const h = form.horarios[String(dia)];
            return (
              <div key={dia} className="flex flex-wrap items-center gap-3 rounded-xl border p-3">
                <label className="flex min-h-12 cursor-pointer items-center gap-2 text-sm font-medium">
                  <input
                    type="checkbox"
                    checked={h.aberto}
                    onChange={(e) => setDia(dia, { aberto: (e.target as HTMLInputElement).checked })}
                    className="h-5 w-5 accent-emerald-700"
                  />
                  <span className="w-20">{rotulo}</span>
                </label>
                {h.aberto ? (
                  <span className="flex items-center gap-2 text-sm">
                    <TimeInput ariaLabel={`Abre às, ${rotulo}`} value={h.inicio} onChange={(t) => setDia(dia, { inicio: t })} className="h-11 w-24 rounded-md border border-input bg-background px-3" />
                    <span className="text-muted-foreground">às</span>
                    <TimeInput ariaLabel={`Fecha às, ${rotulo}`} value={h.fim} onChange={(t) => setDia(dia, { fim: t })} className="h-11 w-24 rounded-md border border-input bg-background px-3" />
                  </span>
                ) : (
                  <span className="text-sm text-muted-foreground">Fechado</span>
                )}
              </div>
            );
          })}
          <p className="text-xs text-muted-foreground">A agenda pública só mostra horários dentro do expediente. Dia fechado não aparece para o cliente.</p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-lg">Agendamento</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="cfg-antecedencia">Antecedência mínima</Label>
            <select
              id="cfg-antecedencia"
              className="flex h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={form.antecedencia_minima_min}
              onChange={(e) => { setForm({ ...form, antecedencia_minima_min: Number((e.target as HTMLSelectElement).value) }); setSaved(false); }}
            >
              {ANTECEDENCIAS.map((a) => <option key={a.valor} value={a.valor}>{a.rotulo}</option>)}
            </select>
            <p className="text-xs text-muted-foreground">Quanto tempo antes o cliente precisa agendar.</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cfg-intervalo">Intervalo entre horários</Label>
            <select
              id="cfg-intervalo"
              className="flex h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={form.intervalo_min}
              onChange={(e) => { setForm({ ...form, intervalo_min: Number((e.target as HTMLSelectElement).value) }); setSaved(false); }}
            >
              {INTERVALOS.map((a) => <option key={a.valor} value={a.valor}>{a.rotulo}</option>)}
            </select>
            <p className="text-xs text-muted-foreground">De quanto em quanto tempo aparece um horário novo na agenda.</p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-lg">WhatsApp: confirmação e lembrete</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-muted-foreground">
            O facin.app não envia sozinho: a confirmação e os lembretes entram numa fila e você envia com 1 toque,
            abrindo o WhatsApp no seu celular, com a mensagem pronta. Sem custo e sem automação.
          </p>
          <div className="flex flex-wrap gap-2">
            {[
              { valor: 1440, rotulo: "1 dia antes" },
              { valor: 120, rotulo: "2 horas antes" },
              { valor: 30, rotulo: "30 min antes" },
            ].map((j) => {
              const ativo = form.lembrete_janelas.includes(j.valor);
              return (
                <button
                  key={j.valor}
                  onClick={() => {
                    const next = ativo
                      ? form.lembrete_janelas.filter((x) => x !== j.valor)
                      : [...form.lembrete_janelas, j.valor].sort((a, b) => b - a);
                    setForm({ ...form, lembrete_janelas: next });
                    setSaved(false);
                  }}
                  className={`min-h-12 rounded-full px-4 text-sm font-medium transition-all active:scale-95 ${
                    ativo ? "bg-emerald-700 text-white shadow-md" : "bg-secondary text-secondary-foreground"
                  }`}
                >
                  {ativo ? "✓ " : ""}{j.rotulo}
                </button>
              );
            })}
          </div>
          <p className="text-xs text-muted-foreground">Escolha pelo menos uma janela. A confirmação do agendamento entra na fila sempre, na hora.</p>
          <div className="space-y-1.5">
            <Label htmlFor="cfg-retorno">Lembrete de retorno: clientes sem visita há</Label>
            <select
              id="cfg-retorno"
              className="flex h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={form.retorno_dias}
              onChange={(e) => { setForm({ ...form, retorno_dias: Number((e.target as HTMLSelectElement).value) }); setSaved(false); }}
            >
              {[15, 30, 45, 60, 90].map((d) => (
                <option key={d} value={d}>{d} dias</option>
              ))}
            </select>
            <p className="text-xs text-muted-foreground">Quem passar desse tempo sem aparecer entra na lista "Hora de voltar" em Mensagens.</p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-lg">Pix e sinal</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="cfg-pix-chave">Chave Pix da barbearia</Label>
            <Input
              id="cfg-pix-chave" maxLength={77} autoComplete="off"
              placeholder="CPF/CNPJ, celular com +55, e-mail ou chave aleatória"
              value={form.pix_chave}
              onChange={(e) => { setForm({ ...form, pix_chave: (e.target as HTMLInputElement).value }); setSaved(false); }}
            />
            <p className="text-xs text-muted-foreground">É para esta chave que o cliente paga. Sem chave, a agenda não mostra Pix.</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="cfg-pix-nome">Nome do recebedor</Label>
              <Input
                id="cfg-pix-nome" maxLength={25} placeholder="Como aparece no app do banco"
                value={form.pix_nome}
                onChange={(e) => { setForm({ ...form, pix_nome: (e.target as HTMLInputElement).value }); setSaved(false); }}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cfg-pix-cidade">Cidade</Label>
              <Input
                id="cfg-pix-cidade" maxLength={15} placeholder="Ex.: SAO PAULO"
                value={form.pix_cidade}
                onChange={(e) => { setForm({ ...form, pix_cidade: (e.target as HTMLInputElement).value }); setSaved(false); }}
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cfg-sinal-tipo">Exigir sinal ao agendar</Label>
            <select
              id="cfg-sinal-tipo"
              className="flex h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={form.sinal_tipo}
              onChange={(e) => { setForm({ ...form, sinal_tipo: (e.target as HTMLSelectElement).value as Settings["sinal_tipo"] }); setSaved(false); }}
            >
              <option value="nenhum">Sem sinal</option>
              <option value="fixo">Valor fixo em R$</option>
              <option value="percentual">% do valor do agendamento</option>
            </select>
          </div>
          {form.sinal_tipo !== "nenhum" && (
            <div className="space-y-1.5">
              <Label htmlFor="cfg-sinal-valor">{form.sinal_tipo === "fixo" ? "Valor do sinal (R$)" : "Percentual do sinal (%)"}</Label>
              <Input
                id="cfg-sinal-valor" type="number" min={0} step={form.sinal_tipo === "fixo" ? 1 : 5}
                value={form.sinal_valor}
                onChange={(e) => { setForm({ ...form, sinal_valor: Number((e.target as HTMLInputElement).value) || 0 }); setSaved(false); }}
              />
              <p className="text-xs text-muted-foreground">
                O cliente recebe o Pix copia-e-cola do sinal ao agendar. Você confirma o recebimento à mão no detalhe do agendamento.
              </p>
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            Sem chave Pix, o sinal não é cobrado: o horário segue normal e o painel avisa.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-lg">Clube de assinaturas</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <label className="flex min-h-12 cursor-pointer items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={form.clube_ativo}
              onChange={(e) => { setForm({ ...form, clube_ativo: (e.target as HTMLInputElement).checked }); setSaved(false); }}
              className="h-5 w-5 accent-emerald-700"
            />
            Clube ativo
          </label>
          {form.clube_ativo && (
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="cfg-clube-nome">Nome do clube</Label>
                <Input id="cfg-clube-nome" value={form.clube_nome} onChange={(e) => { setForm({ ...form, clube_nome: (e.target as HTMLInputElement).value }); setSaved(false); }} placeholder="Ex.: Clube do Corte" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cfg-clube-preco">Preço mensal (R$)</Label>
                <Input id="cfg-clube-preco" type="number" min={0} step={1} value={form.clube_preco} onChange={(e) => { setForm({ ...form, clube_preco: Number((e.target as HTMLInputElement).value) || 0 }); setSaved(false); }} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cfg-clube-cortes">Cortes inclusos / mês</Label>
                <Input id="cfg-clube-cortes" type="number" min={0} max={31} value={form.clube_cortes_mes} onChange={(e) => { setForm({ ...form, clube_cortes_mes: Number((e.target as HTMLInputElement).value) || 0 }); setSaved(false); }} />
              </div>
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            O assinante marca os serviços inclusos sem pagar na hora (valor 0, registrado como cortesia). O pagamento mensal do clube é registrado à mão, no detalhe do cliente, sem cobrança automática.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-lg">Folgas por barbeiro</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {staffMembers.length === 0 && (
            <p className="text-sm text-muted-foreground">Nenhum profissional cadastrado ainda.</p>
          )}
          {staffMembers.map((s) => (
            <div key={s.id}>
              <p className="mb-2 text-sm font-medium">{s.name}</p>
              <div className="flex flex-wrap gap-2">
                {DIAS.map((rotulo, dia) => {
                  const folga = folgas.find((f) => f.staff_id === s.id && f.dia_semana === dia);
                  const tem = !!folga;
                  return (
                    <button
                      key={dia}
                      onClick={() => toggleFolga(s.id, dia, tem, folga?.id)}
                      className={`min-h-12 rounded-full px-4 text-sm font-medium transition-all active:scale-95 ${
                        tem ? "bg-amber-100 text-amber-800 ring-2 ring-amber-500" : "bg-secondary text-secondary-foreground"
                      }`}
                    >
                      {rotulo}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">Toque no dia para marcar a folga fixa de {s.name.split(" ")[0]}. nesses dias ele não aparece na agenda.</p>
            </div>
          ))}
        </CardContent>
      </Card>

      <PinCard />

      <Separator />
      <p className="text-xs text-muted-foreground">
        As configurações valem para esta barbearia e aparecem na página pública de agendamento.
      </p>
    </div>
  );
}

/** PIN do painel: criar ou trocar (6 a 8 dígitos), confirmando com o PIN atual ou a senha da conta. */
function PinCard() {
  const [atual, setAtual] = useState("");
  const [novo, setNovo] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; texto: string } | null>(null);
  const [salvando, setSalvando] = useState(false);

  async function trocar() {
    const pinNovo = novo.replace(/\D/g, "");
    if (pinNovo.length < 6 || pinNovo.length > 8) {
      setMsg({ ok: false, texto: "O PIN novo precisa ter de 6 a 8 dígitos, só números." });
      return;
    }
    if (!atual) {
      setMsg({ ok: false, texto: "Digite o PIN atual ou a senha da conta." });
      return;
    }
    setSalvando(true);
    setMsg(null);
    try {
      // Só dígitos: pode ser o PIN atual; com letras, é a senha da conta.
      const ehPin = /^\d{4,8}$/.test(atual);
      await ownerTrocarPin(ehPin ? { pin_novo: pinNovo, pin_atual: atual, senha: atual } : { pin_novo: pinNovo, senha: atual });
      setAtual("");
      setNovo("");
      setMsg({ ok: true, texto: "PIN salvo. Os outros aparelhos vão pedir para entrar de novo." });
    } catch (err) {
      setMsg({ ok: false, texto: friendlyMessage(err) });
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-lg">PIN do painel</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="cfg-pin-atual">PIN atual ou senha da conta</Label>
            <Input id="cfg-pin-atual" type="password" autoComplete="current-password" value={atual}
              onChange={(e) => setAtual((e.target as HTMLInputElement).value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cfg-pin-novo">PIN novo (6 a 8 dígitos)</Label>
            <Input id="cfg-pin-novo" type="password" inputMode="numeric" autoComplete="new-password" maxLength={8} value={novo}
              onChange={(e) => setNovo((e.target as HTMLInputElement).value)} />
          </div>
        </div>
        {msg && <p role="status" className={`text-sm ${msg.ok ? "text-emerald-700" : "text-red-700"}`}>{msg.texto}</p>}
        <Button onClick={trocar} disabled={salvando} className="min-h-12">
          {salvando ? "Salvando..." : "Salvar PIN"}
        </Button>
      </CardContent>
    </Card>
  );
}
