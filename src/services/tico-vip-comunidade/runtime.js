'use strict';

const {
  createTicoCommunitySubscriptionModel,
} = require('../../models/billing/TicoCommunitySubscription');

const { createCommunityInstanceSynchronizer } = require('./sincronizacao-instancias');
const { addCalendarMonths } = require('./calendario-assinatura');

const REMINDER_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;

async function resolveLean(query) {
  return query && typeof query.lean === 'function' ? query.lean() : query;
}

function isSubscriptionActive(subscription, now = new Date()) {
  if (!subscription || subscription.status !== 'active') return false;
  const expiresAt = new Date(subscription.expiresAt);
  const currentTime = now instanceof Date ? now.getTime() : new Date(now).getTime();
  return Number.isFinite(expiresAt.getTime()) &&
    Number.isFinite(currentTime) &&
    expiresAt.getTime() > currentTime &&
    typeof subscription.instanceId === 'string' &&
    subscription.instanceId.trim().length > 0;
}

/**
 * Faz a ponte entre as assinaturas comunitárias do banco secundário
 * compartilhado e o gerenciador local de processos WhatsApp.
 */
function createTicoCommunityRuntime({
  databaseManager,
  instanceManager,
  modelFactory = createTicoCommunitySubscriptionModel,
  now = () => new Date(),
  reminderWindowMs = REMINDER_WINDOW_MS,
} = {}) {
  if (!databaseManager || typeof databaseManager.connect !== 'function') {
    throw new TypeError('Informe o gerenciador do banco secundário.');
  }
  if (!instanceManager || typeof instanceManager.start !== 'function' ||
      typeof instanceManager.stop !== 'function' ||
      typeof instanceManager.list !== 'function') {
    throw new TypeError('Informe um gerenciador de instâncias válido.');
  }

  let modelPromise = null;

  async function getSubscriptionModel() {
    if (!modelPromise) {
      modelPromise = Promise.resolve()
        .then(() => databaseManager.connect())
        .then(connection => modelFactory(connection))
        .catch(error => {
          modelPromise = null;
          throw error;
        });
    }
    return modelPromise;
  }

  async function findSubscription(communityId) {
    const Model = await getSubscriptionModel();
    const query = Model.findOne({ communityId: String(communityId || '').trim() });
    return resolveLean(query);
  }

  async function getCommunitySubscription(communityId) {
    return findSubscription(communityId);
  }

  async function listCommunitySubscriptionsForOwner(identity) {
    const aliases = [...new Set((identity?.aliases || []).filter(value =>
      typeof value === 'string' && value.includes('@')
    ))];
    if (!aliases.length) return [];
    const Model = await getSubscriptionModel();
    const query = Model.find({
      $or: [
        { ownerJid: { $in: aliases } },
        { ownerAliases: { $in: aliases } },
      ],
    });
    const rows = await resolveLean(query);
    return Array.isArray(rows) ? rows : [];
  }

  async function listAllCommunitySubscriptions() {
    const Model = await getSubscriptionModel();
    const rows = await resolveLean(Model.find({}));
    return Array.isArray(rows) ? rows : [];
  }

  async function getActiveCommunitySubscriptionForGroup(groupId, currentTime = now()) {
    const normalizedGroupId = String(groupId || '').trim();
    if (!normalizedGroupId.endsWith('@g.us')) return null;
    const Model = await getSubscriptionModel();
    const query = Model.findOne({
      'groups.groupId': normalizedGroupId,
      status: 'active',
      expiresAt: { $gt: currentTime },
    });
    const subscription = await resolveLean(query);
    if (!isSubscriptionActive(subscription, currentTime)) return null;
    if (typeof subscription.dedicatedNumber !== 'string' ||
        !/^\+?[0-9]{8,15}$/.test(subscription.dedicatedNumber.trim())) return null;
    return subscription;
  }

  async function listActiveCommunitySubscriptions(currentTime = now()) {
    const Model = await getSubscriptionModel();
    const query = Model.find({
      status: 'active',
      expiresAt: { $gt: currentTime },
    });
    const rows = await resolveLean(query);
    return (Array.isArray(rows) ? rows : []).filter(subscription =>
      isSubscriptionActive(subscription, currentTime) &&
      typeof subscription.dedicatedNumber === 'string' &&
      /^\+?[0-9]{8,15}$/.test(subscription.dedicatedNumber.trim())
    );
  }

  async function provisionCommunity(communityId) {
    const subscription = await findSubscription(communityId);
    if (!subscription) {
      return { started: false, reason: 'SUBSCRIPTION_NOT_FOUND' };
    }
    if (!isSubscriptionActive(subscription, now())) {
      return {
        started: false,
        reason: 'INACTIVE_SUBSCRIPTION',
        communityId: subscription.communityId,
        instanceId: subscription.instanceId,
      };
    }
    if (typeof subscription.dedicatedNumber !== 'string' ||
        !/^\+?[0-9]{8,15}$/.test(subscription.dedicatedNumber.trim())) {
      return {
        started: false,
        reason: 'DEDICATED_NUMBER_NOT_CONFIGURED',
        communityId: subscription.communityId,
        instanceId: subscription.instanceId,
      };
    }

    return {
      ...instanceManager.start(subscription.instanceId),
      communityId: subscription.communityId,
    };
  }

  /**
   * Aplica uma aprovação PIX no banco comunitário e provisiona o processo.
   * lastPaymentRequestId torna a operação idempotente durante uma nova tentativa
   * administrativa após uma interrupção entre a gravação e a confirmação PIX.
   */
  async function activateCommunitySubscription({
    communityId,
    instanceId,
    ownerJid,
    ownerAliases = [],
    ownerPhone = null,
    ownerName = 'Responsável',
    amountCents,
    originalAmountCents,
    durationMonths = 1,
    campaign = 'christmas',
    paymentRequestId,
  } = {}) {
    const normalizedCommunityId = String(communityId || '').trim();
    const normalizedInstanceId = String(instanceId || '').trim();
    const requestId = String(paymentRequestId || '').trim().toUpperCase();
    if (!normalizedCommunityId || !normalizedInstanceId || !requestId || !ownerJid) {
      throw new TypeError('Dados obrigatórios ausentes para ativar a assinatura comunitária.');
    }

    const Model = await getSubscriptionModel();
    const alreadyApplied = await resolveLean(
      Model.findOne({ lastPaymentRequestId: requestId })
    );
    if (alreadyApplied) {
      const provisioning = await provisionCommunity(alreadyApplied.communityId);
      return {
        subscription: alreadyApplied,
        provisioning,
        idempotent: true,
      };
    }

    const current = await resolveLean(Model.findOne({ communityId: normalizedCommunityId }));
    if (current && current.instanceId !== normalizedInstanceId) {
      throw new Error('O identificador da instância não corresponde à comunidade registrada.');
    }
    if (current && ['suspended', 'cancelled'].includes(current.status)) {
      throw new Error('Esta comunidade está suspensa ou cancelada e exige revisão administrativa.');
    }

    const currentTime = now();
    const validCurrentExpiry = current?.expiresAt && new Date(current.expiresAt) > currentTime;
    const baseDate = validCurrentExpiry ? new Date(current.expiresAt) : currentTime;
    const expiresAt = addCalendarMonths(baseDate, durationMonths);
    const update = {
      $set: {
        instanceId: normalizedInstanceId,
        ownerJid,
        ownerAliases: Array.isArray(ownerAliases) ? ownerAliases : [],
        ownerPhone,
        ownerName,
        status: 'active',
        amountCents: Number(amountCents),
        originalAmountCents: Number(originalAmountCents),
        durationMonths: Number(durationMonths),
        campaign,
        startedAt: current?.startedAt || currentTime,
        expiresAt,
        reminderForExpiry: null,
        lastPaymentRequestId: requestId,
      },
      $setOnInsert: {
        communityId: normalizedCommunityId,
        groups: [],
      },
    };

    const subscription = await Model.findOneAndUpdate(
      { communityId: normalizedCommunityId },
      update,
      { returnDocument: 'after', upsert: true, setDefaultsOnInsert: true },
    );
    if (!subscription) {
      throw new Error('Não foi possível salvar a assinatura no banco comunitário.');
    }

    const provisioning = await provisionCommunity(normalizedCommunityId);
    return { subscription, provisioning, idempotent: false };
  }

  async function reserveFreeGroupTransfer({ communityId, requestId, reservedAt = now() } = {}) {
    const id = String(communityId || '').trim();
    const request = String(requestId || '').trim().toUpperCase();
    const currentTime = reservedAt instanceof Date ? reservedAt : new Date(reservedAt);
    if (!id || !request || Number.isNaN(currentTime.getTime())) {
      throw new TypeError('Informe uma comunidade, solicitação e data válidas para reservar a transferência.');
    }

    const Model = await getSubscriptionModel();
    const eligibleAfter = new Date(currentTime.getTime() - 7 * 24 * 60 * 60 * 1000);
    const reserved = await Model.findOneAndUpdate({
      communityId: id,
      status: 'active',
      expiresAt: { $gt: currentTime },
      $and: [
        { $or: [
          { lastFreeGroupTransferAt: null },
          { lastFreeGroupTransferAt: { $lte: eligibleAfter } },
        ] },
        { $or: [
          { freeGroupTransferPendingRequestId: null },
          { freeGroupTransferPendingRequestId: { $exists: false } },
        ] },
      ],
    }, {
      $set: {
        freeGroupTransferPendingRequestId: request,
        freeGroupTransferReservedAt: currentTime,
      },
    }, { returnDocument: 'after' });

    if (reserved) return { reserved: true, subscription: reserved };

    const current = await findSubscription(id);
    if (!current || !isSubscriptionActive(current, currentTime)) {
      return { reserved: false, reason: 'INACTIVE_SUBSCRIPTION' };
    }
    if (current.freeGroupTransferPendingRequestId) {
      return {
        reserved: false,
        reason: 'TRANSFER_PENDING',
        pendingRequestId: current.freeGroupTransferPendingRequestId,
      };
    }
    const lastUsed = current.lastFreeGroupTransferAt
      ? new Date(current.lastFreeGroupTransferAt)
      : null;
    return {
      reserved: false,
      reason: 'WEEKLY_LIMIT',
      nextAvailableAt: lastUsed && !Number.isNaN(lastUsed.getTime())
        ? new Date(lastUsed.getTime() + 7 * 24 * 60 * 60 * 1000)
        : null,
    };
  }

  async function completeFreeGroupTransfer({ communityId, requestId, completedAt = now() } = {}) {
    const id = String(communityId || '').trim();
    const request = String(requestId || '').trim().toUpperCase();
    const currentTime = completedAt instanceof Date ? completedAt : new Date(completedAt);
    if (!id || !request || Number.isNaN(currentTime.getTime())) {
      throw new TypeError('Informe uma comunidade, solicitação e data válidas para concluir a transferência.');
    }
    const Model = await getSubscriptionModel();
    const updated = await Model.findOneAndUpdate({
      communityId: id,
      freeGroupTransferPendingRequestId: request,
    }, {
      $set: {
        lastFreeGroupTransferAt: currentTime,
        lastFreeGroupTransferRequestId: request,
      },
      $unset: {
        freeGroupTransferPendingRequestId: 1,
        freeGroupTransferReservedAt: 1,
      },
    }, { returnDocument: 'after' });
    if (updated) return { completed: true, subscription: updated, idempotent: false };

    const current = await findSubscription(id);
    if (current?.lastFreeGroupTransferRequestId === request) {
      return { completed: true, subscription: current, idempotent: true };
    }
    return { completed: false, reason: current ? 'RESERVATION_MISMATCH' : 'SUBSCRIPTION_NOT_FOUND' };
  }

  async function releaseFreeGroupTransferReservation({ communityId, requestId } = {}) {
    const id = String(communityId || '').trim();
    const request = String(requestId || '').trim().toUpperCase();
    if (!id || !request) throw new TypeError('Informe uma comunidade e solicitação válidas para liberar a reserva.');
    const Model = await getSubscriptionModel();
    const updated = await Model.findOneAndUpdate({
      communityId: id,
      freeGroupTransferPendingRequestId: request,
    }, {
      $unset: {
        freeGroupTransferPendingRequestId: 1,
        freeGroupTransferReservedAt: 1,
      },
    }, { returnDocument: 'after' });
    return { released: Boolean(updated), reason: updated ? null : 'RESERVATION_NOT_FOUND' };
  }

  async function stopCommunity(communityId) {
    const subscription = await findSubscription(communityId);
    if (!subscription) {
      return { stopped: false, reason: 'SUBSCRIPTION_NOT_FOUND' };
    }
    return {
      ...instanceManager.stop(subscription.instanceId),
      communityId: subscription.communityId,
    };
  }

  const instanceSynchronizer = createCommunityInstanceSynchronizer({
    getSubscriptionModel,
    resolveLean,
    isSubscriptionActive,
    instanceManager,
    now,
  });

  async function synchronizeActiveCommunities() {
    return instanceSynchronizer.synchronizeActiveCommunities();
  }

  async function processSubscriptionMaintenance(sock, currentTime = now(), hasPendingRenewal = null) {
    if (!sock || typeof sock.sendMessage !== 'function') {
      throw new TypeError('Informe uma conexão WhatsApp para enviar os avisos de assinatura.');
    }
    if (hasPendingRenewal !== null && typeof hasPendingRenewal !== 'function') {
      throw new TypeError('A verificação de renovação pendente precisa ser uma função.');
    }
    const Model = await getSubscriptionModel();
    const query = Model.find({ status: 'active' });
    const rows = await resolveLean(query);
    const subscriptions = Array.isArray(rows) ? rows : [];
    const remindersBefore = new Date(currentTime.getTime() + reminderWindowMs);
    const result = { checked: subscriptions.length, reminded: [], expired: [] };

    for (const subscription of subscriptions) {
      const expiresAt = new Date(subscription.expiresAt);
      if (Number.isNaN(expiresAt.getTime())) continue;

      if (expiresAt <= currentTime) {
        if (hasPendingRenewal && await hasPendingRenewal(subscription)) {
          continue;
        }
        const expired = await Model.findOneAndUpdate(
          {
            _id: subscription._id,
            status: 'active',
            expiresAt: { $lte: currentTime },
          },
          { $set: { status: 'expired' } },
          { returnDocument: 'after' },
        );
        if (!expired) continue;

        instanceManager.stop(subscription.instanceId);
        result.expired.push(subscription.communityId);
        if (subscription.ownerJid) {
          await sock.sendMessage(subscription.ownerJid, {
            text: [
              '⌛ *TICO VIP COMUNIDADE — ASSINATURA VENCIDA*',
              '',
              'A assinatura da sua comunidade venceu em *' +
                expiresAt.toLocaleDateString('pt-BR') + '*.',
              'A instância dedicada foi interrompida.',
              'Para reativar, envie *!renovar ' + subscription.communityId + '* ao Tico.',
            ].join('\n'),
          }).catch(() => {});
        }
        continue;
      }

      if (expiresAt > remindersBefore) continue;
      const reminder = await Model.findOneAndUpdate(
        {
          _id: subscription._id,
          status: 'active',
          expiresAt,
          reminderForExpiry: { $ne: expiresAt },
        },
        { $set: { reminderForExpiry: expiresAt } },
        { returnDocument: 'after' },
      );
      if (!reminder) continue;

      result.reminded.push(subscription.communityId);
      if (subscription.ownerJid) {
        await sock.sendMessage(subscription.ownerJid, {
          text: [
            '⏰ *TICO VIP COMUNIDADE — LEMBRETE DE RENOVAÇÃO*',
            '',
            'Sua assinatura vence em *' + expiresAt.toLocaleDateString('pt-BR') + '*.',
            'Para renovar, envie *!renovar ' + subscription.communityId + '* ao Tico. Você pode escolher mais meses no mesmo comando.',
          ].join('\n'),
        }).catch(() => {});
      }
    }

    return result;
  }

  function listInstances() {
    return instanceManager.list();
  }

  return {
    getCommunitySubscription,
    getActiveCommunitySubscriptionForGroup,
    listActiveCommunitySubscriptions,
    listCommunitySubscriptionsForOwner,
    listAllCommunitySubscriptions,
    activateCommunitySubscription,
    reserveFreeGroupTransfer,
    completeFreeGroupTransfer,
    releaseFreeGroupTransferReservation,
    provisionCommunity,
    stopCommunity,
    synchronizeActiveCommunities,
    processSubscriptionMaintenance,
    listInstances,
  };
}

