'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  calcularMultiplicadorAfinidade,
  gerarVariacaoDeterministica,
  calcularDano,
  resolverTurnoBatalha,
} = require('../../../../src/utils/games/tico-creatures/combate-motor');

function combatente({
  creatureId, speciesId, affinity, vigor = 50, attack = 60,
  defense = 45, agility = 50, techniques = [],
} = {}) {
  return {
    creatureId,
    speciesId,
    nickname: creatureId,
    level: 1,
    affinity,
    stats: { vigor, attack, defense, agility },
    maxVigor: vigor,
    vigor,
    defeated: false,
    effects: [],
    techniques: structuredClone(techniques),
  };
}

function tecnica({
  moveId = 'tc_impacto_basico',
  category = 'OFFENSIVE',
  affinity = 'Neutra',
  power = 20,
  priority = 0,
  cooldownTurns = 0,
  cooldownRemaining = 0,
  effectType = null,
  effectDuration = 0,
} = {}) {
  return {
    moveId,
    name: moveId,
    affinity,
    category,
    power,
    priority,
    cooldownTurns,
    cooldownRemaining,
    effectType,
    effectDuration,
  };
}

function batalhaBase({ attacker = null, defender = null, turnNumber = 1, seed = 'fixed-seed' } = {}) {
  const atacante = attacker || combatente({
    creatureId: 'c1',
    speciesId: 'tc_chama_cendril',
    affinity: 'Chama',
    techniques: [tecnica()],
  });
  const defensor = defender || combatente({
    creatureId: 'c2',
    speciesId: 'tc_flora_brotillo',
    affinity: 'Flora',
    vigor: 55,
    defense: 55,
    techniques: [tecnica()],
  });
  return {
    battleId: 'battle-test',
    challengerKey: '5511999999999@s.whatsapp.net',
    opponentKey: '5511888888888@s.whatsapp.net',
    status: 'WAITING_ACTIONS',
    turnNumber,
    randomSeed: seed,
    activeCreatureIds: { challenger: atacante.creatureId, opponent: defensor.creatureId },
    challengerTeam: [atacante],
    opponentTeam: [defensor],
    missedTurns: { challenger: 0, opponent: 0 },
  };
}

function acao(participantKey, type, extra = {}) {
  return {
    actionId: 'a-' + participantKey,
    turnNumber: 1,
    participantKey,
    type,
    submittedAt: new Date('2026-12-16T12:00:00Z'),
    ...extra,
  };
}

const CHALLENGER = '5511999999999@s.whatsapp.net';
const OPPONENT = '5511888888888@s.whatsapp.net';

test('a matriz de afinidades mantém vantagem, resistência e interacções neutras', () => {
  assert.equal(calcularMultiplicadorAfinidade('Chama', 'Flora'), 1.25);
  assert.equal(calcularMultiplicadorAfinidade('Flora', 'Chama'), 0.8);
  assert.equal(calcularMultiplicadorAfinidade('Chama', 'Maré'), 1);
  assert.equal(calcularMultiplicadorAfinidade('Maré', 'Sombra'), 1.25);
  assert.equal(calcularMultiplicadorAfinidade('Rocha', 'Pulso'), 1.25);
});

test('a variação aleatória é determinística e permanece no intervalo preliminar', () => {
  const primeira = gerarVariacaoDeterministica('seed-1', 4, 'c1', 'move-1');
  const repetida = gerarVariacaoDeterministica('seed-1', 4, 'c1', 'move-1');
  const diferente = gerarVariacaoDeterministica('seed-2', 4, 'c1', 'move-1');

  assert.equal(primeira, repetida);
  assert.ok(primeira >= 0.95 && primeira <= 1.05);
  assert.notEqual(primeira, diferente);
});

test('a fórmula aplica ataque, defesa, afinidade, variação e guarda', () => {
  const base = calcularDano({
    power: 20,
    attack: 60,
    defense: 50,
    affinityMultiplier: 1,
    variance: 1,
  });
  const vantagem = calcularDano({
    power: 20,
    attack: 60,
    defense: 50,
    affinityMultiplier: 1.25,
    variance: 1,
  });
  const guarda = calcularDano({
    power: 20,
    attack: 60,
    defense: 50,
    affinityMultiplier: 1,
    variance: 1,
    guard: true,
  });

  assert.equal(base, 14);
  assert.equal(vantagem, 17);
  assert.equal(guarda, 9);
  assert.ok(calcularDano({
    power: 1, attack: 1, defense: 200, variance: 0.95,
  }) >= 1);
});

test('uma guarda é resolvida antes de um ataque de prioridade normal', () => {
  const atacante = combatente({
    creatureId: 'c1',
    speciesId: 'tc_chama_cendril',
    affinity: 'Chama',
    techniques: [tecnica({ affinity: 'Chama' })],
  });
  const batalha = batalhaBase({ attacker: atacante });
  const resultado = resolverTurnoBatalha(batalha, [
    acao(CHALLENGER, 'MOVE', { moveId: 'tc_impacto_basico' }),
    acao(OPPONENT, 'GUARD'),
  ]);

  const alvo = resultado.opponentTeam[0];
  assert.ok(alvo.vigor < 55);
  assert.match(resultado.events.join(' '), /preparou a Guarda/u);
  assert.match(resultado.events.join(' '), /vantagem/u);
  assert.equal(resultado.status, 'WAITING_ACTIONS');
});

