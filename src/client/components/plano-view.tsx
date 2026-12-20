/**
 * Plano da barbearia no painel: cartão de uso (Painel), tela "Plano" e o
 * aviso dos recursos do plano pago. Nenhuma tela mostra preço: o plano pago
 * é assinado no thelinkpays (botão "Assinar o plano pago"), que mostra o
 * valor. Sem o thelinkpays ligado, a ativação segue manual, com o suporte.
 */
import { useEffect, useState } from "preact/hooks";
import { useApp } from "../context";
import { api } from "../api";
import { ArrowUpRight, Check, Gauge, Lock, MessageCircle, ShieldCheck } from "lucide-preact";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { PageSkeleton, StateError } from "./page-states";
import { diaDoMes, resumoDoPlano, type TomPlano } from "../lib/plano-texto";
import type { Plano } from "../types";

const TOM: Record<TomPlano, { card: string; titulo: string; barra: string; icone: string }> = {
  tranquilo: { card: "", titulo: "text-foreground", barra: "bg-emerald-600", icone: "bg-emerald-50 text-emerald-700" },
  atencao: { card: "border-amber-300 bg-amber-50/70", titulo: "text-amber-900", barra: "bg-amber-500", icone: "bg-amber-100 text-amber-800" },
  pausado: { card: "border-red-200 bg-red-50/60", titulo: "text-red-900", barra: "bg-red-500", icone: "bg-red-100 text-red-800" },
  pago: { card: "border-emerald-200 bg-emerald-50/60", titulo: "text-emerald-900", barra: "bg-emerald-600", icone: "bg-emerald-700 text-white" },
};

function BarraDeUso({ plano, classe }: { plano: Plano; classe: string }) {
  const r = resumoDoPlano(plano);
  if (r.percentual === null) return null;
  return (
    <div
      role="progressbar"
      aria-label="Uso do plano grátis neste mês"
      aria-valuemin={0}
      aria-valuemax={plano.teto ?? 0}
      aria-valuenow={Math.min(plano.uso, plano.teto ?? 0)}
      className="h-2.5 w-full overflow-hidden rounded-full bg-black/10"
    >
      <div className={cn("h-full rounded-full transition-all", classe)} style={{ width: `${Math.max(r.percentual, 2)}%` }} />
    </div>
  );
}

