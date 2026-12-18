'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { criarFilhoRepository } = require('../../../src/repositories/familia/filho.repository');

const GRUPO = '120363000000000101@g.us';
const PAI = '5511999999999@s.whatsapp.net';
const FILHO_ID = '507f1f77bcf86cd799439011';

test('renomeação é condicional ao grupo, ao filho e à identidade de um dos responsáveis', async () => {
  let chamada;
  const model = {
    find() { return Promise.resolve([]); },
    findOne() { return Promise.resolve(null); },
    countDocuments() { return Promise.resolve(0); },
    create() { return Promise.resolve({}); },
    findOneAndUpdate(filtro, atualizacao, opcoes) {
      chamada = { filtro, atualizacao, opcoes };
      return Promise.resolve({ _id: FILHO_ID, nome: 'Luna' });
    },
  };
  const repository = criarFilhoRepository({ Filho: model });

  const resultado = await repository.renomearPorResponsavel({
    idGrupo: GRUPO,
    filhoId: FILHO_ID,
    identidades: [PAI],
    nome: 'Luna',
  });

  assert.equal(resultado.nome, 'Luna');
  assert.deepEqual(chamada.filtro, {
    idGrupo: GRUPO,
    _id: FILHO_ID,
    $or: [
      { jidA: { $in: [PAI] } },
      { jidB: { $in: [PAI] } },
    ],
  });
  assert.deepEqual(chamada.atualizacao, { $set: { nome: 'Luna' } });
  assert.equal(chamada.opcoes.runValidators, true);
  assert.equal(chamada.opcoes.returnDocument, 'after');
});

test('renomeação não executa query se grupo, filho ou identidade estiverem ausentes', async () => {
  let chamadas = 0;
  const model = {
    find() { return Promise.resolve([]); },
    findOne() { return Promise.resolve(null); },
    countDocuments() { return Promise.resolve(0); },
    create() { return Promise.resolve({}); },
    findOneAndUpdate() {
      chamadas++;
      return Promise.resolve(null);
    },
  };
  const repository = criarFilhoRepository({ Filho: model });

  assert.equal(await repository.renomearPorResponsavel({
    idGrupo: 'privado@s.whatsapp.net', filhoId: FILHO_ID, identidades: [PAI], nome: 'Luna',
  }), null);
  assert.equal(await repository.renomearPorResponsavel({
    idGrupo: GRUPO, filhoId: null, identidades: [PAI], nome: 'Luna',
  }), null);
  assert.equal(await repository.renomearPorResponsavel({
    idGrupo: GRUPO, filhoId: FILHO_ID, identidades: [], nome: 'Luna',
  }), null);
  assert.equal(chamadas, 0);
});
