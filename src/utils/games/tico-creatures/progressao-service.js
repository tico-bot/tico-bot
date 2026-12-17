'use strict';

const { normalizarJidUsuario } = require('../../identity');
const catalogo = require('../../../config/tico-creatures');
const Creature = require('../../../models/games/tico-creatures/Creature');
const TrainingSession = require('../../../models/games/tico-creatures/CreatureTrainingSession');
const RewardLedger = require('../../../models/games/tico-creatures/CreatureRewardLedger');
const {
  nivelPorXp,
  calcularProgressoCriatura,
  pontosDesenvolvimentoConquistados,
  validarDistribuicaoAtributos,
  calcularAtributosDesenvolvidos,
} = require('./progressao');
const {
  MAX_RESGATES_TREINO_DIA,
  RECOMPENSA_XP_TREINO,
  obterPeriodoDiario,
  criarMotorRecompensas,
} = require('./recompensas');

const DURACAO_TREINO_MS = 30 * 60 * 1000;
const MAX_TENTATIVAS_CAS = 12;
const FOCOS_TREINO = Object.freeze(['potencia', 'guarda', 'mobilidade', 'equilibrio']);
const ATRIBUTOS = Object.freeze(['vigor', 'attack', 'defense', 'agility']);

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

function normalizarFoco(foco) {
  const valor = String(foco || 'equilibrio').trim().toLocaleLowerCase('pt-BR');
  if (!FOCOS_TREINO.includes(valor)) {
    throw new RangeError('O foco deve ser potência, guarda, mobilidade ou equilíbrio.');
  }
  return valor;
}

function filtroRevisao(revisao) {
  return revisao === 0 ? { $in: [0, null] } : revisao;
}

