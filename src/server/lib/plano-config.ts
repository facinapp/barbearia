/**
 * Plano da barbearia: o ÚNICO ponto de configuração de teto, carência,
 * acessos e valores. Mudou a decisão comercial, muda aqui e só aqui.
 *
 * Os valores em `PRECO_PROPOSTO` são PROPOSTA aguardando a decisão final do
 * dono do facin. Nenhuma tela mostra preço e nada é cobrado automaticamente:
 * nesta onda a ativação do plano pago é manual (suporte), registrada no D1.
 */

/** Métrica de sucesso do segmento: agendamentos concluídos no mês. */
export const METRICA_PLANO = "agendamentos_concluidos" as const;

/** Teto mensal do plano grátis, contado só na conclusão do atendimento. */
export const TETO_GRATIS_MES = 60;

/** Fração do teto a partir da qual o painel avisa que está perto. */
export const AVISO_PERTO_DO_TETO = 0.8;

/** Carência depois de atingir o teto: tudo segue funcionando nesse tempo. */
export const CARENCIA_HORAS = 72;

/** Acessos ao painel incluídos em cada plano (add-on soma no pago). */
export const ACESSOS_PAINEL = { gratis: 1, pago: 1 } as const;

/** Unidades incluídas em cada plano (add-on soma no pago). */
export const UNIDADES = { gratis: 1, pago: 1 } as const;

/**
 * Recursos que o plano pago destrava (plano do segmento, seção "feature
 * gating"). Caixa, agenda e leitura de dados NUNCA entram aqui.
 */
export const RECURSOS_PAGOS = [
  "planilha_do_dia",
  "venda_produtos",
  "sem_marca_facin",
] as const;

/** Add-ons avulsos permitidos (sem pacote de volume: o pago é ilimitado). */
export const ADDONS = ["usuario_extra", "unidade_extra"] as const;

/** PROPOSTA de preço em R$, aguardando decisão. Não exibir ao cliente final. */
export const PRECO_PROPOSTO = {
  status: "proposta",
  pago_mensal: 29.9,
  pago_anual_por_mes: 23.9,
  usuario_extra_mensal: 9.9,
  unidade_extra_mensal: 19.9,
} as const;

export type Recurso = (typeof RECURSOS_PAGOS)[number];
