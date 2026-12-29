'use strict';

const { prepararTecnicasDeCombate } = require('../../../config/tico-creatures/combate');
const { obterAtivo } = require('./combate-motor');

const CHEFES = Object.freeze({
  eco: Object.freeze({ name: 'Guardião do Eco', affinity: 'Sombra', speciesId: 'tc_sombra_nimbreu',
    moves: Object.freeze(['tc_impacto_basico', 'ability_nimbreu_nevoa_silenciosa']) }),
  rocha: Object.freeze({ name: 'Sentinela de Rocha', affinity: 'Rocha', speciesId: 'tc_rocha_pedrux',
    moves: Object.freeze(['tc_impacto_basico', 'ability_pedrux_carapaca_compacta']) }),
});

function modoNpc(batalha) {
  return batalha.mode === 'PVE' || batalha.mode === 'COOP';
}

// A dupla usa a mesma equipe e o dono da criatura em campo escolhe a ação.
function controlador(batalha) {
  const aliadoAtivo = batalha.mode === 'COOP' &&
    batalha.challengerTeam?.[1]?.creatureId === batalha.activeCreatureIds?.challenger;
  return aliadoAtivo ? batalha.opponentKey : batalha.challengerKey;
}

function criarChefe(id, mode, team, battleId) {
  if (!Object.hasOwn(CHEFES, id)) return null;
  const c = CHEFES[id];
  const level = Math.max(...team.map(x => x.level));
  const vigor = Math.min(200, (mode === 'COOP' ? 110 : 60) + Math.floor(level * 0.8));
  const stats = { vigor, attack: Math.min(95, 40 + Math.floor(level / 2)),
    defense: Math.min(100, 40 + Math.floor(level / 2)), agility: Math.min(90, 35 + Math.floor(level / 2)) };
  return { creatureId: 'boss:' + battleId, speciesId: c.speciesId, nickname: c.name.slice(0, 20),
    level, affinity: c.affinity, stats, maxVigor: vigor, vigor, defeated: false, effects: [],
    techniques: prepararTecnicasDeCombate(c.moves).map(t => ({ ...t, cooldownRemaining: 0 })) };
}

// O comportamento é determinístico e independe da escolha enviada pelo jogador.
function acaoChefe(batalha) {
  const ativo = obterAtivo(batalha, 'opponent');
  const livres = ativo?.techniques.filter(t => !t.cooldownRemaining) || [];
  const especial = livres.find(t => t.moveId !== 'tc_impacto_basico');
  const t = batalha.turnNumber % 3 === 0 && especial ? especial : livres.find(t => t.category === 'OFFENSIVE');
  const participantKey = 'npc:' + batalha.battleId;
  return t ? { participantKey, type: 'MOVE', moveId: t.moveId } : { participantKey, type: 'GUARD' };
}

module.exports = { CHEFES, modoNpc, controlador, criarChefe, acaoChefe };
