'use strict';

const crypto = require('node:crypto');
const { normalizarJidUsuario } = require('../../identity');
const { TZ, hojeStr } = require('../../tempo');
const { lerDocumento, filtroRevisao } = require('./contexto');
const { nivelPorXp } = require('./progressao');
const {obterTecnicasDaEspecie}=require('../../../config/tico-creatures/tecnicas');

const MAX_RESGATES_TREINO_DIA = 2;
const MAX_TENTATIVAS_CAS = 12;
const RECOMPENSA_XP_TREINO = 35;
const RECOMPENSA_XP_BATALHA=15,MAX_RESGATES_BATALHA_DIA=1,MAX_RESGATES_EXPEDICAO_DIA=1,MAX_XP_EXPEDICAO=20;
const ZONA_DIARIA = TZ;

function dataSegura(valor) {
  const data = valor instanceof Date ? new Date(valor.getTime()) : new Date(valor);
  if (!Number.isFinite(data.getTime())) throw new TypeError('A data do serviço de recompensas é inválida.');
  return data;
}

function obterPeriodoDiario(data) {
  return hojeStr(data);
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
  reserveOwnership = require('./propriedade').comReservaPropriedade,
} = {}) {
  if (!CreatureModel || !RewardModel) {
    throw new TypeError('Os modelos Creature e CreatureRewardLedger são obrigatórios.');
  }

  function obterAgora() {
    return dataSegura(agora());
  }

  async function reservarSlot({
    sourceId,
    ownerKey,
    groupId,
    creatureId,
    periodKey,
    trainingFocus=null, sourceType='TRAINING', amount=RECOMPENSA_XP_TREINO, limit=MAX_RESGATES_TREINO_DIA,
  }) {
    const rewardId = criarRewardId({
      sourceType,
      sourceId,
      ownerKey,
      groupId,
      creatureId,
      rewardType: 'CREATURE_XP',
    });
    const existente = await lerDocumento(RewardModel.findOne({ rewardId }));
    if (existente) return { status: 'EXISTING', reward: existente };

    for (let slot = 1; slot <= limit; slot++) {
      try {
        const reward = await reserveOwnership([{ ownerKey, groupId, creatureId }], async session => {
          const payload = {
          rewardId,
          sourceType,
          sourceId,
          rewardType: 'CREATURE_XP',
          ownerKey,
          groupId,
          creatureId,
          amount,
          periodKey,
          trainingFocus,
          periodSlot: slot,
          status: 'PENDING',
          createdAt: obterAgora(),
        };
          return session ? (await RewardModel.create([payload], { session }))[0] : RewardModel.create(payload);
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
      const novoNivel=nivelPorXp(xpAtual);
      const learned=[...new Set([...(criatura.learnedTechniqueIds||[]),...obterTecnicasDaEspecie(criatura.speciesId,novoNivel).map(t=>t.moveId)])];
      const training=recompensa.sourceType==='TRAINING';
      const atualizado = await lerDocumento(CreatureModel.findOneAndUpdate(
        {
          creatureId: recompensa.creatureId,
          ownerKey: recompensa.ownerKey,
          groupId: recompensa.groupId,
          xp: xpAnterior,
          progressionRevision: filtroRevisao(revisao),
          xpRewardReceipts: { $ne: recompensa.rewardId },
        },
        {
          $set: { xp: xpAtual, level: novoNivel, learnedTechniqueIds:learned, ...(training?{bond:Math.min(100,(Number(criatura.bond)||0)+2),...(recompensa.trainingFocus?{trainingFocus:recompensa.trainingFocus}:{})}:{}) },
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
    // O ledger persistido (não um DTO ou valor do cliente) é a fonte de verdade.
    const rewardId = recompensa?.rewardId;
    if (typeof rewardId !== 'string' || !rewardId) return { status: 'REWARD_NOT_FOUND' };
    try {
      const registro = await lerDocumento(RewardModel.findOne({ rewardId }));
      if (!registro) return { status: 'REWARD_NOT_FOUND' };
      if (registro.rewardType !== 'CREATURE_XP' || !Number.isSafeInteger(registro.amount) || registro.amount <= 0 ||
          registro.ownerKey !== recompensa.ownerKey || registro.groupId !== recompensa.groupId ||
          registro.creatureId !== recompensa.creatureId) return { status: 'REWARD_INVALID' };
      const xp = await aplicarReciboXp(registro);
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

  // Parâmetros de recompensa definidos exclusivamente pelo servidor.
  const reservarSlotTreino=({sourceId,ownerKey,groupId,creatureId,periodKey,trainingFocus=null})=>reservarSlot({sourceId,ownerKey,groupId,creatureId,periodKey,trainingFocus});
  const reservarSlotBatalha=({sourceId,ownerKey,groupId,creatureId,finishedAt})=>reservarSlot({sourceId,ownerKey,groupId,creatureId,periodKey:obterPeriodoDiario(dataSegura(finishedAt)),sourceType:'BATTLE',amount:RECOMPENSA_XP_BATALHA,limit:MAX_RESGATES_BATALHA_DIA});
  const reservarSlotExpedicao=({sourceId,ownerKey,groupId,creatureId,periodKey,amount})=>{
    if(!Number.isSafeInteger(amount)||amount<1||amount>MAX_XP_EXPEDICAO||!/^\d{4}-\d{2}-\d{2}$/u.test(periodKey))throw Error('Recompensa de expedição inválida');
    return reservarSlot({sourceId,ownerKey,groupId,creatureId,periodKey,sourceType:'EXPEDITION',amount,limit:MAX_RESGATES_EXPEDICAO_DIA});
  };
  return { reservarSlotTreino, reservarSlotBatalha, reservarSlotExpedicao, aplicarRecompensaXp };
}

module.exports = {
  MAX_RESGATES_TREINO_DIA,
  RECOMPENSA_XP_TREINO,
  RECOMPENSA_XP_BATALHA,MAX_RESGATES_BATALHA_DIA,MAX_RESGATES_EXPEDICAO_DIA,MAX_XP_EXPEDICAO,
  ZONA_DIARIA,
  obterPeriodoDiario,
  criarRewardId,
  criarMotorRecompensas,
};
