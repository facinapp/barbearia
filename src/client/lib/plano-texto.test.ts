import assert from "node:assert/strict";
import { test } from "node:test";
import { diaDoMes, nomeDoMes, quandoNoNegocio, resumoDoPlano } from "./plano-texto.ts";
import type { Plano } from "../types.ts";

const base: Plano = {
  plano: "gratis", estado: "livre", mes: "2026-12", reinicia_em: "2027-01-01",
  uso: 12, teto: 60, restante: 48, carencia: null, carencia_horas: 72, teto_gratis: 60,
  pode_criar_agendamento: true,
  recursos: { planilha_do_dia: false, venda_produtos: false, sem_marca_facin: false },
  acessos_painel: 1, unidades: 1, ativado_em: "", suporte_link: null, cobranca: "manual", upgrade_disponivel: false,
};

test("plano-texto: datas na linguagem da barbearia", () => {
  assert.equal(nomeDoMes("2026-12"), "dezembro");
  assert.equal(diaDoMes("2027-01-01"), "1º de janeiro");
  assert.equal(diaDoMes("2027-03-15"), "15 de março");
  // 18:00 UTC = 15:00 em São Paulo.
  assert.equal(quandoNoNegocio("2026-12-12T18:00:00.000Z"), "sábado, 12/12 às 15:00");
});

test("plano-texto: cada estado explica o que acontece, sem preço", () => {
  const livre = resumoDoPlano(base);
  assert.equal(livre.uso, "12 de 60 agendamentos concluídos em dezembro");
  assert.equal(livre.percentual, 20);
  assert.equal(livre.tom, "tranquilo");

  const carencia = resumoDoPlano({
    ...base, estado: "carencia", uso: 60, restante: 0,
    carencia: { inicio: "2026-12-10T18:00:00.000Z", fim: "2026-12-13T18:00:00.000Z", horas_restantes: 1 },
  });
  assert.match(carencia.detalhe, /domingo, 13\/12 às 15:00 \(1 hora\)/);
  assert.match(carencia.detalhe, /1º de janeiro/);

  const pausado = resumoDoPlano({ ...base, estado: "pausado", uso: 61, restante: 0, pode_criar_agendamento: false });
  assert.match(pausado.detalhe, /o caixa e os atendimentos seguem normais/);
  assert.equal(pausado.percentual, 100);

  const pago = resumoDoPlano({ ...base, plano: "pago", estado: "pago", teto: null, restante: null, uso: 1 });
  assert.equal(pago.uso, "1 agendamento concluído em dezembro");
  assert.equal(pago.percentual, null);

  for (const r of [livre, carencia, pausado, pago]) {
    const texto = `${r.titulo} ${r.uso} ${r.detalhe}`;
    assert.equal(/R\$|cobran|—/.test(texto), false, texto);
  }
});
