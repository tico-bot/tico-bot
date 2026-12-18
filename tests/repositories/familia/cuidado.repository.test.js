'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { criarFilhoRepository } = require('../../../src/repositories/familia/filho.repository');

const GRUPO = '120363000000000101@g.us';
const PAI_A = '5511999999991@s.whatsapp.net';
const FILHO_ID = '507f1f77bcf86cd799439011';

test('cuidado exige identidade do responsável E cooldown na mesma actualização atómica', async () => {
  let chamada;
  const model = {
    find() { return Promise.resolve([]); },
    findOne() { return Promise.resolve(null); },
    countDocuments() { return Promise.resolve(0); },
    create() { return Promise.resolve({}); },
    findOneAndUpdate(filtro, atualizacao, opcoes) {
      chamada = { filtro, atualizacao, opcoes };
      return Promise.resolve({ _id: FILHO_ID });
    },
  };
  const repository = criarFilhoRepository({ Filho: model });
  const agora = new Date('2026-12-18T16:00:00.000Z');
  const cooldownMs = 20 * 60 * 60 * 1000;

  await repository.aplicarCuidadoAtomico({
    idGrupo: GRUPO,
    filhoId: FILHO_ID,
    identidades: [PAI_A, '123456789012345@lid'],
    agora,
    cooldownMs,
  });

  assert.equal(chamada.filtro.idGrupo, GRUPO);
  assert.equal(chamada.filtro._id, FILHO_ID);
  assert.deepEqual(chamada.filtro.$and[0], {
    $or: [
      { jidA: { $in: [PAI_A, '123456789012345@lid'] } },
      { jidB: { $in: [PAI_A, '123456789012345@lid'] } },
    ],
  });
  assert.deepEqual(chamada.filtro.$and[1], {
    $or: [
      { ultimoCuidado: null },
      { ultimoCuidado: { $lte: new Date(agora.getTime() - cooldownMs) } },
    ],
  });
  assert.equal(Array.isArray(chamada.atualizacao), true);
  assert.equal(chamada.atualizacao[0].$set.felicidade.$min[0], 100);
  assert.equal(chamada.atualizacao[0].$set.fome.$min[0], 100);
  assert.equal(chamada.atualizacao[0].$set.ultimoCuidado.getTime(), agora.getTime());
  assert.equal(chamada.opcoes.returnDocument, 'after');
});
