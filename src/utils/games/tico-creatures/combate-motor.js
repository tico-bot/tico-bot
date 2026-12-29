'use strict';

const crypto = require('node:crypto');

const MULTIPLICADOR_VANTAGEM = 1.25;
const MULTIPLICADOR_RESISTENCIA = 0.80;
const MULTIPLICADOR_GUARDA = 0.65;
const BONUS_EXPOSICAO = 1.15;
const LIMITE_TURNOS = 200;

const VANTAGENS = Object.freeze({
  Chama: 'Flora',
  Flora: 'Rocha',
  Rocha: 'Pulso',
  Pulso: 'Maré',
  'Maré': 'Sombra',
  Sombra: 'Chama',
});

function calcularMultiplicadorAfinidade(atacante, defensor) {
  if (VANTAGENS[atacante] === defensor) return MULTIPLICADOR_VANTAGEM;
  if (VANTAGENS[defensor] === atacante) return MULTIPLICADOR_RESISTENCIA;
  return 1;
}

function gerarVariacaoDeterministica(seed, turno, atacanteId, moveId) {
  const digest = crypto.createHash('sha256')
    .update([seed, turno, atacanteId, moveId].join('|'))
    .digest();
  const base = digest.readUInt32BE(0) % 1001;
  return (9500 + base) / 10000;
}

function encontrarCombatente(lado, creatureId) {
  return (lado || []).find(item => item.creatureId === creatureId) || null;
}

function obterAtivo(batalha, lado) {
  const chave = lado === 'challenger' ? 'challenger' : 'opponent';
  const equipe = lado === 'challenger' ? batalha.challengerTeam : batalha.opponentTeam;
  const creatureId = batalha.activeCreatureIds?.[chave];
  return encontrarCombatente(equipe, creatureId);
}

function obterOutroLado(lado) {
  return lado === 'challenger' ? 'opponent' : 'challenger';
}

function obterAcao(acoes, lado) {
  const chave = lado === 'challenger' ? 'challengerKey' : 'opponentKey';
  const participante = lado === 'challenger' ? null : undefined;
  return (acoes || []).find(item => item.side === lado || item.participantKey === participante || item.participantKey === chave) || null;
}

function calcularDano({ power, attack, defense, affinityMultiplier = 1, variance = 1, guard = false, exposed = false }) {
  const guardMultiplier = typeof guard==='number'&&Number.isFinite(guard)?Math.max(0.35,Math.min(MULTIPLICADOR_GUARDA,guard)):(guard ? MULTIPLICADOR_GUARDA : 1);
  const exposureMultiplier = exposed ? BONUS_EXPOSICAO : 1;
  const dano = Math.round(
    power *
    (0.55 + attack / 100) *
    (75 / (75 + defense)) *
    affinityMultiplier *
    variance *
    guardMultiplier *
    exposureMultiplier
  );
  return Math.max(1, Number.isFinite(dano) ? dano : 1);
}

function aplicarEfeito(combatente, effect) {
  if (!combatente || !effect?.type) return false;
  const existente = (combatente.effects || []).find(item => item.type === effect.type);
  if (existente) return false;
  combatente.effects = [...(combatente.effects || []), {
    type: effect.type,
    turnsRemaining: effect.duration || 1,
    appliedTurn: effect.appliedTurn || 0,
  }];
  return true;
}

function reduzirCooldowns(equipe) {
  for (const combatente of equipe || []) {
    for (const tecnica of combatente.techniques || []) {
      if (tecnica.cooldownRemaining > 0) tecnica.cooldownRemaining--;
    }
  }
}

function encontrarSubstituto(equipe) {
  return (equipe || []).find(item => !item.defeated && item.vigor > 0) || null;
}

function trocarAtivo(batalha, lado, creatureId, eventos) {
  const chave = lado;
  const equipe = lado === 'challenger' ? batalha.challengerTeam : batalha.opponentTeam;
  const substituto = encontrarCombatente(equipe, creatureId);
  if (!substituto || substituto.defeated || substituto.vigor <= 0) return false;
  batalha.activeCreatureIds[chave] = substituto.creatureId;
  eventos.push('🐾 ' + (substituto.nickname || substituto.speciesId) + ' entrou em campo.');
  return true;
}

