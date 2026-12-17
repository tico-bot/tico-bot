'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { criarFabricaSnapshots } = require('../../../../src/utils/games/tico-creatures/batalha-snapshots');

function query(value) {
  return { lean: async () => value };
}

function criarModelos({ creatures, teamIds = ['c1'] }) {
  const contexto = {
    ownerKey: '5511999999999@s.whatsapp.net',
    groupId: 'grupo@g.us',
  };
  const CreatureModel = {
    find: filtro => query(creatures.filter(item =>
      item.ownerKey === filtro.ownerKey &&
      item.groupId === filtro.groupId &&
      filtro.creatureId.$in.includes(item.creatureId)
    )),
  };
  const CollectionModel = {
    findOne: filtro => query(
      filtro.ownerKey === contexto.ownerKey && filtro.groupId === contexto.groupId
        ? { teamCreatureIds: teamIds, revision: 3 }
        : null
    ),
  };
  return { CreatureModel, CollectionModel, contexto };
}

function criatura(overrides = {}) {
  return {
    creatureId: 'c1',
    speciesId: 'tc_chama_cendril',
    ownerKey: '5511999999999@s.whatsapp.net',
    groupId: 'grupo@g.us',
    nickname: 'Faísca',
    level: 1,
    allocatedStats: {},
    learnedTechniqueIds: ['tc_impacto_basico', 'ability_cendril_brasa_guardada'],
    equippedTechniqueIds: ['tc_impacto_basico', 'ability_cendril_brasa_guardada'],
    ...overrides,
  };
}

test('os snapshots verificam propriedade, atributos e técnicas equipadas', async () => {
  const modelos = criarModelos({ creatures: [criatura()] });
  const fabrica = criarFabricaSnapshots(modelos);
  const resultado = await fabrica.prepararEquipe(modelos.contexto);

  assert.equal(resultado.status, 'OK');
  assert.equal(resultado.team.length, 1);
  assert.equal(resultado.team[0].creatureId, 'c1');
  assert.equal(resultado.team[0].maxVigor, 50);
  assert.deepEqual(
    resultado.team[0].techniques.map(item => item.moveId),
    ['tc_impacto_basico', 'ability_cendril_brasa_guardada']
  );
});

test('o snapshot recusa equipa vazia, criatura em falta e técnica não aprendida', async () => {
  let modelos = criarModelos({ creatures: [], teamIds: [] });
  let fabrica = criarFabricaSnapshots(modelos);
  assert.equal((await fabrica.prepararEquipe(modelos.contexto)).status, 'TEAM_EMPTY');

  modelos = criarModelos({ creatures: [], teamIds: ['missing'] });
  fabrica = criarFabricaSnapshots(modelos);
  assert.equal((await fabrica.prepararEquipe(modelos.contexto)).status, 'CREATURE_MISSING');

  modelos = criarModelos({
    creatures: [criatura({ learnedTechniqueIds: ['tc_impacto_basico'] })],
  });
  fabrica = criarFabricaSnapshots(modelos);
  assert.equal((await fabrica.prepararEquipe(modelos.contexto)).status, 'TECHNIQUE_NOT_LEARNED');
});

test('criaturas antigas sem técnica gravada recebem apenas a técnica básica de fallback', async () => {
  const modelos = criarModelos({
    creatures: [criatura({ learnedTechniqueIds: [], equippedTechniqueIds: [] })],
  });
  const fabrica = criarFabricaSnapshots(modelos);
  const resultado = await fabrica.prepararEquipe(modelos.contexto);

  assert.equal(resultado.status, 'OK');
  assert.deepEqual(
    resultado.team[0].techniques.map(item => item.moveId),
    ['tc_impacto_basico']
  );
});