const { connectSecondaryDatabase, closeSecondaryDatabase } = require('./conexao-secundaria');
const {
  startSecondaryInstance,
  stopSecondaryInstance,
  listSecondaryInstances,
} = require('./gerenciador-instancias');

const runtimePadrao = createTicoCommunityRuntime({
  databaseManager: { connect: connectSecondaryDatabase },
  instanceManager: {
    start: startSecondaryInstance,
    stop: stopSecondaryInstance,
    list: listSecondaryInstances,
  },
});

module.exports = {
  REMINDER_WINDOW_MS,
  addCalendarMonths,
  isSubscriptionActive,
  createTicoCommunityRuntime,
  getCommunitySubscription: (...args) => runtimePadrao.getCommunitySubscription(...args),
  getActiveCommunitySubscriptionForGroup: (...args) => runtimePadrao.getActiveCommunitySubscriptionForGroup(...args),
  listActiveCommunitySubscriptions: (...args) => runtimePadrao.listActiveCommunitySubscriptions(...args),
  listCommunitySubscriptionsForOwner: (...args) => runtimePadrao.listCommunitySubscriptionsForOwner(...args),
  listAllCommunitySubscriptions: (...args) => runtimePadrao.listAllCommunitySubscriptions(...args),
  activateCommunitySubscription: (...args) => runtimePadrao.activateCommunitySubscription(...args),
  reserveFreeGroupTransfer: (...args) => runtimePadrao.reserveFreeGroupTransfer(...args),
  completeFreeGroupTransfer: (...args) => runtimePadrao.completeFreeGroupTransfer(...args),
  releaseFreeGroupTransferReservation: (...args) => runtimePadrao.releaseFreeGroupTransferReservation(...args),
  provisionCommunity: (...args) => runtimePadrao.provisionCommunity(...args),
  stopCommunity: (...args) => runtimePadrao.stopCommunity(...args),
  synchronizeActiveCommunities: (...args) => runtimePadrao.synchronizeActiveCommunities(...args),
  processCommunitySubscriptionMaintenance: (...args) => runtimePadrao.processSubscriptionMaintenance(...args),
  listCommunityInstances: (...args) => runtimePadrao.listInstances(...args),
  closeSecondaryDatabase,
};
