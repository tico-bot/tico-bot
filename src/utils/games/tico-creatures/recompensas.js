'use strict';

const crypto = require('node:crypto');
const { normalizarJidUsuario } = require('../../identity');
const { nivelPorXp } = require('./progressao');

const MAX_RESGATES_TREINO_DIA = 2;
const MAX_TENTATIVAS_CAS = 12;
const RECOMPENSA_XP_TREINO = 35;
const ZONA_DIARIA = 'America/Sao_Paulo';

function dataSegura(valor) {
  const data = valor instanceof Date ? new Date(valor.getTime()) : new Date(valor);
  if (!Number.isFinite(data.getTime())) throw new TypeError('A data do serviço de recompensas é inválida.');
  return data;
}

function obterPeriodoDiario(data) {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: ZONA_DIARIA,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(data);
  const valores = Object.fromEntries(partes.map(item => [item.type, item.value]));
  return valores.year + '-' + valores.month + '-' + valores.day;
}

function criarRewardId({ sourceType, sourceId, ownerKey, groupId, creatureId, rewardType }) {
  const owner = normalizarJidUsuario(ownerKey);
  const chave = [
    sourceType, sourceId, owner, String(groupId).toLowerCase(),
    creatureId, rewardType,
  ].join('|');
  return crypto.createHash('sha256').update(chave).digest('hex');
}

function criarMotorRecompensas({
  CreatureModel,
  RewardModel,
  agora = () => new Date(),
} = {}) {
  if (!CreatureModel || !RewardModel) {
    throw new TypeError('Os modelos Creature e CreatureRewardLedger são obrigatórios.');
  }

  function obterAgora() {
    return dataSegura(agora());
  }

  async function reservarSlotTreino({
    sourceId,
    ownerKey,
    groupId,
    creatureId,
    periodKey,
  }) {
    const rewardId = criarRewardId({
      sourceType: 'TRAINING',
      sourceId,
      ownerKey,
      groupId,
      creatureId,
      rewardType: 'CREATURE_XP',
    });
    const existente = await lerDocumento(RewardModel.findOne({ rewardId }));
    if (existente) return { status: 'EXISTING', reward: existente };

    for (let slot = 1; slot <= MAX_RESGATES_TREINO_DIA; slot++) {
      try {
        const reward = await RewardModel.create({
          rewardId,
          sourceType: 'TRAINING',
          sourceId,
          rewardType: 'CREATURE_XP',
          ownerKey,
          groupId,
          creatureId,
          amount: RECOMPENSA_XP_TREINO,
          periodKey,
          periodSlot: slot,
          status: 'PENDING',
          createdAt: obterAgora(),
        });
        return { status: 'RESERVED', reward };
      } catch (error) {
        if (error?.code !== 11000) throw error;
        const repetida = await lerDocumento(RewardModel.findOne({ rewardId }));
        if (repetida) return { status: 'EXISTING', reward: repetida };
        // Slot ocupado por outro treino deste indivíduo: tenta o próximo.
      }
    }
    return { status: 'DAILY_LIMIT' };
  }

  async function marcarFalhaRecuperavel(rewardId, error) {
    await RewardModel.findOneAndUpdate(
      { rewardId, status: { $in: ['PENDING', 'FAILED_RETRYABLE'] } },
      {
        $set: {
          status: 'FAILED_RETRYABLE',
          lastError: String(error?.message || error || 'Falha desconhecida').slice(0, 500),
        },
      },
      { returnDocument: 'after', runValidators: true }
    );
  }

  async function marcarRecompensaAplicada(rewardId) {
    const aplicada = await lerDocumento(RewardModel.findOneAndUpdate(
      { rewardId, status: { $in: ['PENDING', 'FAILED_RETRYABLE'] } },
      { $set: { status: 'APPLIED', appliedAt: obterAgora(), lastError: null } },
      { returnDocument: 'after', runValidators: true }
    ));
    return aplicada || lerDocumento(RewardModel.findOne({ rewardId }));
  }

  async function aplicarReciboXp(recompensa) {
    for (let tentativa = 0; tentativa < MAX_TENTATIVAS_CAS; tentativa++) {
      const criatura = await lerDocumento(CreatureModel.findOne({
        creatureId: recompensa.creatureId,
        ownerKey: recompensa.ownerKey,
        groupId: recompensa.groupId,
      }));
      if (!criatura) return { status: 'CREATURE_NOT_FOUND' };

      const recibos = Array.isArray(criatura.xpRewardReceipts) ? criatura.xpRewardReceipts : [];
      const xpAnterior = Number(criatura.xp) || 0;
      const nivelAnterior = nivelPorXp(xpAnterior);
      if (recibos.includes(recompensa.rewardId)) {
        return {
          status: 'ALREADY_APPLIED',
          xpAnterior,
          xpAtual: xpAnterior,
          nivelAnterior,
          nivelAtual: nivelPorXp(xpAnterior),
        };
      }

      const xpAtual = xpAnterior + Number(recompensa.amount);
      if (!Number.isSafeInteger(xpAtual)) return { status: 'XP_LIMIT', xpAnterior, nivelAnterior };

      const revisao = Number.isSafeInteger(criatura.progressionRevision)
        ? criatura.progressionRevision
        : 0;
      const atualizado = await lerDocumento(CreatureModel.findOneAndUpdate(
        {
          creatureId: recompensa.creatureId,
          ownerKey: recompensa.ownerKey,
          groupId: recompensa.groupId,
          xp: xpAnterior,
          progressionRevision: (revisao === 0 ? { $in: [0, null] } : revisao),
          xpRewardReceipts: { $ne: recompensa.rewardId },
        },
        {
          $set: { xp: xpAtual, level: nivelPorXp(xpAtual) },
          $addToSet: { xpRewardReceipts: recompensa.rewardId },
          $inc: { progressionRevision: 1 },
        },
        { returnDocument: 'after', runValidators: true }
      ));

      if (atualizado) {
        return {
          status: 'APPLIED',
          xpAnterior,
          xpAtual,
          nivelAnterior,
          nivelAtual: nivelPorXp(xpAtual),
          creature: atualizado,
        };
      }
    }
    return { status: 'CONFLICT_RETRY' };
  }

  async function aplicarRecompensaXp(recompensa) {
    try {
      const xp = await aplicarReciboXp(recompensa);
      if (!['APPLIED', 'ALREADY_APPLIED'].includes(xp.status)) {
        return { status: xp.status, xp };
      }
      const ledger = await marcarRecompensaAplicada(recompensa.rewardId);
      if (!ledger || ledger.status !== 'APPLIED') {
        throw new Error('O ledger ainda não confirmou a aplicação da recompensa.');
      }
      return { status: 'APPLIED', xp, reward: ledger };
    } catch (error) {
      await marcarFalhaRecuperavel(recompensa.rewardId, error);
      return { status: 'RECOVERY_PENDING', rewardId: recompensa.rewardId };
    }
  }

  return { reservarSlotTreino, aplicarRecompensaXp };
}

async function lerDocumento(consulta) {
  return consulta && typeof consulta.lean === 'function' ? consulta.lean() : consulta;
}

module.exports = {
  MAX_RESGATES_TREINO_DIA,
  RECOMPENSA_XP_TREINO,
  ZONA_DIARIA,
  obterPeriodoDiario,
  criarRewardId,
  criarMotorRecompensas,
};
