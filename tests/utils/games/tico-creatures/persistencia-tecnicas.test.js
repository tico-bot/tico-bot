'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { criarPersistenciaEncontros } = require('../../../../src/utils/games/tico-creatures/persistencia-encontros');

test('nova captura começa com técnica básica e assinatura aprendidas e equipadas', async () => {
  const criaturas = [];
  let criacoes = 0;
  const CreatureModel = {
    findOne: filtro => ({ lean: async () => criaturas.find(item =>
      item.encounterId === filtro.encounterId
    ) || null }),
    create: async dados => {
      criacoes++;
      const criatura = { ...dados };
      criaturas.push(criatura);
      return criatura;
    },
  };
  const EncounterModel = {};
  const persistencia = criarPersistenciaEncontros({
    EncounterModel,
    CreatureModel,
    lerDocumento: consulta => consulta.lean(),
  });
  const encontro = {
    encounterId: 'enc-1',
    capturedCreatureId: 'creature-1',
    speciesId: 'tc_chama_cendril',
    capturedBy: 'jogador@s.whatsapp.net',
    groupId: 'grupo@g.us',
    capturedAt: new Date('2026-12-16T10:00:00Z'),
    habitatId: 'terralume_caldeira',
  };

  const primeira = await persistencia.garantirCriaturaCapturada(encontro);
  const segunda = await persistencia.garantirCriaturaCapturada(encontro);

  assert.equal(criacoes, 1);
  assert.equal(primeira.creatureId, 'creature-1');
  assert.deepEqual(primeira.learnedTechniqueIds, [
    'tc_impacto_basico',
    'ability_cendril_brasa_guardada',
  ]);
  assert.deepEqual(primeira.equippedTechniqueIds, primeira.learnedTechniqueIds);
  assert.equal(segunda.creatureId, primeira.creatureId);
});
