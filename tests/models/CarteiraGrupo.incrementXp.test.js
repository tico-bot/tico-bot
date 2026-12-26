'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const CarteiraGrupo = require('../../src/models/CarteiraGrupo');

test('incrementXp aceita sessão externa e mantém também a actualização do nível na transacção', async t => {
  const pn = '5565993354137@s.whatsapp.net';
  const grupo = '120363000000000000@g.us';
  const session = { id: 'session-fazenda' };
  const atualizado = {
    _id: 'carteira-1',
    xp: 80,
    level: 1,
    toObject() {
      return { _id: this._id, xp: this.xp, level: this.level };
    },
  };
  let chamadaFindOneAndUpdate;
  let chamadasUpdateOne = [];

  t.mock.method(CarteiraGrupo, 'findOneAndUpdate', async (...args) => {
    chamadaFindOneAndUpdate = args;
    return atualizado;
  });
  t.mock.method(CarteiraGrupo, 'updateOne', async (...args) => {
    chamadasUpdateOne.push(args);
    return { acknowledged: true };
  });

  const resultado = await CarteiraGrupo.incrementXp(pn, grupo, 80, { session });

  assert.equal(chamadaFindOneAndUpdate[0].idWhatsApp, pn);
  assert.equal(chamadaFindOneAndUpdate[0].idGrupo, grupo);
  assert.equal(chamadaFindOneAndUpdate[2].session, session);
  assert.equal(chamadaFindOneAndUpdate[1].$inc.xp, 80);
  assert.equal(chamadaFindOneAndUpdate[1].$inc.mensagens, 1);
  assert.equal(chamadasUpdateOne.length, 1);
  assert.deepEqual(chamadasUpdateOne[0][1], { $set: { level: 2 } });
  assert.equal(chamadasUpdateOne[0][2].session, session);
  assert.equal(resultado.levelUp, true);
  assert.equal(resultado.levelAnterior, 1);
  assert.equal(resultado.level, 2);
});
