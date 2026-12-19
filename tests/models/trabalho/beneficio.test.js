'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const BeneficioTrabalho = require('../../../src/models/trabalho/BeneficioTrabalho');

test('benefício recorrente exige empresa, contrato, categoria e valor', async () => {
  const valido = new BeneficioTrabalho({
    idGrupo: '120363000000000000@g.us',
    empresaId: '507f1f77bcf86cd799439011',
    contratoId: '507f1f77bcf86cd799439012',
    empresaNome: 'Tico Serviços',
    funcionarioJid: '5511999999999@s.whatsapp.net',
    tipo: 'alimentacao',
    nome: 'Vale-alimentação',
    valor: 150,
    proximoPagamentoTurno: 30,
    criadoPorJid: '5521888888888@s.whatsapp.net',
  });
  await valido.validate();
  assert.equal(valido.status, 'ativo');
  assert.equal(valido.intervaloTurnos, 30);
  assert.equal(valido.pagamentosRealizados, 0);

  const invalido = new BeneficioTrabalho({ valor: 0 });
  const erro = await invalido.validate().then(() => null, falha => falha);
  assert.ok(erro.errors.contratoId);
  assert.ok(erro.errors.tipo);
  assert.ok(erro.errors.valor);
  assert.deepEqual(BeneficioTrabalho.schema.path('tipo').enumValues, ['alimentacao']);
});