/** Cartão de uso do mês. No Painel vem compacto, com atalho para a tela do plano. */
export function PlanoResumoCard({ comAtalho = true }: { comAtalho?: boolean }) {
  const { plano, navigate } = useApp();
  if (!plano) return null;
  const r = resumoDoPlano(plano);
  const tom = TOM[r.tom];
  const aviso = r.tom === "atencao" || r.tom === "pausado";
  return (
    <Card className={tom.card} role={aviso ? "status" : undefined}>
      <CardContent className="flex flex-wrap items-center gap-4 p-5">
        <div className={cn("flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl", tom.icone)}>
          {r.tom === "pago" ? <ShieldCheck className="h-6 w-6" /> : <Gauge className="h-6 w-6" />}
        </div>
        <div className="min-w-0 flex-1 space-y-2">
          <div>
            <p className={cn("font-bold", tom.titulo)}>{r.titulo}</p>
            <p className="text-sm font-medium">{r.uso}</p>
          </div>
          <BarraDeUso plano={plano} classe={tom.barra} />
          <p className="text-sm text-muted-foreground">{r.detalhe}</p>
        </div>
        {comAtalho && (
          <Button variant={aviso ? "default" : "outline"} className="min-h-12 w-full sm:w-auto" onClick={() => navigate("/plano")}>
            Ver plano
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

/** Aviso no lugar de um recurso do plano pago. Calmo, sem esconder o motivo. */
export function RecursoPagoAviso({ titulo, descricao }: { titulo: string; descricao: string }) {
  const { navigate } = useApp();
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-dashed p-4">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">
        <Lock className="h-5 w-5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">{titulo}</p>
        <p className="text-sm text-muted-foreground">{descricao}</p>
      </div>
      <Button variant="outline" className="min-h-12 w-full sm:w-auto" onClick={() => navigate("/plano")}>
        Ver o plano pago
      </Button>
    </div>
  );
}

const NUNCA_TRAVA = [
  "Caixa do dia, formas de pagamento e comissões",
  "Agenda já marcada e atendimentos em andamento",
  "Concluir, cancelar e remarcar atendimentos",
  "Ver clientes, histórico e mensagens",
];

const gratis = (teto: number) => [
  "Agenda online e página da barbearia",
  "Confirmação e lembrete pelo WhatsApp, você toca e envia",
  "Caixa do dia com comissões",
  `Até ${teto} agendamentos concluídos por mês`,
  "1 acesso ao painel",
  "Linha \"Agendamento feito com o facin\" na sua página",
];

const PAGO = [
  "Tudo do grátis, sem limite de agendamentos no mês",
  "Planilha do dia para imprimir ou salvar",
  "Venda de produtos com controle de estoque",
  "Sua página sem a marca do facin",
  "Acessos extras ao painel e outras unidades, combinados com o suporte",
];

function etapaAtual(p: Plano): number {
  if (p.estado === "carencia") return 1;
  if (p.estado === "pausado") return 2;
  return 0;
}

/** A pessoa voltou do thelinkpays? (`/plano?upgrade=voltou`) */
function voltouDoUpgrade(): boolean {
  try {
    return new URLSearchParams(window.location.search).get("upgrade") === "voltou";
  } catch {
    return false;
  }
}

export function PlanoView() {
  const { plano, fetchPlano, loading } = useApp();
  const [abrindo, setAbrindo] = useState(false);
  const [erroUpgrade, setErroUpgrade] = useState("");
  const [voltou] = useState(voltouDoUpgrade);

  // Na volta do thelinkpays, lê o plano de novo sem a resposta guardada.
  useEffect(() => {
    if (!voltou) return;
    fetchPlano(true).catch(() => {});
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete("upgrade");
      window.history.replaceState(null, "", url.pathname + url.search);
    } catch { /* sem history: segue */ }
  }, [voltou, fetchPlano]);

  async function assinar() {
    setAbrindo(true);
    setErroUpgrade("");
    try {
      const { url } = await api<{ url: string }>("POST", "/api/plano/upgrade");
      window.location.assign(url);
    } catch (err) {
      setErroUpgrade((err as Error).message || "Não consegui abrir a assinatura agora. Tente de novo.");
      setAbrindo(false);
    }
  }

  if (!plano) {
    if (loading) return <PageSkeleton rows={3} />;
    return (
      <div className="p-4 sm:p-6">
        <StateError message="Não consegui carregar o plano agora." onRetry={() => { fetchPlano().catch(() => {}); }} />
      </div>
    );
  }

  const pago = plano.plano === "pago";
  const etapa = etapaAtual(plano);
  const etapas = [
    { titulo: `Até ${plano.teto_gratis} no mês`, texto: "Tudo liberado. Só conta atendimento concluído; marcar, remarcar e cancelar não contam." },
    { titulo: `Chegou a ${plano.teto_gratis}`, texto: `Você ganha ${plano.carencia_horas} horas com tudo funcionando e um aviso aqui no painel.` },
    { titulo: `Depois das ${plano.carencia_horas} horas`, texto: `Só novos agendamentos pausam, até ${diaDoMes(plano.reinicia_em)} ou até ativar o plano pago.` },
  ];

  return (
    <div className="mx-auto max-w-3xl space-y-6 overflow-x-hidden p-4 sm:p-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Plano</h1>
        <p className="mt-0.5 text-sm text-muted-foreground">Uso do mês e o que cada plano libera para a barbearia.</p>
      </div>

      <PlanoResumoCard comAtalho={false} />

      {!pago && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-lg">Como funciona o limite do plano grátis</CardTitle>
          </CardHeader>
          <CardContent>
            <ol className="space-y-3">
              {etapas.map((e, i) => (
                <li
                  key={e.titulo}
                  aria-current={i === etapa ? "step" : undefined}
                  className={cn(
                    "flex gap-3 rounded-2xl border p-3",
                    i === etapa ? "border-primary/40 bg-primary/5" : "border-transparent",
                  )}
                >
                  <span className={cn(
                    "flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold",
                    i === etapa ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
                  )}>
                    {i + 1}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold">
                      {e.titulo}{i === etapa && <span className="ml-2 text-xs font-medium text-primary">você está aqui</span>}
                    </span>
                    <span className="block text-sm text-muted-foreground">{e.texto}</span>
                  </span>
                </li>
              ))}
            </ol>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-lg">O que nunca trava, em nenhum plano</CardTitle>
        </CardHeader>
        <CardContent>
          <ul className="grid gap-2 sm:grid-cols-2">
            {NUNCA_TRAVA.map((t) => (
              <li key={t} className="flex items-start gap-2 text-sm">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
                {t}
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      <div className="grid gap-4 sm:grid-cols-2">
        {[
          { nome: "Grátis", itens: gratis(plano.teto_gratis), atual: !pago },
          { nome: "Pago", itens: PAGO, atual: pago },
        ].map((col) => (
          <Card key={col.nome} className={col.atual ? "border-primary/50 shadow-md" : ""}>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center justify-between gap-2 text-lg">
                {col.nome}
                {col.atual && <span className="rounded-full bg-primary px-3 py-1 text-xs font-semibold text-primary-foreground">Seu plano</span>}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="space-y-2">
                {col.itens.map((t) => (
                  <li key={t} className="flex items-start gap-2 text-sm">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                    {t}
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card className="bg-muted/40">
        <CardContent className="flex flex-wrap items-center gap-4 p-5">
          <div className="min-w-0 flex-1">
            {pago ? (
              <>
                <p className="font-bold">Plano pago ativo</p>
                <p className="text-sm text-muted-foreground">
                  {plano.acessos_painel} {plano.acessos_painel === 1 ? "acesso" : "acessos"} ao painel e{" "}
                  {plano.unidades} {plano.unidades === 1 ? "unidade" : "unidades"}. Para mudar, fale com o suporte do facin.
                </p>
              </>
            ) : plano.upgrade_disponivel ? (
              <>
                <p className="font-bold">{voltou ? "Assinou agora há pouco?" : "Quer agendamentos sem limite?"}</p>
                <p className="text-sm text-muted-foreground">
                  {voltou
                    ? "Se a assinatura já foi confirmada, o plano pago aparece aqui em até um minuto. Se não aparecer, toque em Assinar de novo para conferir."
                    : "A assinatura é feita no thelinkpays, que mostra o valor antes de você pagar. Depois você volta para cá com o plano pago ativo."}
                </p>
                {erroUpgrade && <p role="alert" className="mt-2 text-sm font-medium text-red-700">{erroUpgrade}</p>}
              </>
            ) : (
              <>
                <p className="font-bold">Quer ativar o plano pago?</p>
                <p className="text-sm text-muted-foreground">
                  A ativação é feita com você pelo suporte do facin. O valor ainda está sendo definido e nada é cobrado automaticamente.
                </p>
              </>
            )}
          </div>
          {!pago && plano.upgrade_disponivel && (
            <Button className="min-h-12 w-full sm:w-auto" onClick={assinar} disabled={abrindo}>
              <ArrowUpRight className="h-4 w-4" />
              {abrindo ? "Abrindo o thelinkpays..." : "Assinar o plano pago"}
            </Button>
          )}
          {plano.suporte_link && (
            <Button asChild variant={!pago && plano.upgrade_disponivel ? "outline" : "default"} className="min-h-12 w-full sm:w-auto">
              <a href={plano.suporte_link} target="_blank" rel="noopener noreferrer">
                <MessageCircle className="h-4 w-4" />
                Falar com o suporte
              </a>
            </Button>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
