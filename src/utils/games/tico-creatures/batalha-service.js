'use strict';

const crypto = require('node:crypto');
const { normalizarJidUsuario } = require('../../identity');
const Battle = require('../../../models/games/tico-creatures/CreatureBattle');
const { criarFabricaSnapshots } = require('./batalha-snapshots');
const { resolverTurnoBatalha } = require('./combate-motor');

const DURACAO_CONVITE_MS = 2 * 60 * 1000;
const DURACAO_TURNO_MS = 60 * 1000;
const LIMITE_HISTORICO = 5;

function normalizarContexto(ownerKey, groupId) {
  const owner = normalizarJidUsuario(ownerKey);
  const grupo = typeof groupId === 'string' ? groupId.trim().toLowerCase() : '';
  if (!owner || !grupo.endsWith('@g.us')) {
    throw new TypeError('É necessário informar um explorador e um grupo válidos.');
  }
  return { ownerKey: owner, groupId: grupo };
}

function lerDocumento(consulta) {
  return consulta && typeof consulta.lean === 'function' ? consulta.lean() : consulta;
}

function ladoDoParticipante(batalha, ownerKey) {
  if (batalha.challengerKey === ownerKey) return 'challenger';
  if (batalha.opponentKey === ownerKey) return 'opponent';
  return null;
}

function montarResumoPublico(batalha, ownerKey) {
  if (!batalha) return null;
  const lado = ladoDoParticipante(batalha, ownerKey);
  const equipa = (valores, nomeLado) => (valores || []).map((item, indice) => ({
    position: indice + 1,
    creatureId: item.creatureId,
    name: item.nickname || item.speciesId,
    speciesId: item.speciesId,
    level: item.level,
    affinity: item.affinity,
    vigor: item.vigor,
    maxVigor: item.maxVigor,
    defeated: item.defeated,
    active: batalha.activeCreatureIds?.[nomeLado] === item.creatureId,
    techniques: (item.techniques || []).map((tecnica, slot) => ({
      position: slot + 1,
      name: tecnica.name,
      category: tecnica.category,
      cooldownRemaining: tecnica.cooldownRemaining,
    })),
  }));
  const minhasAcoes = (batalha.actions || []).some(item => item.participantKey === ownerKey);
  const ultima = (batalha.history || []).at(-1) || null;
  return {
    battleId: batalha.battleId,
    groupId: batalha.groupId,
    status: batalha.status,
    turnNumber: batalha.turnNumber,
    role: lado,
    opponentKey: lado === 'challenger' ? batalha.opponentKey : batalha.challengerKey,
    teamSize: batalha.challengerTeam?.length || 0,
    team: lado === 'challenger' ? equipa(batalha.challengerTeam, 'challenger') : equipa(batalha.opponentTeam, 'opponent'),
    opponentTeam: lado === 'challenger' ? equipa(batalha.opponentTeam, 'opponent') : equipa(batalha.challengerTeam, 'challenger'),
    activeCreatureId: lado ? batalha.activeCreatureIds?.[lado] : null,
    turnDeadline: batalha.turnDeadline || null,
    invitationExpiresAt: batalha.invitationExpiresAt,
    actionSubmitted: minhasAcoes,
    actionCount: (batalha.actions || []).length,
    lastEvents: ultima?.events || [],
    outcome: batalha.outcome || null,
    winnerKey: batalha.winnerKey || null,
    endReason: batalha.endReason || null,
    finishedAt: batalha.finishedAt || null,
  };
}