function aplicarDanoAoLado(batalha, lado, dano, eventos) {
  const alvo = obterAtivo(batalha, lado);
  if (!alvo) return 0;
  const aplicado = Math.min(alvo.vigor, dano);
  alvo.vigor = Math.max(0, alvo.vigor - aplicado);
  if (alvo.vigor === 0) {
    alvo.defeated = true;
    eventos.push('💫 ' + (alvo.nickname || alvo.speciesId) + ' ficou sem Vigor.');
    const substituto = encontrarSubstituto(
      lado === 'challenger' ? batalha.challengerTeam : batalha.opponentTeam
    );
    if (substituto) {
      batalha.activeCreatureIds[lado] = substituto.creatureId;
      eventos.push('🐾 ' + (substituto.nickname || substituto.speciesId) + ' entrou automaticamente.');
    }
  }
  return aplicado;
}

function ordenarAcoes(batalha, acoes) {
  const priority = action => {
    if (action.type === 'SURRENDER') return 100;
    if (action.type === 'GUARD') return 20;
    if (action.type === 'SWITCH') return 10;
    if (action.type !== 'MOVE') return -100;
    const combatente = obterAtivo(batalha, action.side);
    const tecnica = combatente?.techniques?.find(item => item.moveId === action.moveId);
    return Number(tecnica?.priority) || 0;
  };
  const agility = action => {
    const active = obterAtivo(batalha, action.side);
    const slow = active?.effects?.some(item => item.type === 'SLOW');
    const factor = slow ? 0.8 : 1;
    return (Number(active?.stats?.agility) || 0) * factor;
  };
  const sideTie = batalha.turnNumber % 2 === 1 ? 'challenger' : 'opponent';
  return [...acoes].sort((a, b) =>
    priority(b) - priority(a) ||
    agility(b) - agility(a) ||
    (a.side === sideTie ? -1 : 1)
  );
}

function aplicarAcao(batalha, action, guardas, eventos) {
  const lado = action.side;
  const outro = obterOutroLado(lado);
  if (action.type === 'PASS') {
    eventos.push('⏳ ' + (lado === 'challenger' ? 'Desafiante' : 'Adversário') + ' perdeu a acção por inactividade.');
    return;
  }
  if (action.type === 'GUARD') {
    guardas[lado] = true;
    eventos.push('🛡️ ' + (lado === 'challenger' ? 'O desafiante' : 'O adversário') + ' preparou a Guarda.');
    return;
  }
  if (action.type === 'SWITCH') {
    trocarAtivo(batalha, lado, action.targetCreatureId, eventos);
    return;
  }
  if (action.type !== 'MOVE') return;

  const atacante = obterAtivo(batalha, lado);
  const defensor = obterAtivo(batalha, outro);
  if (!atacante || !defensor) return;
  const tecnica = atacante.techniques.find(item => item.moveId === action.moveId);
  if (!tecnica || tecnica.cooldownRemaining > 0) return;

  const nomeAtacante = atacante.nickname || atacante.speciesId;
  const nomeDefensor = defensor.nickname || defensor.speciesId;
  if (tecnica.category === 'DEFENSE') {
    // O snapshot preserva a força da técnica; snapshots antigos mantêm a Guarda normal.
    guardas[lado] = Number(tecnica.effectPower)>35?1-Math.min(65,Number(tecnica.effectPower))/100:true;
    eventos.push('🛡️ ' + nomeAtacante + ' usou ' + tecnica.name + ' e preparou a defesa.');
  } else if (tecnica.category === 'SUPPORT') {
    const recuperado = Math.min(
      Math.max(1, Math.round(atacante.maxVigor * (tecnica.effectPower || 15) / 100)),
      atacante.maxVigor - atacante.vigor
    );
    atacante.vigor += recuperado;
    eventos.push('🌿 ' + nomeAtacante + ' usou ' + tecnica.name + ' e recuperou ' + recuperado + ' de Vigor.');
  } else {
    const afinidade = tecnica.affinity === 'Neutra'
      ? 1
      : calcularMultiplicadorAfinidade(tecnica.affinity, defensor.affinity);
    const variance = gerarVariacaoDeterministica(
      batalha.randomSeed, batalha.turnNumber, atacante.creatureId, tecnica.moveId
    );
    const exposed = (defensor.effects || []).some(item => item.type === 'EXPOSED');
    const dano = calcularDano({
      power: tecnica.power,
      attack: atacante.stats.attack,
      defense: defensor.stats.defense,
      affinityMultiplier: afinidade,
      variance,
      guard: guardas[outro],
      exposed,
    });
    const aplicado = aplicarDanoAoLado(batalha, outro, dano, eventos);
    guardas[outro] = false;
    if (exposed) defensor.effects = defensor.effects.filter(item => item.type !== 'EXPOSED');
    eventos.push(
      '⚔️ ' + nomeAtacante + ' usou ' + tecnica.name + ' e causou ' + aplicado +
      ' de dano a ' + nomeDefensor + (afinidade > 1 ? ' (vantagem)' : afinidade < 1 ? ' (resistência)' : '') + '.'
    );

    if (!defensor.defeated && tecnica.effectType && tecnica.effectType !== 'GUARD' && tecnica.effectType !== 'HEAL') {
      const aplicadoEfeito = aplicarEfeito(defensor, {
        type: tecnica.effectType,
        duration: tecnica.effectDuration,
        appliedTurn: batalha.turnNumber,
      });
      if (aplicadoEfeito) eventos.push('✧ Efeito aplicado: ' + tecnica.effectType + '.');
    }
  }
  tecnica.cooldownRemaining = tecnica.cooldownTurns
    ? tecnica.cooldownTurns + 1
    : 0;
}

