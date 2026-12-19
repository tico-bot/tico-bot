'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { criarFilhoRepository } = require('../../../src/repositories/familia/filho.repository');

const GRUPO = '120363000000000101@g.us';
const PAI_A = '5511999999991@s.whatsapp.net';
const FILHO_ID = '507f1f77bcf86cd799439011';

function criarModelFake() {
  const chamadas = [];
  return {
    chamadas,
    model: {
      find() { return Promise.resolve([]); },
      findOne() { return Promise.resolve(null); },
      countDocuments() { return Promise.resolve(0); },
      create() { return Promise.resolve({}); },
      findOneAndUpdate(filtro, atualizacao, opcoes) {
        chamadas.push({ filtro, atualizacao, opcoes });
        return Promise.resolve({ _id: FILHO_ID });
      },
    },
  };
}

test('acção familiar protege identidade, atributo e cooldown na mesma actualização atómica', async () => {
  const fake = criarModelFake();
  const repository = criarFilhoRepository({ Filho: fake.model });
  const agora = new Date('2026-12-18T16:00:00.000Z');
  const cooldownMs = 30 * 60 * 1000;

  await repository.aplicarAcaoFamiliaAtomico({
    idGrupo: GRUPO,
    filhoId: FILHO_ID,
    identidades: [PAI_A, '123456789012345@lid'],
    agora,
    atributo: 'fome',
    ganho: 30,
    campoCooldown: 'ultimoAlimento',
    cooldownMs,
  });

  const chamada = fake.chamadas[0];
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
      { ultimoAlimento: null },
      { ultimoAlimento: { $lte: new Date(agora.getTime() - cooldownMs) } },
    ],
  });
  assert.deepEqual(chamada.filtro.fome, { $lt: 100 });
  assert.equal(Array.isArray(chamada.atualizacao), true);
  assert.equal(chamada.atualizacao[0].$set.fome.$min[0], 100);
  assert.equal(chamada.atualizacao[0].$set.ultimoAlimento.getTime(), agora.getTime());
  assert.equal(chamada.atualizacao[0].$set.felicidade, undefined);
  assert.equal(chamada.opcoes.returnDocument, 'after');
});

test('inventário familiar aceita todos os aliases PN/LID do responsável', async () => {
  const fake = criarModelFake();
  const chamadasCarteira = [];
  const CarteiraGrupo = {
    async findOneAndUpdate(filtro, update, options) {
      chamadasCarteira.push({ tipo: 'consumir', filtro, update, options });
      return { idWhatsApp: PAI_A };
    },
    async updateOne(filtro, update) {
      chamadasCarteira.push({ tipo: 'devolver', filtro, update });
      return { matchedCount: 1 };
    },
  };
  const repository = criarFilhoRepository({
    Filho: fake.model,
    CarteiraGrupo,
  });
  const identidades = [PAI_A, '123456789012345@lid'];

  const consumo = await repository.consumirItemFamilia({
    idGrupo: GRUPO,
    identidades,
    item: 'papinha',
  });
  await repository.devolverItemFamilia({
    idGrupo: GRUPO,
    identidades,
    idWhatsApp: consumo.idWhatsApp,
    item: 'papinha',
  });

  assert.equal(consumo.item, 'papinha');
  assert.deepEqual(chamadasCarteira[0].filtro.idWhatsApp, { $in: identidades });
  assert.deepEqual(chamadasCarteira[0].update, { $inc: { 'itensFamilia.papinha': -1 } });
  assert.equal(consumo.idWhatsApp, PAI_A);
  assert.equal(chamadasCarteira[1].filtro.idWhatsApp, PAI_A);
  assert.deepEqual(chamadasCarteira[1].update, { $inc: { 'itensFamilia.papinha': 1 } });
});

test('conclusão do descanso desconta perdas após o repouso e aplica a recuperação uma única vez', async () => {
  const fake = criarModelFake();
  const repository = criarFilhoRepository({ Filho: fake.model });
  const agora = new Date('2026-12-18T18:30:00.000Z');

  await repository.concluirDescansoAtomico({
    idGrupo: GRUPO,
    filhoId: FILHO_ID,
    agora,
    ganho: 40,
    perdaSono: 10,
  });

  const chamada = fake.chamadas[0];
  assert.deepEqual(chamada.filtro, {
    idGrupo: GRUPO,
    _id: FILHO_ID,
    descansoAte: { $ne: null, $lte: agora },
  });
  assert.equal(chamada.atualizacao[0].$set.sono.$min[0], 100);
  assert.equal(chamada.atualizacao[0].$set.sono.$min[1].$add[1], 40);
  assert.equal(chamada.atualizacao[0].$set.sono.$min[1].$add[0].$max[1].$subtract[1], 10);
  assert.equal(chamada.atualizacao[0].$set.descansoAte, null);
  assert.equal(chamada.opcoes.updatePipeline, true);
});

test('acção familiar rejeita combinações arbitrárias de atributo e campo de cooldown', async () => {
  const fake = criarModelFake();
  const repository = criarFilhoRepository({ Filho: fake.model });

  const resultado = await repository.aplicarAcaoFamiliaAtomico({
    idGrupo: GRUPO,
    filhoId: FILHO_ID,
    identidades: [PAI_A],
    atributo: 'sono',
    ganho: 50,
    campoCooldown: 'ultimoAlimento',
    cooldownMs: 30 * 60 * 1000,
  });

  assert.equal(resultado, null);
  assert.equal(fake.chamadas.length, 0);
});