test('o resultado da mesma ronda pode ser recalculado exactamente após recuperação', () => {
  const batalha = batalhaBase();
  const acoes = [
    acao(CHALLENGER, 'MOVE', { moveId: 'tc_impacto_basico' }),
    acao(OPPONENT, 'GUARD'),
  ];

  const primeiro = resolverTurnoBatalha(batalha, acoes);
  const recuperado = resolverTurnoBatalha(batalha, acoes);

  assert.deepEqual(recuperado, primeiro);
});

test('a troca tem prioridade sobre a técnica normal e o ataque atinge a reserva', () => {
  const reserva = combatente({
    creatureId: 'c3',
    speciesId: 'tc_mare_lutrim',
    affinity: 'Maré',
    vigor: 70,
    defense: 50,
    techniques: [tecnica()],
  });
  const atacante = combatente({
    creatureId: 'c1',
    speciesId: 'tc_chama_cendril',
    affinity: 'Chama',
    techniques: [tecnica()],
  });
  const defensor = combatente({
    creatureId: 'c2',
    speciesId: 'tc_flora_brotillo',
    affinity: 'Flora',
    vigor: 55,
    techniques: [tecnica()],
  });
  const batalha = batalhaBase({ attacker: atacante, defender: defensor });
  batalha.opponentTeam.push(reserva);

  const resultado = resolverTurnoBatalha(batalha, [
    acao(CHALLENGER, 'MOVE', { moveId: 'tc_impacto_basico' }),
    acao(OPPONENT, 'SWITCH', { targetCreatureId: 'c3' }),
  ]);

  assert.equal(resultado.activeCreatureIds.opponent, 'c3');
  assert.equal(resultado.opponentTeam[0].vigor, 55);
  assert.ok(resultado.opponentTeam[1].vigor < 70);
  assert.match(resultado.events.join(' '), /entrou em campo/u);
});

test('uma técnica de controlo aplica efeito sem o acumular', () => {
  const atacante = combatente({
    creatureId: 'c1',
    speciesId: 'tc_chama_cendril',
    affinity: 'Chama',
    techniques: [tecnica({
      moveId: 'move-slow',
      category: 'CONTROL',
      power: 18,
      effectType: 'SLOW',
      effectDuration: 2,
    })],
  });
  const defensor = combatente({
    creatureId: 'c2',
    speciesId: 'tc_flora_brotillo',
    affinity: 'Flora',
    techniques: [tecnica()],
  });
  const batalha = batalhaBase({ attacker: atacante, defender: defensor });
  defensor.effects = [{ type: 'SLOW', turnsRemaining: 2 }];

  const resultado = resolverTurnoBatalha(batalha, [
    acao(CHALLENGER, 'MOVE', { moveId: 'move-slow' }),
    acao(OPPONENT, 'PASS'),
  ]);
  assert.equal(resultado.opponentTeam[0].effects.filter(item => item.type === 'SLOW').length, 1);
});

test('o cooldown é persistido depois do turno e não se repete a técnica cedo', () => {
  const assinatura = tecnica({
    moveId: 'signature',
    affinity: 'Chama',
    power: 28,
    cooldownTurns: 2,
  });
  const atacante = combatente({
    creatureId: 'c1',
    speciesId: 'tc_chama_cendril',
    affinity: 'Chama',
    techniques: [assinatura],
  });
  const defensor = combatente({
    creatureId: 'c2',
    speciesId: 'tc_mare_lutrim',
    affinity: 'Maré',
    techniques: [tecnica()],
  });
  const batalha = batalhaBase({ attacker: atacante, defender: defensor });

  const resultado = resolverTurnoBatalha(batalha, [
    acao(CHALLENGER, 'MOVE', { moveId: 'signature' }),
    acao(OPPONENT, 'PASS'),
  ]);
  assert.equal(resultado.challengerTeam[0].techniques[0].cooldownRemaining, 2);
});

test('uma criatura derrotada não regressa e a reserva entra automaticamente', () => {
  const reserva = combatente({
    creatureId: 'c3',
    speciesId: 'tc_mare_lutrim',
    affinity: 'Maré',
    vigor: 50,
    techniques: [tecnica()],
  });
  const atacante = combatente({
    creatureId: 'c1',
    speciesId: 'tc_chama_cendril',
    affinity: 'Chama',
    attack: 100,
    techniques: [tecnica({ power: 100 })],
  });
  const defensor = combatente({
    creatureId: 'c2',
    speciesId: 'tc_flora_brotillo',
    affinity: 'Flora',
    vigor: 1,
    techniques: [tecnica()],
  });
  const batalha = batalhaBase({ attacker: atacante, defender: defensor });
  batalha.opponentTeam.push(reserva);

  const resultado = resolverTurnoBatalha(batalha, [
    acao(CHALLENGER, 'MOVE', { moveId: 'tc_impacto_basico' }),
    acao(OPPONENT, 'PASS'),
  ]);

  assert.equal(resultado.opponentTeam[0].defeated, true);
  assert.equal(resultado.activeCreatureIds.opponent, 'c3');
});