function aplicarEfeitosFimTurno(batalha, eventos) {
  for (const [lado, equipe] of [
    ['challenger', batalha.challengerTeam],
    ['opponent', batalha.opponentTeam],
  ]) {
    for (const combatente of equipe || []) {
      const efeitosRestantes = [];
      for (const efeito of combatente.effects || []) {
        if (efeito.type === 'BURN' && !combatente.defeated && combatente.vigor > 0) {
          const dano = Math.max(1, Math.round(combatente.maxVigor * 0.03));
          combatente.vigor = Math.max(0, combatente.vigor - dano);
          eventos.push('🔥 ' + (combatente.nickname || combatente.speciesId) + ' perdeu ' + dano + ' de Vigor pela queimadura.');
          if (combatente.vigor === 0) {
            combatente.defeated = true;
            if (batalha.activeCreatureIds[lado] === combatente.creatureId) {
              const substituto = encontrarSubstituto(equipe);
              batalha.activeCreatureIds[lado] = substituto?.creatureId || null;
              if (substituto) eventos.push('🐾 ' + (substituto.nickname || substituto.speciesId) + ' entrou automaticamente.');
            }
          }
        }
        const efeitoNovo = efeito.type === 'SLOW' && efeito.appliedTurn === batalha.turnNumber;
        const efeitoPorAcerto = efeito.type === 'EXPOSED';
        const restantes = efeitoPorAcerto || efeitoNovo
          ? efeito.turnsRemaining
          : efeito.turnsRemaining - 1;
        if (restantes > 0) efeitosRestantes.push({ ...efeito, turnsRemaining: restantes });
      }
      combatente.effects = efeitosRestantes;
    }
  }
}

function determinarResultado(batalha) {
  const vivosDesafiante = batalha.challengerTeam.some(item => !item.defeated && item.vigor > 0);
  const vivosAdversario = batalha.opponentTeam.some(item => !item.defeated && item.vigor > 0);
  if (!vivosDesafiante && !vivosAdversario) {
    return { status: 'FINISHED', outcome: 'DRAW', winnerKey: null, endReason: 'TEAM_DEFEATED' };
  }
  if (!vivosDesafiante) {
    return { status: 'FINISHED', outcome: 'OPPONENT_WIN', winnerKey: batalha.opponentKey, endReason: 'TEAM_DEFEATED' };
  }
  if (!vivosAdversario) {
    return { status: 'FINISHED', outcome: 'CHALLENGER_WIN', winnerKey: batalha.challengerKey, endReason: 'TEAM_DEFEATED' };
  }
  return null;
}

function normalizarAcoesBatalha(batalha, actions) {
  const known=new Set([batalha.challengerKey,batalha.opponentKey]);
  const seen=new Set();
  return (actions || []).map(action => {
    if(!known.has(action?.participantKey)||seen.has(action.participantKey))throw new TypeError('Ação de batalha fora do participante ou duplicada.');
    seen.add(action.participantKey);
    return ({
    ...action,
    side: action.participantKey === batalha.challengerKey ? 'challenger' : 'opponent',
    actorId: batalha.activeCreatureIds?.[action.participantKey === batalha.challengerKey?'challenger':'opponent'],
  });});
}

