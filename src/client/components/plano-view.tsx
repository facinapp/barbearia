/**
 * Plano da barbearia no painel: cartão de uso (Painel), tela "Plano" e o
 * aviso dos recursos do plano pago. Nenhuma tela mostra preço: o preço e a
 * cobrança ficam no thelinkpays. Com ele ligado, "Fazer upgrade" abre o
 * pagamento lá e a volta cai em /plano?voltou_do_upgrade=1, que atualiza o
 * plano na hora. Sem ele, a ativação é manual, com o suporte.
 */
import { useEffect, useState } from "preact/hooks";
import { useApp } from "../context";
import { api } from "../api";
import { friendlyMessage } from "../lib/friendly-message";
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

const gratisItens = (teto: number | null) => [
  "Agenda online e página da barbearia",
  "Confirmação e lembrete pelo WhatsApp, você toca e envia",
  "Caixa do dia com comissões",
  teto === null ? "Agendamentos concluídos no mês dentro do limite do plano" : `Até ${teto} agendamentos concluídos por mês`,
  "1 acesso ao painel",
  "Linha \"Agendamento feito com o facin\" na sua página",
];

const PAGO = [
  "Tudo do grátis, sem limite de agendamentos no mês",
  "Planilha do dia para imprimir ou salvar",
  "Venda de produtos com controle de estoque",
  "Sua página sem a marca do facin",
  "Acessos extras ao painel e outras unidades, ativados com o suporte",
];

function etapaAtual(p: Plano): number {
  if (p.estado === "carencia") return 1;
  if (p.estado === "pausado") return 2;
  return 0;
}

/** Volta do pagamento no thelinkpays: pede o plano novo antes de mostrar. */
function useVoltaDoUpgrade(fetchPlano: () => Promise<void>) {
  const [aviso, setAviso] = useState<string | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (!params.has("voltou_do_upgrade")) return;
    params.delete("voltou_do_upgrade");
    const resto = params.toString();
    window.history.replaceState(null, "", window.location.pathname + (resto ? `?${resto}` : ""));
    setAviso("Conferindo o seu plano...");
    api<{ plano: { plano: string } }>("POST", "/api/plano/atualizar")
      .then(async (r) => {
        await fetchPlano();
        setAviso(r.plano.plano === "pago"
          ? "Pronto! O plano pago já está ativo."
          : "Ainda não recebemos a confirmação do pagamento. Se você concluiu agora, atualize esta página em alguns minutos.");
      })
      .catch(() => setAviso("Não consegui conferir o plano agora. Atualize a página em alguns minutos."));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return aviso;
}

function BotaoUpgrade() {
  const [abrindo, setAbrindo] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  async function abrir() {
    setAbrindo(true);
    setErro(null);
    try {
      const { url } = await api<{ url: string }>("POST", "/api/plano/upgrade");
      window.location.href = url;
    } catch (err) {
      setErro(friendlyMessage(err));
      setAbrindo(false);
    }
  }
  return (
    <div className="w-full space-y-2 sm:w-auto">
      <Button className="min-h-12 w-full sm:w-auto" onClick={abrir} disabled={abrindo}>
        <ArrowUpRight className="h-4 w-4" />
        {abrindo ? "Abrindo o pagamento..." : "Fazer upgrade"}
      </Button>
      {erro && <p role="alert" className="text-sm text-red-700">{erro}</p>}
    </div>
  );
}

export function PlanoView() {
  const { plano, fetchPlano, loading } = useApp();
  const avisoVolta = useVoltaDoUpgrade(fetchPlano);

  if (!plano) {
    if (loading) return <PageSkeleton rows={3} />;
    return (
      <div className="p-4 sm:p-6">
        <StateError message="Não consegui carregar o plano agora." onRetry={() => { fetchPlano().catch(() => {}); }} />
      </div>
    );
  }

  const pago = plano.plano === "pago";
  const thelinkpays = plano.cobranca === "thelinkpays";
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

      {avisoVolta && (
        <div role="status" className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">{avisoVolta}</div>
      )}

      <PlanoResumoCard comAtalho={false} />

      {!pago && plano.teto_gratis !== null && (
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
          { nome: "Grátis", itens: gratisItens(plano.teto_gratis), atual: !pago },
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
                  {plano.unidades} {plano.unidades === 1 ? "unidade" : "unidades"}.{" "}
                  {thelinkpays
                    ? "A assinatura é cobrada pelo thelinkpays, e é lá que você muda ou cancela."
                    : "Para mudar, fale com o suporte do facin."}
                </p>
              </>
            ) : thelinkpays ? (
              <>
                <p className="font-bold">Quer o plano pago?</p>
                <p className="text-sm text-muted-foreground">
                  A assinatura é cobrada pelo thelinkpays. Você paga lá e volta para cá com o plano ativo.
                </p>
              </>
            ) : (
              <>
                <p className="font-bold">Quer ativar o plano pago?</p>
                <p className="text-sm text-muted-foreground">
                  A ativação é feita com você pelo suporte do facin. Nada é cobrado automaticamente.
                </p>
              </>
            )}
          </div>
          {plano.upgrade_disponivel && <BotaoUpgrade />}
          {!plano.upgrade_disponivel && plano.suporte_link && (
            <Button asChild className="min-h-12 w-full sm:w-auto">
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
