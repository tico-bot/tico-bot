'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Battle = require('../../../../src/models/games/tico-creatures/CreatureBattle');

const CHALLENGER = '5511999999999@s.whatsapp.net';
const OPPONENT = '5511888888888@s.whatsapp.net';

function combatant(id) {
  return {
    creatureId: id,
    speciesId: 'tc_chama_cendril',
    nickname: id,
    level: 1,
    affinity: 'Chama',
    stats: { vigor: 50, attack: 60, defense: 45, agility: 50 },
    maxVigor: 50,
    vigor: 50,
    defeated: false,
    effects: [],
    techniques: [{
      moveId: 'tc_impacto_basico',
      name: 'Impacto Básico',
      affinity: 'Neutra',
      category: 'OFFENSIVE',
      power: 20,
      priority: 0,
      cooldownTurns: 0,
      cooldownRemaining: 0,
    }],
  };
}

function convite(overrides = {}) {
  return {
    battleId: 'battle-model-test',
    groupId: 'grupo@g.us',
    challengerKey: CHALLENGER,
    opponentKey: OPPONENT,
    participantKeys: [CHALLENGER, OPPONENT],
    challengerTeam: [combatant('c1')],
    opponentTeam: [],
    activeCreatureIds: { challenger: 'c1', opponent: null },
    status: 'INVITED',
    activeSlot: true,
    invitationExpiresAt: new Date('2026-12-16T12:02:00Z'),
    randomSeed: 'seed',
    ...overrides,
  };
}

test('o convite exige dois participantes distintos e guarda a equipa do desafiante', async () => {
  const battle = new Battle(convite());
  await assert.doesNotReject(() => battle.validate());

  const mesmoParticipante = new Battle(convite({
    opponentKey: CHALLENGER,
    participantKeys: [CHALLENGER, CHALLENGER],
  }));
  await assert.rejects(() => mesmoParticipante.validate());
});

test('batalha activa exige equipas do mesmo tamanho e turno com prazo', async () => {
  const base = convite({
    opponentTeam: [combatant('o1')],
    activeCreatureIds: { challenger: 'c1', opponent: 'o1' },
    status: 'WAITING_ACTIONS',
    turnNumber: 1,
    turnDeadline: new Date('2026-12-16T12:01:00Z'),
  });
  await assert.doesNotReject(() => new Battle(base).validate());

  const semPrazo = new Battle({ ...base, turnDeadline: null });
  await assert.rejects(() => semPrazo.validate());

  const tamanhoDiferente = new Battle({
    ...base,
    opponentTeam: [combatant('o1'), combatant('o2')],
  });
  await assert.rejects(() => tamanhoDiferente.validate());
});

test('uma batalha não admite IDs de criatura repetidos nem equipas acima de três', async () => {
  const duplicada = new Battle(convite({
    opponentTeam: [combatant('c1')],
    activeCreatureIds: { challenger: 'c1', opponent: 'c1' },
  }));
  await assert.rejects(() => duplicada.validate());

  const equipaGrande = new Battle(convite({
    challengerTeam: [
      combatant('c1'), combatant('c2'), combatant('c3'), combatant('c4'),
    ],
  }));
  await assert.rejects(() => equipaGrande.validate());
});

test('cada participante só pode ter uma acção no turno e a acção precisa de identidade', async () => {
  const battle = new Battle(convite({
    opponentTeam: [combatant('o1')],
    activeCreatureIds: { challenger: 'c1', opponent: 'o1' },
    status: 'WAITING_ACTIONS',
    turnNumber: 1,
    turnDeadline: new Date('2026-12-16T12:01:00Z'),
    actions: [
      {
        actionId: 'one',
        turnNumber: 1,
        participantKey: CHALLENGER,
        type: 'GUARD',
        submittedAt: new Date(),
      },
      {
        actionId: 'two',
        turnNumber: 1,
        participantKey: CHALLENGER,
        type: 'PASS',
        submittedAt: new Date(),
      },
    ],
  }));
  await assert.rejects(() => battle.validate());
});

test('estado FINISHED exige resultado, motivo e data e não admite vencedor em empate', async () => {
  const base = convite({
    opponentTeam: [combatant('o1')],
    activeCreatureIds: { challenger: 'c1', opponent: 'o1' },
    status: 'FINISHED',
    activeSlot: false,
    winnerKey: null,
    outcome: 'DRAW',
    endReason: 'BOTH_INACTIVE',
    finishedAt: new Date(),
  });
  await assert.doesNotReject(() => new Battle(base).validate());

  const vencedorEmEmpate = new Battle({
    ...base,
    winnerKey: CHALLENGER,
  });
  await assert.rejects(() => vencedorEmEmpate.validate());

  const semResultado = new Battle({
    ...base,
    outcome: null,
    endReason: null,
    finishedAt: null,
  });
  await assert.rejects(() => semResultado.validate());
});

test('os índices declaram unicidade de batalha, participante activo e requestId', () => {
  const indices = Battle.schema.indexes();
  assert.ok(indices.some(([keys]) => keys.battleId === 1));
  assert.ok(indices.some(([keys, options]) =>
    keys.groupId === 1 && keys.participantKeys === 1 &&
    options.unique === true && options.partialFilterExpression?.activeSlot === true
  ));
  assert.ok(indices.some(([keys, options]) =>
    keys.groupId === 1 && keys.challengerKey === 1 && keys.requestId === 1 &&
    options.unique === true
  ));
});
