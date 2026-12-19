'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const AfastamentoTrabalho = require('../../../src/models/trabalho/AfastamentoTrabalho');

test('afastamento de férias exige contrato, empresa, funcionário e código', async () => {
  const valido = new AfastamentoTrabalho({
    idGrupo: '120363000000000000@g.us',
    contratoId: '507f1f77bcf86cd799439011',
    empresaId: '507f1f77bcf86cd799439012',
    empresaNome: 'Tico Serviços',
    funcionarioJid: '5511999999999@s.whatsapp.net',
    funcionarioAliases: ['5511999999999@s.whatsapp.net'],
    codigo: 'a1b2c3d4',
    dias: 3,
  });
  await valido.validate();
  assert.equal(valido.status, 'solicitado');
  assert.equal(valido.controleAberto, true);
  assert.equal(valido.tipo, 'ferias');
  assert.deepEqual(valido.mensagemIds, []);

  const invalido = new AfastamentoTrabalho({ dias: 40 });
  const erro = await invalido.validate().then(() => null, falha => falha);
  assert.ok(erro.errors.contratoId);
  assert.ok(erro.errors.codigo);
  assert.ok(erro.errors.dias);
});
