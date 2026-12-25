/**
 * Plano da barbearia: carência, acessos e recursos pagos.
 *
 * Com o thelinkpays ligado (core/cobranca.ts), o preço e o limite do grátis
 * são definidos lá, em Studio › Apps (`plan.limits.agendamentos_mes`), e
 * nenhum número daqui vale para isso. O `TETO_GRATIS_MES` abaixo só vale no
 * plano manual (local, testes, staging sem chave), em que a ativação do
 * pago é feita pelo suporte e registrada no D1.
 */

/** Nome da métrica do plano grátis no thelinkpays (Studio › Apps). */
export const METRICA_THELINKPAYS = "agendamentos_mes";

/** Métrica de sucesso do segmento: agendamentos concluídos no mês. */
export const METRICA_PLANO = "agendamentos_concluidos" as const;

/** Teto mensal do grátis NO PLANO MANUAL (sem thelinkpays), contado na conclusão. */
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

export type Recurso = (typeof RECURSOS_PAGOS)[number];