function criarServicoProgressao({
  CreatureModel = Creature,
  TrainingModel = TrainingSession,
  RewardModel = RewardLedger,
  agora = () => new Date(),
  uuid = require('node:crypto').randomUUID,
  isEnabled = () => true,
} = {}) {
  function obterAgora() {
    const valor = agora();
    const data = valor instanceof Date ? new Date(valor.getTime()) : new Date(valor);
    if (!Number.isFinite(data.getTime())) throw new TypeError('O relógio da progressão é inválido.');
    return data;
  }

  async function obterCriatura(ownerKey, groupId, creatureId) {
    return lerDocumento(CreatureModel.findOne({
      creatureId: String(creatureId || '').trim(),
      ownerKey,
      groupId,
    }));
  }

  const motorRecompensas = criarMotorRecompensas({
    CreatureModel,
    RewardModel,
    agora: obterAgora,
  });

  async function iniciarTreino({ ownerKey, groupId, creatureId, focus = 'equilibrio' }) {
    const contexto = normalizarContexto(ownerKey, groupId);
    if (!isEnabled(contexto.groupId)) return { status: 'FEATURE_DISABLED' };
    const idCriatura = String(creatureId || '').trim();
    if (!idCriatura) throw new TypeError('É necessário indicar a criatura.');
    const foco = normalizarFoco(focus);
    const criatura = await obterCriatura(contexto.ownerKey, contexto.groupId, idCriatura);
    if (!criatura) return { status: 'CREATURE_NOT_FOUND' };

    const ativa = await lerDocumento(TrainingModel.findOne({
      creatureId: idCriatura,
      activeSlot: true,
    }));
    if (ativa) return { status: 'SESSION_EXISTS', session: ativa };

    const inicio = obterAgora();
    try {
      const session = await TrainingModel.create({
        sessionId: uuid(),
        creatureId: idCriatura,
        ownerKey: contexto.ownerKey,
        groupId: contexto.groupId,
        focus: foco,
        status: 'RUNNING',
        activeSlot: true,
        startedAt: inicio,
        completesAt: new Date(inicio.getTime() + DURACAO_TREINO_MS),
      });

      return { status: 'STARTED', session };
    } catch (error) {
      if (error?.code !== 11000) throw error;
      const concorrente = await lerDocumento(TrainingModel.findOne({
        creatureId: idCriatura,
        activeSlot: true,
      }));
      return { status: 'SESSION_EXISTS', session: concorrente || null };
    }
  }

  async function consultarTreino({ ownerKey, groupId, creatureId }) {
    const contexto = normalizarContexto(ownerKey, groupId);
    const consulta = TrainingModel.findOne({
      creatureId: String(creatureId || '').trim(),
      ownerKey: contexto.ownerKey,
      groupId: contexto.groupId,
    });
    if (consulta && typeof consulta.sort === 'function') {
      consulta.sort({ createdAt: -1, _id: -1 });
    }
    return lerDocumento(consulta);
  }

  async function resgatarTreino({ ownerKey, groupId, creatureId }) {
    const contexto = normalizarContexto(ownerKey, groupId);
    if (!isEnabled(contexto.groupId)) return { status: 'FEATURE_DISABLED' };
    const idCriatura = String(creatureId || '').trim();
    if (!idCriatura) throw new TypeError('É necessário indicar a criatura.');

    let sessao = await consultarTreino({
      ownerKey: contexto.ownerKey,
      groupId: contexto.groupId,
      creatureId: idCriatura,
    });
    if (!sessao) return { status: 'NO_SESSION' };
    if (sessao.status === 'CLAIMED') {
      return { status: 'ALREADY_CLAIMED', session: sessao };
    }

    const agoraData = obterAgora();
    const terminaEm = new Date(sessao.completesAt).getTime();
    if (agoraData.getTime() < terminaEm) {
      return {
        status: 'NOT_READY',
        session: sessao,
        remainingMs: terminaEm - agoraData.getTime(),
      };
    }

    if (sessao.status === 'RUNNING') {
      const concluida = await lerDocumento(TrainingModel.findOneAndUpdate(
        {
          sessionId: sessao.sessionId,
          ownerKey: contexto.ownerKey,
          groupId: contexto.groupId,
          status: 'RUNNING',
          completesAt: { $lte: agoraData },
        },
        { $set: { status: 'COMPLETED', completedAt: agoraData } },
        { returnDocument: 'after', runValidators: true }
      ));
      sessao = concluida || await consultarTreino({
        ownerKey: contexto.ownerKey,
        groupId: contexto.groupId,
        creatureId: idCriatura,
      });
    }

    if (!sessao || sessao.status === 'CLAIMED') {
      return { status: 'ALREADY_CLAIMED', session: sessao };
    }
    if (sessao.status !== 'COMPLETED') return { status: 'SESSION_UNAVAILABLE', session: sessao };

    const reserva = await motorRecompensas.reservarSlotTreino({
      sourceId: sessao.sessionId,
      ownerKey: contexto.ownerKey,
      groupId: contexto.groupId,
      creatureId: idCriatura,
      periodKey: obterPeriodoDiario(agoraData),
    });
    if (reserva.status === 'DAILY_LIMIT') {
      return { status: 'DAILY_LIMIT', session: sessao, limit: MAX_RESGATES_TREINO_DIA };
    }

    if (reserva.reward.status === 'APPLIED') {
      await TrainingModel.findOneAndUpdate(
        { sessionId: sessao.sessionId, status: { $ne: 'CLAIMED' } },
        {
          $set: {
            status: 'CLAIMED',
            activeSlot: false,
            claimedAt: reserva.reward.appliedAt,
            rewardId: reserva.reward.rewardId,
          },
        },
        { returnDocument: 'after', runValidators: true }
      );
      return { status: 'ALREADY_CLAIMED', session: sessao, reward: reserva.reward };
    }

    const aplicado = await motorRecompensas.aplicarRecompensaXp(reserva.reward);
    if (aplicado.status !== 'APPLIED') {
      return {
        status: aplicado.status === 'CREATURE_NOT_FOUND' ? 'CREATURE_NOT_FOUND' : 'RECOVERY_PENDING',
        session: sessao,
        rewardId: reserva.reward.rewardId,
      };
    }

    const sessaoFinal = await lerDocumento(TrainingModel.findOneAndUpdate(
      {
        sessionId: sessao.sessionId,
        ownerKey: contexto.ownerKey,
        groupId: contexto.groupId,
        status: { $in: ['RUNNING', 'COMPLETED'] },
      },
      {
        $set: {
          status: 'CLAIMED',
          activeSlot: false,
          claimedAt: obterAgora(),
          rewardId: reserva.reward.rewardId,
        },
      },
      { returnDocument: 'after', runValidators: true }
    ));

    return {
      status: 'CLAIMED',
      session: sessaoFinal || sessao,
      reward: aplicado.reward,
      xp: aplicado.xp,
      replayed: reserva.status === 'EXISTING' || aplicado.xp.status === 'ALREADY_APPLIED',
    };
  }

  async function distribuirPontos({ ownerKey, groupId, creatureId, attribute, amount = 1 }) {
    const contexto = normalizarContexto(ownerKey, groupId);
    if (!isEnabled(contexto.groupId)) return { status: 'FEATURE_DISABLED' };
    const idCriatura = String(creatureId || '').trim();
    const atributo = String(attribute || '').trim().toLowerCase();
    const quantidade = Number(amount);
    if (!idCriatura) throw new TypeError('É necessário indicar a criatura.');
    if (!ATRIBUTOS.includes(atributo)) {
      throw new RangeError('Atributo inválido. Use vigor, attack, defense ou agility.');
    }
    if (!Number.isSafeInteger(quantidade) || quantidade < 1 || quantidade > 8) {
      throw new RangeError('A quantidade deve ser um inteiro entre 1 e 8.');
    }

    for (let tentativa = 0; tentativa < MAX_TENTATIVAS_CAS; tentativa++) {
      const criatura = await obterCriatura(contexto.ownerKey, contexto.groupId, idCriatura);
      if (!criatura) return { status: 'CREATURE_NOT_FOUND' };
      const especie = catalogo.obterEspeciePorId(criatura.speciesId);
      if (!especie) return { status: 'SPECIES_NOT_FOUND' };

      const xp = Number(criatura.xp) || 0;
      const nivel = nivelPorXp(xp);
      const alocados = Object.fromEntries(ATRIBUTOS.map(chave => [
        chave,
        Number(criatura.allocatedStats?.[chave]) || 0,
      ]));
      const validacao = validarDistribuicaoAtributos(especie.baseStats, alocados, nivel);
      if (validacao.pontosDisponiveis < quantidade) {
        return {
          status: 'NOT_ENOUGH_POINTS',
          level: nivel,
          available: validacao.pontosDisponiveis,
          allocatedStats: alocados,
        };
      }
      if (alocados[atributo] + quantidade > 8) {
        return {
          status: 'ATTRIBUTE_LIMIT',
          level: nivel,
          available: validacao.pontosDisponiveis,
          attributeLimit: 8,
          allocatedStats: alocados,
        };
      }

      const novosAlocados = { ...alocados, [atributo]: alocados[atributo] + quantidade };
      const revisao = Number.isSafeInteger(criatura.progressionRevision)
        ? criatura.progressionRevision
        : 0;
      const atualizada = await lerDocumento(CreatureModel.findOneAndUpdate(
        {
          creatureId: idCriatura,
          ownerKey: contexto.ownerKey,
          groupId: contexto.groupId,
          xp,
          progressionRevision: filtroRevisao(revisao),
        },
        {
          $set: { allocatedStats: novosAlocados, level: nivel },
          $inc: { progressionRevision: 1 },
        },
        { returnDocument: 'after', runValidators: true }
      ));

      if (atualizada) {
        return {
          status: 'ALLOCATED',
          level: nivel,
          allocatedStats: novosAlocados,
          attributes: calcularAtributosDesenvolvidos(especie.baseStats, novosAlocados, nivel),
          pointsRemaining: validacao.pontosDisponiveis - quantidade,
          creature: atualizada,
        };
      }
    }

    return { status: 'CONFLICT_RETRY' };
  }

  function consultarProgresso(criatura) {
    if (!criatura) return null;
    const especie = catalogo.obterEspeciePorId(criatura.speciesId);
    if (!especie) return null;
    const xp = Number(criatura.xp) || 0;
    const nivel = nivelPorXp(xp);
    const allocatedStats = Object.fromEntries(ATRIBUTOS.map(chave => [
      chave,
      Number(criatura.allocatedStats?.[chave]) || 0,
    ]));
    const validacao = validarDistribuicaoAtributos(especie.baseStats, allocatedStats, nivel);
    return {
      creatureId: criatura.creatureId,
      species: especie.name,
      xp: calcularProgressoCriatura(xp),
      level: nivel,
      developmentPoints: pontosDesenvolvimentoConquistados(nivel),
      pointsAllocated: validacao.totalDistribuido,
      pointsAvailable: validacao.pontosDisponiveis,
      allocatedStats,
      attributes: calcularAtributosDesenvolvidos(especie.baseStats, allocatedStats, nivel),
    };
  }

  return {
    iniciarTreino,
    consultarTreino,
    resgatarTreino,
    distribuirPontos,
    consultarProgresso,
  };
}

module.exports = {
  DURACAO_TREINO_MS,
  XP_POR_TREINO: RECOMPENSA_XP_TREINO,
  MAX_RESGATES_TREINO_DIA,
  obterPeriodoDiario,
  FOCOS_TREINO,
  ATRIBUTOS,
  criarServicoProgressao,
};