function resolverTurnoBatalha(batalha, actions, options = {}) {
  if (!batalha || !['WAITING_ACTIONS', 'RESOLVING'].includes(batalha.status)) {
    throw new TypeError('A batalha não está pronta para resolver um turno.');
  }
  const acoes = normalizarAcoesBatalha(batalha, actions);
  const challengerAction = acoes.find(item => item.side === 'challenger') || { side: 'challenger', type: 'PASS' };
  const opponentAction = acoes.find(item => item.side === 'opponent') || { side: 'opponent', type: 'PASS' };
  const eventos = [];
  const guardas = { challenger: false, opponent: false };
  const resultado = {
    challengerTeam: structuredClone(batalha.challengerTeam),
    opponentTeam: structuredClone(batalha.opponentTeam),
    activeCreatureIds: structuredClone(batalha.activeCreatureIds),
    missedTurns: structuredClone(batalha.missedTurns || { challenger: 0, opponent: 0 }),
  };
  const estado = { ...batalha, ...resultado };

  if (challengerAction.type === 'SURRENDER' || opponentAction.type === 'SURRENDER') {
    const desistente = challengerAction.type === 'SURRENDER' ? 'challenger' : 'opponent';
    const vencedor = obterOutroLado(desistente);
    eventos.push('🏳️ ' + (desistente === 'challenger' ? 'O desafiante' : 'O adversário') + ' desistiu da batalha.');
    return {
      ...resultado,
      status: 'FINISHED',
      outcome: vencedor === 'challenger' ? 'CHALLENGER_WIN' : 'OPPONENT_WIN',
      winnerKey: vencedor === 'challenger' ? batalha.challengerKey : batalha.opponentKey,
      endReason: 'SURRENDER',
      events: eventos,
      missedTurns: resultado.missedTurns,
    };
  }

  for (const action of acoes) {
    if (action.type === 'PASS') estado.missedTurns[action.side] = (estado.missedTurns[action.side] || 0) + 1;
    else estado.missedTurns[action.side] = 0;
  }

  const challengerAbsentTwice = estado.missedTurns.challenger >= 2;
  const opponentAbsentTwice = estado.missedTurns.opponent >= 2;
  if (challengerAbsentTwice && opponentAbsentTwice) {
    return {
      ...resultado,
      status: 'FINISHED',
      outcome: 'DRAW',
      winnerKey: null,
      endReason: 'BOTH_INACTIVE',
      events: ['⏳ Ambos os jogadores ficaram inactivos. A batalha foi encerrada sem vencedor.'],
      missedTurns: estado.missedTurns,
    };
  }
  if (challengerAbsentTwice || opponentAbsentTwice) {
    const desistente = challengerAbsentTwice ? 'challenger' : 'opponent';
    const vencedor = obterOutroLado(desistente);
    return {
      ...resultado,
      status: 'FINISHED',
      outcome: vencedor === 'challenger' ? 'CHALLENGER_WIN' : 'OPPONENT_WIN',
      winnerKey: vencedor === 'challenger' ? batalha.challengerKey : batalha.opponentKey,
      endReason: 'INACTIVITY',
      events: ['⏳ Um jogador atingiu duas ausências consecutivas e perdeu por inactividade.'],
      missedTurns: estado.missedTurns,
    };
  }

  for (const action of ordenarAcoes(estado, acoes)) {
    if (action.type==='MOVE' && action.actorId!==estado.activeCreatureIds[action.side]) {
      eventos.push('💫 A criatura que havia escolhido a técnica ficou sem Vigor; a reserva não executa a ação anterior.');
      continue;
    }
    aplicarAcao(estado, action, guardas, eventos);
    const fimIntermedio = determinarResultado(estado);
    if (fimIntermedio) {
      return { ...resultado, ...estado, ...fimIntermedio, events: eventos, missedTurns: estado.missedTurns };
    }
  }

  aplicarEfeitosFimTurno(estado, eventos);
  const fim = determinarResultado(estado);
  if (fim) {
    return { ...resultado, ...estado, ...fim, events: eventos, missedTurns: estado.missedTurns };
  }

  for (const equipe of [estado.challengerTeam, estado.opponentTeam]) reduzirCooldowns(equipe);

  if (estado.turnNumber >= LIMITE_TURNOS) {
    return {
      ...resultado,
      ...estado,
      status: 'FINISHED',
      outcome: 'DRAW',
      winnerKey: null,
      endReason: 'TURN_LIMIT',
      events: [...eventos, '⌛ O limite de turnos foi atingido. A batalha terminou empatada.'],
      missedTurns: estado.missedTurns,
    };
  }

  return {
    challengerTeam: estado.challengerTeam,
    opponentTeam: estado.opponentTeam,
    activeCreatureIds: estado.activeCreatureIds,
    missedTurns: estado.missedTurns,
    status: 'WAITING_ACTIONS',
    outcome: null,
    winnerKey: null,
    endReason: null,
    events: eventos,
  };
}

module.exports = {
  MULTIPLICADOR_VANTAGEM,
  MULTIPLICADOR_RESISTENCIA,
  MULTIPLICADOR_GUARDA,
  calcularMultiplicadorAfinidade,
  gerarVariacaoDeterministica,
  calcularDano,
  aplicarEfeito,
  encontrarCombatente,
  obterAtivo,
  determinarResultado,
  resolverTurnoBatalha,
};