function criarServicoBatalha({
  BattleModel = Battle,
  snapshots = criarFabricaSnapshots(),
  agora = () => new Date(),
  uuid = crypto.randomUUID,
  isEnabled = () => true,
} = {}) {
  function obterAgora() {
    const valor = agora();
    const data = valor instanceof Date ? new Date(valor.getTime()) : new Date(valor);
    if (!Number.isFinite(data.getTime())) throw new TypeError('O relógio da batalha é inválido.');
    return data;
  }

  async function encontrarBatalhaDoParticipante(contexto, battleId = null) {
    const filtro = {
      groupId: contexto.groupId,
      participantKeys: contexto.ownerKey,
    };
    if (battleId) filtro.battleId = String(battleId).trim();
    else filtro.activeSlot = true;
    const consulta = BattleModel.findOne(filtro);
    if (!battleId && consulta && typeof consulta.sort === 'function') {
      consulta.sort({ createdAt: -1, _id: -1 });
    }
    return lerDocumento(consulta);
  }

  async function obterBatalhaPorId(battleId, groupId) {
    return lerDocumento(BattleModel.findOne({
      battleId: String(battleId || '').trim(),
      groupId,
    }));
  }

  async function prepararEquipe(contexto) {
    return snapshots.prepararEquipe(contexto);
  }

  async function expirarConvitesDosParticipantes(groupId, participantKeys, agoraData) {
    const expirados = await lerDocumento(BattleModel.find({
      groupId,
      participantKeys: { $in: participantKeys },
      status: 'INVITED',
      activeSlot: true,
      invitationExpiresAt: { $lte: agoraData },
    }));
    for (const convite of expirados || []) {
      await lerDocumento(BattleModel.findOneAndUpdate(
        {
          battleId: convite.battleId,
          groupId,
          status: 'INVITED',
          activeSlot: true,
          invitationExpiresAt: { $lte: agoraData },
        },
        {
          $set: {
            status: 'EXPIRED',
            activeSlot: false,
            endReason: 'INVITE_EXPIRED',
            finishedAt: agoraData,
          },
          $inc: { revision: 1 },
        },
        { returnDocument: 'after', runValidators: true }
      ));
    }
  }
  async function criarDesafio({ groupId, challengerKey, opponentKey, requestId = null }) {
    const contexto = normalizarContexto(challengerKey, groupId);
    if (!isEnabled(contexto.groupId)) return { status: 'FEATURE_DISABLED' };
    const alvo = normalizarJidUsuario(opponentKey);
    if (!alvo) throw new TypeError('O adversário não possui uma identidade WhatsApp válida.');
    if (alvo === contexto.ownerKey) return { status: 'SELF_CHALLENGE' };
    const requestKey = requestId ? String(requestId).trim().slice(0, 128) : null;

    if (requestKey) {
      const repetido = await lerDocumento(BattleModel.findOne({
        groupId: contexto.groupId,
        challengerKey: contexto.ownerKey,
        requestId: requestKey,
      }));
      if (repetido) return { status: 'EXISTING', battle: montarResumoPublico(repetido, contexto.ownerKey) };
    }

    const equipe = await prepararEquipe(contexto);
    if (equipe.status !== 'OK') return { status: equipe.status, details: equipe };
    const inicio = obterAgora();
    await expirarConvitesDosParticipantes(
      contexto.groupId,
      [contexto.ownerKey, alvo],
      inicio
    );
    const ocupado = await lerDocumento(BattleModel.findOne({
      groupId: contexto.groupId,
      participantKeys: { $in: [contexto.ownerKey, alvo] },
      activeSlot: true,
    }));
    if (ocupado) return { status: 'PARTICIPANT_BUSY' };

    const battleId = uuid();
    try {
      const battle = await BattleModel.create({
        battleId,
        groupId: contexto.groupId,
        challengerKey: contexto.ownerKey,
        opponentKey: alvo,
        participantKeys: [contexto.ownerKey, alvo],
        challengerTeam: equipe.team,
        opponentTeam: [],
        activeCreatureIds: {
          challenger: equipe.team[0].creatureId,
          opponent: null,
        },
        status: 'INVITED',
        activeSlot: true,
        invitationExpiresAt: new Date(inicio.getTime() + DURACAO_CONVITE_MS),
        randomSeed: uuid(),
        requestId: requestKey,
      });
      return { status: 'CREATED', battle: montarResumoPublico(battle, contexto.ownerKey) };
    } catch (error) {
      if (error?.code !== 11000) throw error;
      if (requestKey) {
        const repetido = await lerDocumento(BattleModel.findOne({
          groupId: contexto.groupId,
          challengerKey: contexto.ownerKey,
          requestId: requestKey,
        }));
        if (repetido) return { status: 'EXISTING', battle: montarResumoPublico(repetido, contexto.ownerKey) };
      }
      return { status: 'PARTICIPANT_BUSY' };
    }
  }

  async function aceitarDesafio({ groupId, ownerKey, battleId }) {
    const contexto = normalizarContexto(ownerKey, groupId);
    if (!isEnabled(contexto.groupId)) return { status: 'FEATURE_DISABLED' };
    const atual = await lerDocumento(BattleModel.findOne({
      battleId: String(battleId || '').trim(),
      groupId: contexto.groupId,
      opponentKey: contexto.ownerKey,
      status: 'INVITED',
      activeSlot: true,
    }));
    if (!atual) {
      const repetido = await encontrarBatalhaDoParticipante(contexto, battleId);
      return { status: repetido?.status === 'WAITING_ACTIONS' ? 'ALREADY_ACCEPTED' : 'INVITE_NOT_FOUND' };
    }

    const agoraData = obterAgora();
    if (new Date(atual.invitationExpiresAt).getTime() <= agoraData.getTime()) {
      await BattleModel.findOneAndUpdate(
        { battleId: atual.battleId, status: 'INVITED', activeSlot: true },
        {
          $set: {
            status: 'EXPIRED',
            activeSlot: false,
            endReason: 'INVITE_EXPIRED',
            finishedAt: agoraData,
          },
          $inc: { revision: 1 },
        },
        { returnDocument: 'after', runValidators: true }
      );
      return { status: 'INVITE_EXPIRED' };
    }

    const equipe = await prepararEquipe(contexto);
    if (equipe.status !== 'OK') return { status: equipe.status, details: equipe };
    if (equipe.team.length !== atual.challengerTeam.length) {
      return {
        status: 'TEAM_SIZE_MISMATCH',
        expected: atual.challengerTeam.length,
        actual: equipe.team.length,
      };
    }

    const prazo = new Date(agoraData.getTime() + DURACAO_TURNO_MS);
    const batalha = await lerDocumento(BattleModel.findOneAndUpdate(
      {
        battleId: atual.battleId,
        groupId: contexto.groupId,
        opponentKey: contexto.ownerKey,
        status: 'INVITED',
        activeSlot: true,
        invitationExpiresAt: { $gt: agoraData },
      },
      {
        $set: {
          opponentTeam: equipe.team,
          activeCreatureIds: {
            challenger: atual.challengerTeam[0].creatureId,
            opponent: equipe.team[0].creatureId,
          },
          status: 'WAITING_ACTIONS',
          turnNumber: 1,
          turnDeadline: prazo,
          actions: [],
          'missedTurns.challenger': 0,
          'missedTurns.opponent': 0,
        },
        $inc: { revision: 1 },
      },
      { returnDocument: 'after', runValidators: true }
    ));
    if (!batalha) return { status: 'INVITE_NOT_FOUND' };
    return { status: 'ACCEPTED', battle: montarResumoPublico(batalha, contexto.ownerKey) };
  }

  async function recusarDesafio({ groupId, ownerKey, battleId }) {
    const contexto = normalizarContexto(ownerKey, groupId);
    if (!isEnabled(contexto.groupId)) return { status: 'FEATURE_DISABLED' };
    const agoraData = obterAgora();
    const batalha = await lerDocumento(BattleModel.findOneAndUpdate(
      {
        battleId: String(battleId || '').trim(),
        groupId: contexto.groupId,
        opponentKey: contexto.ownerKey,
        status: 'INVITED',
        activeSlot: true,
      },
      {
        $set: {
          status: 'CANCELLED',
          activeSlot: false,
          endReason: 'DECLINED',
          finishedAt: agoraData,
        },
        $inc: { revision: 1 },
      },
      { returnDocument: 'after', runValidators: true }
    ));
    return batalha
      ? { status: 'DECLINED', battle: montarResumoPublico(batalha, contexto.ownerKey) }
      : { status: 'INVITE_NOT_FOUND' };
  }

  async function persistirResolucao(batalha) {
    const resultado = resolverTurnoBatalha(batalha, batalha.actions || {});
    const agoraData = obterAgora();
    const terminal = resultado.status === 'FINISHED';
    const history = {
      turnNumber: batalha.turnNumber,
      resolvedAt: agoraData,
      challengerAction: (batalha.actions || []).find(item => item.participantKey === batalha.challengerKey)?.type || 'PASS',
      opponentAction: (batalha.actions || []).find(item => item.participantKey === batalha.opponentKey)?.type || 'PASS',
      events: resultado.events || [],
    };
    const $set = {
      challengerTeam: resultado.challengerTeam || batalha.challengerTeam,
      opponentTeam: resultado.opponentTeam || batalha.opponentTeam,
      activeCreatureIds: resultado.activeCreatureIds || batalha.activeCreatureIds,
      missedTurns: resultado.missedTurns || batalha.missedTurns,
      status: terminal ? 'FINISHED' : 'WAITING_ACTIONS',
      activeSlot: !terminal,
      actions: [],
      turnDeadline: terminal ? null : new Date(agoraData.getTime() + DURACAO_TURNO_MS),
      winnerKey: resultado.winnerKey || null,
      outcome: resultado.outcome || null,
      endReason: terminal ? resultado.endReason : null,
      finishedAt: terminal ? agoraData : null,
    };
    if (!terminal) $set.turnNumber = batalha.turnNumber + 1;

    const atualizada = await lerDocumento(BattleModel.findOneAndUpdate(
      {
        battleId: batalha.battleId,
        status: 'RESOLVING',
        turnNumber: batalha.turnNumber,
      },
      {
        $set,
        $push: { history },
        $inc: { revision: 1 },
      },
      { returnDocument: 'after', runValidators: true }
    ));
    return atualizada || await obterBatalhaPorId(batalha.battleId, batalha.groupId);
  }

  async function resolverPendente(battleId, groupId) {
    let batalha = await obterBatalhaPorId(battleId, groupId);
    if (!batalha) return null;

    if (batalha.status === 'WAITING_ACTIONS' && (batalha.actions || []).length >= 2) {
      const reivindicada = await lerDocumento(BattleModel.findOneAndUpdate(
        {
          battleId,
          groupId,
          status: 'WAITING_ACTIONS',
          turnNumber: batalha.turnNumber,
          'actions.1': { $exists: true },
        },
        {
          $set: { status: 'RESOLVING' },
          $inc: { revision: 1 },
        },
        { returnDocument: 'after', runValidators: true }
      ));
      batalha = reivindicada || await obterBatalhaPorId(battleId, groupId);
    }

    if (batalha?.status !== 'RESOLVING') return batalha;
    return persistirResolucao(batalha);
  }

  async function processarPrazoTurno(batalha) {
    const agoraData = obterAgora();
    if (
      !batalha ||
      batalha.status !== 'WAITING_ACTIONS' ||
      !batalha.turnDeadline ||
      new Date(batalha.turnDeadline).getTime() > agoraData.getTime()
    ) return batalha;

    for (const ownerKey of [batalha.challengerKey, batalha.opponentKey]) {
      const submeteu = (batalha.actions || []).some(item => item.participantKey === ownerKey);
      if (submeteu) continue;
      await BattleModel.findOneAndUpdate(
        {
          battleId: batalha.battleId,
          groupId: batalha.groupId,
          status: 'WAITING_ACTIONS',
          turnNumber: batalha.turnNumber,
          turnDeadline: { $lte: agoraData },
          'actions.participantKey': { $ne: ownerKey },
        },
        {
          $push: {
            actions: {
              actionId: batalha.battleId + ':' + batalha.turnNumber + ':' + ownerKey,
              turnNumber: batalha.turnNumber,
              participantKey: ownerKey,
              type: 'PASS',
              submittedAt: agoraData,
            },
          },
        },
        { returnDocument: 'after', runValidators: true }
      );
    }
    return resolverPendente(batalha.battleId, batalha.groupId);
  }

  async function consultarBatalha({ groupId, ownerKey, battleId = null }) {
    const contexto = normalizarContexto(ownerKey, groupId);
    if (!isEnabled(contexto.groupId)) return { status: 'FEATURE_DISABLED' };
    let batalha = await encontrarBatalhaDoParticipante(contexto, battleId);
    if (!batalha) return { status: 'NOT_FOUND' };

    const agoraData = obterAgora();
    if (batalha.status === 'INVITED' &&
        new Date(batalha.invitationExpiresAt).getTime() <= agoraData.getTime()) {
      batalha = await lerDocumento(BattleModel.findOneAndUpdate(
        { battleId: batalha.battleId, status: 'INVITED', activeSlot: true },
        {
          $set: {
            status: 'EXPIRED',
            activeSlot: false,
            endReason: 'INVITE_EXPIRED',
            finishedAt: agoraData,
          },
          $inc: { revision: 1 },
        },
        { returnDocument: 'after', runValidators: true }
      )) || batalha;
    } else if (batalha.status === 'WAITING_ACTIONS' &&
      batalha.turnDeadline &&
      new Date(batalha.turnDeadline).getTime() <= agoraData.getTime()) {
      batalha = await processarPrazoTurno(batalha);
    } else if (batalha.status === 'RESOLVING') {
      batalha = await resolverPendente(batalha.battleId, batalha.groupId);
    }

    return {
      status: 'OK',
      battle: montarResumoPublico(batalha, contexto.ownerKey),
    };
  }

  function normalizarAcao(batalha, ownerKey, type, value) {
    const lado = ladoDoParticipante(batalha, ownerKey);
    if (!lado) return { status: 'NOT_PARTICIPANT' };
    if (type === 'SURRENDER') {
      return { status: 'OK', action: { type: 'SURRENDER' } };
    }
    if (type === 'GUARD') return { status: 'OK', action: { type: 'GUARD' } };

    const equipe = lado === 'challenger' ? batalha.challengerTeam : batalha.opponentTeam;
    const ativoId = batalha.activeCreatureIds?.[lado];
    const ativo = equipe.find(item => item.creatureId === ativoId && !item.defeated && item.vigor > 0);
    if (!ativo) return { status: 'NO_ACTIVE_CREATURE' };

    if (type === 'MOVE') {
      const posicao = Number(value);
      if (!Number.isSafeInteger(posicao) || posicao < 1 || posicao > ativo.techniques.length) {
        return { status: 'TECHNIQUE_NOT_FOUND' };
      }
      const tecnica = ativo.techniques[posicao - 1];
      if (tecnica.cooldownRemaining > 0) {
        return { status: 'TECHNIQUE_COOLDOWN', remaining: tecnica.cooldownRemaining };
      }
      return { status: 'OK', action: { type: 'MOVE', moveId: tecnica.moveId } };
    }

    if (type === 'SWITCH') {
      const posicao = Number(value);
      if (!Number.isSafeInteger(posicao) || posicao < 1 || posicao > equipe.length) {
        return { status: 'SWITCH_TARGET_INVALID' };
      }
      const alvo = equipe[posicao - 1];
      if (!alvo || alvo.creatureId === ativoId || alvo.defeated || alvo.vigor <= 0) {
        return { status: 'SWITCH_TARGET_INVALID' };
      }
      return { status: 'OK', action: { type: 'SWITCH', targetCreatureId: alvo.creatureId } };
    }

    return { status: 'ACTION_INVALID' };
  }

  async function desistirImediatamente(batalha, ownerKey) {
    const lado = ladoDoParticipante(batalha, ownerKey);
    if (!lado) return { status: 'NOT_PARTICIPANT' };
    const vencedor = lado === 'challenger' ? 'opponent' : 'challenger';
    const agoraData = obterAgora();
    const acaoDesafiante = lado === 'challenger'
      ? 'SURRENDER'
      : batalha.actions?.find(item => item.participantKey === batalha.challengerKey)?.type || 'PASS';
    const acaoAdversario = lado === 'opponent'
      ? 'SURRENDER'
      : batalha.actions?.find(item => item.participantKey === batalha.opponentKey)?.type || 'PASS';
    const historia = {
      turnNumber: batalha.turnNumber,
      resolvedAt: agoraData,
      challengerAction: acaoDesafiante,
      opponentAction: acaoAdversario,
      events: ['🏳️ Um participante desistiu. A batalha foi encerrada imediatamente.'],
    };
    const terminada = await lerDocumento(BattleModel.findOneAndUpdate(
      {
        battleId: batalha.battleId,
        groupId: batalha.groupId,
        status: 'WAITING_ACTIONS',
        turnNumber: batalha.turnNumber,
        activeSlot: true,
      },
      {
        $set: {
          status: 'FINISHED',
          activeSlot: false,
          winnerKey: vencedor === 'challenger' ? batalha.challengerKey : batalha.opponentKey,
          outcome: vencedor === 'challenger' ? 'CHALLENGER_WIN' : 'OPPONENT_WIN',
          endReason: 'SURRENDER',
          finishedAt: agoraData,
          turnDeadline: null,
          actions: [],
        },
        $push: { history: historia },
        $inc: { revision: 1 },
      },
      { returnDocument: 'after', runValidators: true }
    ));
    if (!terminada) return { status: 'BATTLE_NOT_WAITING' };
    return {
      status: 'BATTLE_FINISHED',
      battle: montarResumoPublico(terminada, ownerKey),
    };
  }
  async function submeterAcao({ groupId, ownerKey, type, value = null }) {
    const contexto = normalizarContexto(ownerKey, groupId);
    if (!isEnabled(contexto.groupId)) return { status: 'FEATURE_DISABLED' };
    let batalha = await encontrarBatalhaDoParticipante(contexto);
    if (!batalha) return { status: 'NO_ACTIVE_BATTLE' };
    if (batalha.status === 'RESOLVING') batalha = await resolverPendente(batalha.battleId, batalha.groupId);
    if (batalha?.status !== 'WAITING_ACTIONS') return { status: 'BATTLE_NOT_WAITING', battle: montarResumoPublico(batalha, contexto.ownerKey) };

    const agoraData = obterAgora();
    if (batalha.turnDeadline && new Date(batalha.turnDeadline).getTime() <= agoraData.getTime()) {
      const resolvida = await processarPrazoTurno(batalha);
      return {
        status: 'TURN_EXPIRED',
        battle: montarResumoPublico(resolvida, contexto.ownerKey),
      };
    }
    if ((batalha.actions || []).some(item => item.participantKey === contexto.ownerKey)) {
      return {
        status: 'ALREADY_SUBMITTED',
        battle: montarResumoPublico(batalha, contexto.ownerKey),
      };
    }

    const pedido = normalizarAcao(batalha, contexto.ownerKey, type, value);
    if (pedido.status !== 'OK') return pedido;
    if (type === 'SURRENDER') return desistirImediatamente(batalha, contexto.ownerKey);
    const action = {
      actionId: batalha.battleId + ':' + batalha.turnNumber + ':' + contexto.ownerKey,
      turnNumber: batalha.turnNumber,
      participantKey: contexto.ownerKey,
      type: pedido.action.type,
      moveId: pedido.action.moveId || null,
      targetCreatureId: pedido.action.targetCreatureId || null,
      submittedAt: agoraData,
    };
    const atualizada = await lerDocumento(BattleModel.findOneAndUpdate(
      {
        battleId: batalha.battleId,
        groupId: contexto.groupId,
        status: 'WAITING_ACTIONS',
        turnNumber: batalha.turnNumber,
        'actions.participantKey': { $ne: contexto.ownerKey },
      },
      {
        $push: { actions: action },
        $inc: { revision: 1 },
      },
      { returnDocument: 'after', runValidators: true }
    ));
    if (!atualizada) {
      const concorrente = await obterBatalhaPorId(batalha.battleId, contexto.groupId);
      return {
        status: (concorrente?.actions || []).some(item => item.participantKey === contexto.ownerKey)
          ? 'ALREADY_SUBMITTED'
          : 'BATTLE_NOT_WAITING',
        battle: montarResumoPublico(concorrente, contexto.ownerKey),
      };
    }

    if (atualizada.actions.length >= 2) {
      const resolvida = await resolverPendente(batalha.battleId, contexto.groupId);
      return {
        status: resolvida?.status === 'FINISHED' ? 'BATTLE_FINISHED' : 'TURN_RESOLVED',
        battle: montarResumoPublico(resolvida, contexto.ownerKey),
      };
    }

    return {
      status: 'ACTION_RECORDED',
      battle: montarResumoPublico(atualizada, contexto.ownerKey),
    };
  }

  async function consultarHistorico({ groupId, ownerKey, limite = LIMITE_HISTORICO }) {
    const contexto = normalizarContexto(ownerKey, groupId);
    const consulta = BattleModel.find({
      groupId: contexto.groupId,
      participantKeys: contexto.ownerKey,
    });
    if (consulta && typeof consulta.sort === 'function') consulta.sort({ createdAt: -1 });
    if (consulta && typeof consulta.limit === 'function') consulta.limit(Math.min(20, Math.max(1, limite)));
    const batalhas = await lerDocumento(consulta);
    return (Array.isArray(batalhas) ? batalhas : []).map(batalha => ({
      battleId: batalha.battleId,
      createdAt: batalha.createdAt,
      status: batalha.status,
      outcome: batalha.outcome,
      winnerKey: batalha.winnerKey,
      endReason: batalha.endReason,
      turns: (batalha.history || []).length,
      opponentKey: batalha.challengerKey === contexto.ownerKey ? batalha.opponentKey : batalha.challengerKey,
    }));
  }

  return {
    criarDesafio,
    aceitarDesafio,
    recusarDesafio,
    consultarBatalha,
    submeterAcao,
    consultarHistorico,
    obterEquipe: prepararEquipe,
  };
}

module.exports = {
  DURACAO_CONVITE_MS,
  DURACAO_TURNO_MS,
  criarServicoBatalha,
  montarResumoPublico,
};