test('duas ausências consecutivas de ambos terminam a sessão sem vencedor', () => {
  const batalha = batalhaBase();
  const primeira = resolverTurnoBatalha(batalha, [
    acao(CHALLENGER, 'PASS'),
    acao(OPPONENT, 'PASS'),
  ]);
  assert.equal(primeira.status, 'WAITING_ACTIONS');
  assert.deepEqual(primeira.missedTurns, { challenger: 1, opponent: 1 });

  const segunda = resolverTurnoBatalha({
    ...batalha,
    ...primeira,
    turnNumber: 2,
  }, [
    acao(CHALLENGER, 'PASS'),
    acao(OPPONENT, 'PASS'),
  ]);
  assert.equal(segunda.status, 'FINISHED');
  assert.equal(segunda.outcome, 'DRAW');
  assert.equal(segunda.winnerKey, null);
});


test('lentidão começa a contar na ronda seguinte e exposição dura até ao próximo acerto', () => {
  const atacante = combatente({
    creatureId: 'c1',
    speciesId: 'tc_chama_cendril',
    affinity: 'Chama',
    techniques: [tecnica({
      moveId: 'move-slow',
      category: 'CONTROL',
      power: 18,
      effectType: 'SLOW',
      effectDuration: 2,
    })],
  });
  const defensor = combatente({
    creatureId: 'c2',
    speciesId: 'tc_flora_brotillo',
    affinity: 'Flora',
    techniques: [tecnica()],
  });
  const batalha = batalhaBase({ attacker: atacante, defender: defensor });
  const primeira = resolverTurnoBatalha(batalha, [
    acao(CHALLENGER, 'MOVE', { moveId: 'move-slow' }),
    acao(OPPONENT, 'GUARD'),
  ]);
  assert.equal(primeira.opponentTeam[0].effects[0].turnsRemaining, 2);

  const segunda = resolverTurnoBatalha({
    ...batalha,
    ...primeira,
    turnNumber: 2,
  }, [
    acao(CHALLENGER, 'MOVE', { moveId: 'tc_impacto_basico' }),
    acao(OPPONENT, 'GUARD'),
  ]);
  assert.equal(segunda.opponentTeam[0].effects[0].turnsRemaining, 1);

  const comExposicao = batalhaBase();
  comExposicao.opponentTeam[0].effects = [{
    type: 'EXPOSED',
    turnsRemaining: 1,
    appliedTurn: 0,
  }];
  const terceira = resolverTurnoBatalha(comExposicao, [
    acao(CHALLENGER, 'GUARD'),
    acao(OPPONENT, 'PASS'),
  ]);
  assert.equal(terceira.opponentTeam[0].effects.some(item => item.type === 'EXPOSED'), true);
});


test('duas ausências consecutivas de apenas um jogador dão vitória ao adversário', () => {
  const batalha = batalhaBase();
  const primeira = resolverTurnoBatalha(batalha, [
    acao(CHALLENGER, 'GUARD'),
    acao(OPPONENT, 'PASS'),
  ]);
  assert.deepEqual(primeira.missedTurns, { challenger: 0, opponent: 1 });

  const segunda = resolverTurnoBatalha({
    ...batalha,
    ...primeira,
    turnNumber: 2,
  }, [
    acao(CHALLENGER, 'GUARD'),
    acao(OPPONENT, 'PASS'),
  ]);
  assert.equal(segunda.status, 'FINISHED');
  assert.equal(segunda.outcome, 'CHALLENGER_WIN');
  assert.equal(segunda.winnerKey, CHALLENGER);
  assert.equal(segunda.endReason, 'INACTIVITY');
});

test('criatura substituta não executa técnica que foi escolhida pela criatura derrotada',()=>{const b=batalhaBase({attacker:combatente({creatureId:'c1',speciesId:'tc_chama_cendril',affinity:'Chama',attack:180,agility:180,techniques:[tecnica({power:100})]}),defender:combatente({creatureId:'c2',speciesId:'tc_flora_brotillo',affinity:'Flora',vigor:10,techniques:[tecnica()]})});b.opponentTeam.push(combatente({creatureId:'reserve',speciesId:'tc_flora_brotillo',affinity:'Flora',techniques:[tecnica()]}));const result=resolverTurnoBatalha(b,[acao(CHALLENGER,'MOVE',{moveId:'tc_impacto_basico'}),acao(OPPONENT,'MOVE',{moveId:'tc_impacto_basico'})]);assert.equal(result.activeCreatureIds.opponent,'reserve');assert.equal(result.challengerTeam[0].vigor,b.challengerTeam[0].vigor);assert.match(result.events.join(' '),/reserva não executa/);});
