'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Creature = require('../../../../src/models/games/tico-creatures/Creature');
const Encounter = require('../../../../src/models/games/tico-creatures/CreatureEncounter');

function criarEncontro(overrides = {}) {
  return new Encounter({
    groupId: '12345-67890@g.us',
    habitatId: 'campos-de-braseiro',
    speciesId: 'tc_chama_cendril',
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    ...overrides,
  });
}

async function validarFalha(documento, caminho) {
  await assert.rejects(
    documento.validate(),
    erro => erro?.name === 'ValidationError' && Boolean(erro.errors?.[caminho]),
    'A validação deve rejeitar o campo ' + caminho
  );
}

test('o encontro tem identidade própria e pertence a um único grupo', async () => {
  const encontro = criarEncontro();
  await encontro.validate();

  assert.match(encontro.encounterId, /^[0-9a-f-]{36}$/iu);
  assert.equal(encontro.groupId, '12345-67890@g.us');
  assert.equal(encontro.status, 'ACTIVE');
  assert.equal(encontro.activeSlot, true);
  assert.equal(encontro.attemptCount, 0);
  assert.deepEqual(encontro.attemptedOwnerKeys, []);
  assert.deepEqual(encontro.attempts, []);
  assert.equal(Encounter.schema.options.collection, 'tico_creature_encounters');
});

test('recusa grupos inválidos e habitats fora do ciclo regular', async () => {
  await validarFalha(criarEncontro({ groupId: '5511999999999@s.whatsapp.net' }), 'groupId');
  await validarFalha(criarEncontro({ habitatId: 'ruinas-do-eco', speciesId: 'tc_sombra_umbravox' }), 'habitatId');
});

test('a espécie precisa pertencer ao habitat indicado', async () => {
  await validarFalha(
    criarEncontro({ habitatId: 'campos-de-braseiro', speciesId: 'tc_mare_lutrim' }),
    'habitatId'
  );
});

test('uma reserva exige token, explorador, mensagem e prazo', async () => {
  await validarFalha(criarEncontro({
    status: 'RESERVED',
    reservedBy: '5511999999999@s.whatsapp.net',
  }), 'reservationToken');
});

test('o estado capturado exige vencedor e ID de indivíduo', async () => {
  await validarFalha(criarEncontro({
    status: 'CAPTURED',
    activeSlot: false,
  }), 'capturedCreatureId');
});

test('o estado terminal deve libertar a vaga do grupo', async () => {
  await validarFalha(criarEncontro({
    status: 'ESCAPED',
    activeSlot: true,
  }), 'activeSlot');
});

test('o contador de tentativas coincide com o histórico e não ultrapassa três', async () => {
  const tentativa = (ownerKey, numero) => ({
    attemptId: 'attempt-' + numero,
    requestId: 'message-' + numero,
    ownerKey,
    instrument: 'NONE',
    chance: 75,
    roll: 90,
    result: 'FAILED',
  });

  const valida = criarEncontro({
    attemptCount: 2,
    attemptedOwnerKeys: ['u1@s.whatsapp.net', 'u2@s.whatsapp.net'],
    attempts: [
      tentativa('u1@s.whatsapp.net', 1),
      tentativa('u2@s.whatsapp.net', 2),
    ],
  });
  await valida.validate();

  await validarFalha(criarEncontro({
    attemptCount: 1,
    attempts: [tentativa('u1@s.whatsapp.net', 1), tentativa('u2@s.whatsapp.net', 2)],
    attemptedOwnerKeys: ['u1@s.whatsapp.net', 'u2@s.whatsapp.net'],
  }), 'attemptCount');

  await validarFalha(criarEncontro({
    attemptCount: 4,
    attempts: [
      tentativa('u1@s.whatsapp.net', 1),
      tentativa('u2@s.whatsapp.net', 2),
      tentativa('u3@s.whatsapp.net', 3),
      tentativa('u4@s.whatsapp.net', 4),
    ],
    attemptedOwnerKeys: [
      'u1@s.whatsapp.net', 'u2@s.whatsapp.net',
      'u3@s.whatsapp.net', 'u4@s.whatsapp.net',
    ],
  }), 'attemptCount');
});

test('um explorador não pode aparecer duas vezes no histórico de tentativas', async () => {
  const tentativa = (numero) => ({
    attemptId: 'attempt-' + numero,
    requestId: 'message-' + numero,
    ownerKey: 'mesmo@s.whatsapp.net',
    instrument: 'NONE',
    chance: 75,
    roll: 90,
    result: 'FAILED',
  });

  await validarFalha(criarEncontro({
    attemptCount: 2,
    attemptedOwnerKeys: ['mesmo@s.whatsapp.net'],
    attempts: [tentativa(1), tentativa(2)],
  }), 'attemptedOwnerKeys');
});

test('a vaga aberta é única por grupo e apenas os encontros terminados saem do índice', () => {
  const index = Encounter.schema.indexes().find(([fields, options]) =>
    fields.groupId === 1 && options.unique === true
  );
  assert.ok(index);
  assert.deepEqual(index[1].partialFilterExpression, { activeSlot: true });
});

test('o indivíduo capturado possui unicidade por encontro sem indexar campos nulos', () => {
  const index = Creature.schema.indexes().find(([fields, options]) =>
    fields.encounterId === 1 && options.unique === true
  );
  assert.ok(index);
  assert.deepEqual(index[1].partialFilterExpression, {
    encounterId: { $type: 'string' },
  });
});
