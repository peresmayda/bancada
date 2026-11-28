import test from 'node:test';
import assert from 'node:assert/strict';
import { app } from './support/app.mjs';

function setup() {
  const context = app(), { api } = context, state = api.getState();
  state.config.formas = [{ id: 'acordo', nome: 'Entrada negociada', tipo: 'entrada', taxa: 3, desconto: 0, parcelas: 7 }];
  state.config.imposto = 6;
  const q = api.newDraft();
  Object.assign(q, { titulo: 'Projeto teste negociação', contato: { nome: 'Cliente teste' }, prazoDias: 45, horasOficina: 16,
    condicoes: ['acordo'], rtPct: 5, entradaPct: 30, entradaParcelas: 7 });
  state.orcamentos.push(q);
  q.proposta = api.proposalData(q, '2026-11-28');
  assert.equal(q.proposta.error, undefined);
  q.status = 'enviado';
  return { ...context, state, q };
}

test('aprovação usa valor negociado nas parcelas, comissão e lucro sem alterar a proposta enviada', () => {
  const { api, state, q } = setup(), snapshot = JSON.stringify(q.proposta), cost = q.proposta.calc.custo;
  const project = api.aprovar(q, { formaId: 'acordo', data: '2026-11-28', primeira: '2026-12-28', entrega: '2027-01-28', valorFinal: 1250.03 });
  assert.equal(project.valor, 1250.03);
  assert.ok(Math.abs(project.sobra - (1250.03 * .86 - cost)) < 1e-8);
  assert.equal(Math.round(state.receber.reduce((sum, r) => sum + r.bruto, 0) * 100), 125003);
  assert.equal(state.receber.length, 8);
  assert.equal(state.receber[0].bruto, 375.01);
  assert.equal(state.pagar.find(p => p.obraId === project.id).valor, 62.5);
  assert.equal(JSON.stringify(q.proposta), snapshot);
  assert.equal(q.aprovacao.valorFinal, 1250.03);
  assert.equal(q.aprovacao.valorOriginal, q.proposta.condicoes[0].preco);
  assert.match(api.proposalHTML(q), /Investimento acordado/);
  assert.match(api.proposalHTML(q), /1\.250,03/);
  assert.ok(api.readBackup(JSON.stringify({ format: 'bancada-backup', version: 1, state })).orcamentos[0].aprovacao);
});

test('valores inválidos não criam projeto, cliente, comissão nem cobrança', () => {
  for (const value of ['', 0, -1, 1.001, Infinity, 'abc']) {
    const { api, state, q } = setup();
    assert.equal(api.aprovar(q, { formaId: 'acordo', data: '2026-11-28', valorFinal: value }), null);
    assert.equal(state.obras.length, 0);
    assert.equal(state.receber.length, 0);
    assert.equal(state.pagar.length, 0);
    assert.equal(state.clientes.length, 0);
    assert.equal(q.status, 'enviado');
  }
});

test('dica separa margem mínima, lucro positivo e cobertura de custos por forma de pagamento', () => {
  const { api, state } = setup();
  state.config.margemMinima = 20;
  const c = { custo: 1000, imp: .1, rt: .05 };
  const condition = { preco: 2000, forma: { nome: 'Cartão', taxa: 5 } };
  const room = api.discountRoom(c, condition);
  assert.equal(room.safe, 333.33);
  assert.equal(room.positive, 749.99);
  assert.equal(room.breakEven, 1250);
  assert.ok(api.negotiation(c, condition, 2000 - room.safe).margemEf >= 20);
  assert.ok(api.negotiation(c, condition, 2000 - room.positive).sobra > 0);
  assert.ok(Math.abs(api.negotiation(c, condition, room.breakEven).sobra) < 1e-8);
  assert.ok(api.discountRoom(c, { ...condition, forma: { taxa: 0 } }).safe > room.safe);
  assert.equal(api.discountRoom(c, { ...condition, preco: 1100 }).positive, 0);
  assert.match(api.discountAdvice(c, [condition]), /333,33/);
});

test('excluir cancelado oculta listas, mantém vínculos e permite recuperar sem reaprovar', () => {
  const { api, state, q, window } = setup();
  assert.ok(api.archiveCancelledQuote(q.id).error);
  const project = api.aprovar(q, { formaId: 'acordo', data: '2026-11-28', primeira: '2026-12-28', entrega: '2027-01-28' });
  assert.ok(api.archiveCancelledQuote(q.id).error);
  api.cancelApprovedQuote(q.id, 'Teste', true);
  const ledger = JSON.stringify([state.receber, state.pagar]);
  assert.ok(api.archiveCancelledQuote(q.id).deleted);
  assert.equal(q.status, 'cancelado');
  assert.equal(state.obras[0].quoteId, q.id);
  assert.equal(JSON.stringify([state.receber, state.pagar]), ledger);
  assert.doesNotMatch(api.vOrcamentos(), /Projeto teste negociação/);
  assert.doesNotMatch(api.vObras(), /Projeto teste negociação/);
  assert.doesNotThrow(() => api.dCaixinhas());
  assert.doesNotMatch(api.dCaixinhas(), /Projeto teste negociação/);
  assert.equal(api.quoteTrashCount(), 1);
  api.showQuoteTrash(); assert.match(window.modal.body, /Projeto teste negociação/);
  assert.ok(api.restoreQuoteRecord(q.id).restored);
  assert.equal(q.status, 'cancelado');
  assert.equal(project.ocultoEm, undefined);
  assert.match(api.vOrcamentos(), /Projeto teste negociação/);
  assert.equal(api.quoteTrashCount(), 0);
});
