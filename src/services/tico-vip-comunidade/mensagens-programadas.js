'use strict';

const crypto = require('node:crypto');
const { TZ, agoraLocal } = require('../../utils/config/tempo');
const { normalizarJidUsuario } = require('../../utils/identity/jid');
const { enviarMensagemTico } = require('../../services/tico-messages');
const {
  normalizarInstanceId,
  normalizarGroupId,
  normalizarHora,
  normalizarMensagem,
  normalizarDias,
  criarOccurrenceKey,
  isDue,
  resolveLean,
} = require('./mensagens-programadas-utils');
const {
  aliasesValidos,
  pertenceAoResponsavel,
  assinaturaAtiva,
  normalizarNumeroDedicado,
} = require('./gestao-identidade');
const {
  createTicoCommunitySubscriptionModel,
} = require('../../models/billing/TicoCommunitySubscription');
const {
  createTicoCommunityScheduledMessageModel,
} = require('../../models/billing/TicoCommunityScheduledMessage');

const MAX_MESSAGE_LENGTH = 1000;
const MAX_ACTIVE_SCHEDULES_PER_GROUP = 10;
const SCHEDULE_INTERVAL_MS = 15 * 1000;

function createCommunityScheduledMessageManager({
  databaseManager,
  instanceId,
  subscriptionModelFactory = createTicoCommunitySubscriptionModel,
  scheduledModelFactory = createTicoCommunityScheduledMessageModel,
  skipSubscriptionModel = false,
  lifetimeGrantResolver = null,
  lifetimeGroupIds = [],
  now = () => new Date(),
  localTime = agoraLocal,
  timeZone = TZ,
  maxSchedulesPerGroup = MAX_ACTIVE_SCHEDULES_PER_GROUP,
} = {}) {
  const normalizedInstanceId = normalizarInstanceId(instanceId);
  if (!normalizedInstanceId) {
    throw new TypeError('Mensagens programadas exigem um instanceId válido.');
  }
  if (!databaseManager || typeof databaseManager.connect !== 'function') {
    throw new TypeError('Informe a conexão do banco secundário da instância.');
  }

  const maxActiveSlots = Math.max(1, Math.min(
    MAX_ACTIVE_SCHEDULES_PER_GROUP,
    Math.trunc(Number(maxSchedulesPerGroup)) || MAX_ACTIVE_SCHEDULES_PER_GROUP,
  ));
  let modelsPromise = null;

  async function getModels() {
    if (!modelsPromise) {
      modelsPromise = Promise.resolve()
        .then(() => databaseManager.connect())
        .then(connection => ({
          Subscription: skipSubscriptionModel ? null : subscriptionModelFactory(connection),
          ScheduledMessage: scheduledModelFactory(connection, normalizedInstanceId),
        }))
        .catch(error => {
          modelsPromise = null;
          throw error;
        });
    }
    return modelsPromise;
  }

  async function findAuthorizedSubscription(groupId, identity) {
    const normalizedGroupId = normalizarGroupId(groupId);
    if (!normalizedGroupId) return { ok: false, reason: 'INVALID_GROUP' };

    const aliases = aliasesValidos(identity);
    if (!aliases.length) return { ok: false, reason: 'IDENTITY_REQUIRED' };

    if (typeof lifetimeGrantResolver === 'function') {
      const grant = await lifetimeGrantResolver(normalizedGroupId, identity);
      if (!grant) return { ok: false, reason: 'GROUP_NOT_LINKED' };
      if (grant.ok === false) return grant;
      return { ok: true, subscription: grant, groupId: normalizedGroupId };
    }

    const { Subscription } = await getModels();
    const subscription = await resolveLean(Subscription.findOne({
      instanceId: normalizedInstanceId,
    }));
    if (!subscription) return { ok: false, reason: 'INSTANCE_NOT_FOUND' };
    if (!pertenceAoResponsavel(subscription, aliases)) {
      return { ok: false, reason: 'NOT_OWNER' };
    }
    if (!assinaturaAtiva(subscription, now())) {
      return { ok: false, reason: 'SUBSCRIPTION_INACTIVE' };
    }
    if (!normalizarNumeroDedicado(subscription.dedicatedNumber)) {
      return { ok: false, reason: 'DEDICATED_NUMBER_REQUIRED' };
    }
    if (!(subscription.groups || []).some(group => normalizarGroupId(group.groupId) === normalizedGroupId)) {
      return { ok: false, reason: 'GROUP_NOT_LINKED' };
    }
    return { ok: true, subscription, groupId: normalizedGroupId };
  }

  async function createSchedule({
    groupId,
    identity,
    createdBy,
    time,
    weekdays = [],
    message,
  } = {}) {
    const authorized = await findAuthorizedSubscription(groupId, identity);
    if (!authorized.ok) return authorized;

    const normalizedTime = normalizarHora(time);
    const normalizedDays = normalizarDias(weekdays);
    const normalizedMessage = normalizarMensagem(message, MAX_MESSAGE_LENGTH);
    const creator = normalizarJidUsuario(createdBy);
    if (!normalizedTime || !normalizedDays || !normalizedMessage || !creator) {
      return { ok: false, reason: 'INVALID_SCHEDULE_DATA' };
    }

    const { ScheduledMessage } = await getModels();
    for (let activeSlot = 1; activeSlot <= maxActiveSlots; activeSlot += 1) {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const scheduleId = 'MSG-' + crypto.randomBytes(4).toString('hex').toUpperCase();
        try {
          const schedule = await ScheduledMessage.create({
            instanceId: normalizedInstanceId,
            scheduleId,
            groupId: authorized.groupId,
            message: normalizedMessage,
            time: normalizedTime,
            weekdays: normalizedDays,
            timeZone,
            activeSlot,
            status: 'active',
            createdBy: creator,
          });
          return { ok: true, schedule };
        } catch (error) {
          if (error?.code !== 11000) throw error;
          if (attempt === 2) break;
        }
      }
    }
    return { ok: false, reason: 'SCHEDULE_LIMIT_REACHED' };
  }

  async function listSchedules({ groupId, identity } = {}) {
    const authorized = await findAuthorizedSubscription(groupId, identity);
    if (!authorized.ok) return authorized;

    const { ScheduledMessage } = await getModels();
    const schedules = await resolveLean(ScheduledMessage.find({
      instanceId: normalizedInstanceId,
      groupId: authorized.groupId,
      status: { $ne: 'cancelled' },
    }).sort({ createdAt: -1 }));
    return { ok: true, schedules: Array.isArray(schedules) ? schedules : [] };
  }

  async function getSchedule({ groupId, identity, scheduleId } = {}) {
    const authorized = await findAuthorizedSubscription(groupId, identity);
    if (!authorized.ok) return authorized;

    const id = String(scheduleId || '').trim().toUpperCase();
    if (!/^MSG-[A-F0-9]{8}$/.test(id)) return { ok: false, reason: 'INVALID_SCHEDULE_ID' };

    const { ScheduledMessage } = await getModels();
    const schedule = await resolveLean(ScheduledMessage.findOne({
      instanceId: normalizedInstanceId,
      groupId: authorized.groupId,
      scheduleId: id,
      status: { $ne: 'cancelled' },
    }));
    return schedule
      ? { ok: true, schedule }
      : { ok: false, reason: 'SCHEDULE_NOT_FOUND' };
  }

  async function editSchedule({
    groupId,
    identity,
    scheduleId,
    time,
    weekdays = [],
    message,
  } = {}) {
    const current = await getSchedule({ groupId, identity, scheduleId });
    if (!current.ok) return current;

    const normalizedTime = normalizarHora(time);
    const normalizedDays = normalizarDias(weekdays);
    const normalizedMessage = normalizarMensagem(message, MAX_MESSAGE_LENGTH);
    if (!normalizedTime || !normalizedDays || !normalizedMessage) {
      return { ok: false, reason: 'INVALID_SCHEDULE_DATA' };
    }

    const { ScheduledMessage } = await getModels();
    const schedule = await ScheduledMessage.findOneAndUpdate(
      {
        _id: current.schedule._id,
        instanceId: normalizedInstanceId,
        groupId: normalizarGroupId(groupId),
        status: { $in: ['active', 'paused'] },
      },
      {
        $set: {
          time: normalizedTime,
          weekdays: normalizedDays,
          message: normalizedMessage,
          timeZone,
          lastError: null,
        },
      },
      { returnDocument: 'after', runValidators: true },
    );
    return schedule
      ? { ok: true, schedule }
      : { ok: false, reason: 'SCHEDULE_NOT_FOUND' };
  }

  async function changeScheduleStatus({ groupId, identity, scheduleId, action } = {}) {
    const current = await getSchedule({ groupId, identity, scheduleId });
    if (!current.ok) return current;

    const transitions = {
      pause: { from: 'active', to: 'paused' },
      resume: { from: 'paused', to: 'active' },
      cancel: { from: ['active', 'paused'], to: 'cancelled' },
    };
    const transition = transitions[action];
    if (!transition) return { ok: false, reason: 'INVALID_ACTION' };

    const { ScheduledMessage } = await getModels();
    const from = Array.isArray(transition.from) ? transition.from : [transition.from];
    if (!from.includes(current.schedule.status)) {
      return { ok: false, reason: 'INVALID_STATUS_TRANSITION' };
    }
    const filter = {
      _id: current.schedule._id,
      instanceId: normalizedInstanceId,
      groupId: normalizarGroupId(groupId),
      status: { $in: from },
    };

    if (action === 'resume') {
      for (let activeSlot = 1; activeSlot <= maxActiveSlots; activeSlot += 1) {
        try {
          const resumed = await ScheduledMessage.findOneAndUpdate(
            { ...filter, $or: [{ activeSlot: { $exists: false } }, { activeSlot: null }] },
            { $set: { status: 'active', activeSlot } },
            { returnDocument: 'after', runValidators: true },
          );
          if (resumed) return { ok: true, schedule: resumed };
        } catch (error) {
          if (error?.code !== 11000) throw error;
        }
      }
      return { ok: false, reason: 'SCHEDULE_LIMIT_REACHED' };
    }

    const update = { $set: { status: transition.to } };
    if (action === 'cancel') update.$set.cancelledAt = now();
    if (action === 'pause' || action === 'cancel') update.$unset = { activeSlot: 1 };

    const schedule = await ScheduledMessage.findOneAndUpdate(
      filter,
      update,
      { returnDocument: 'after', runValidators: true },
    );
    return schedule
      ? { ok: true, schedule }
      : { ok: false, reason: 'INVALID_STATUS_TRANSITION' };
  }

  async function processDueMessages(sock, currentTime = now()) {
    if (!sock || typeof sock.sendMessage !== 'function') {
      throw new TypeError('Informe o socket WhatsApp da instância.');
    }

    const { Subscription, ScheduledMessage } = await getModels();
    let groupIds = [];
    if (typeof lifetimeGrantResolver === 'function') {
      groupIds = [...new Set(lifetimeGroupIds.map(normalizarGroupId).filter(Boolean))];
    } else {
      const subscription = await resolveLean(Subscription.findOne({
        instanceId: normalizedInstanceId,
      }));
      if (!assinaturaAtiva(subscription, currentTime) ||
          !normalizarNumeroDedicado(subscription?.dedicatedNumber)) {
        return { checked: 0, sent: 0, failed: 0, inactive: true };
      }
      groupIds = [...new Set((subscription.groups || [])
        .map(group => normalizarGroupId(group.groupId))
        .filter(Boolean))];
    }
    if (!groupIds.length) return { checked: 0, sent: 0, failed: 0, inactive: false };

    const schedules = await resolveLean(ScheduledMessage.find({
      instanceId: normalizedInstanceId,
      groupId: { $in: groupIds },
      status: 'active',
    }));
    const rows = Array.isArray(schedules) ? schedules : [];
    const local = localTime(currentTime);
    const result = { checked: rows.length, sent: 0, failed: 0, inactive: false };

    for (const schedule of rows) {
      if (!isDue(schedule, local)) continue;
      const occurrenceKey = criarOccurrenceKey(local, schedule.time);
      const claimed = await ScheduledMessage.findOneAndUpdate(
        {
          _id: schedule._id,
          instanceId: normalizedInstanceId,
          groupId: schedule.groupId,
          status: 'active',
          time: schedule.time,
          message: schedule.message,
          updatedAt: schedule.updatedAt,
          lastOccurrenceKey: { $ne: occurrenceKey },
        },
        {
          $set: {
            lastOccurrenceKey: occurrenceKey,
            lastAttemptAt: currentTime,
            lastError: null,
          },
        },
        { returnDocument: 'after' },
      );
      if (!claimed) continue;

      try {
        await enviarMensagemTico(sock, schedule.groupId, { text: schedule.message });
        await ScheduledMessage.updateOne(
          { _id: schedule._id, instanceId: normalizedInstanceId, lastOccurrenceKey: occurrenceKey },
          { $set: { lastSentAt: currentTime, lastError: null } },
        );
        result.sent += 1;
      } catch (error) {
        await ScheduledMessage.updateOne(
          { _id: schedule._id, instanceId: normalizedInstanceId, lastOccurrenceKey: occurrenceKey },
          { $set: { lastError: String(error?.message || error).slice(0, 300) } },
        ).catch(() => {});
        result.failed += 1;
      }
    }

    return result;
  }

  return {
    instanceId: normalizedInstanceId,
    lifetimeGrantMode: typeof lifetimeGrantResolver === 'function',
    findAuthorizedSubscription,
    createSchedule,
    listSchedules,
    getSchedule,
    editSchedule,
    changeScheduleStatus,
    processDueMessages,
  };
}

module.exports = {
  MAX_MESSAGE_LENGTH,
  MAX_ACTIVE_SCHEDULES_PER_GROUP,
  SCHEDULE_INTERVAL_MS,
  normalizarInstanceId,
  normalizarGroupId,
  normalizarHora,
  normalizarMensagem,
  normalizarDias,
  criarOccurrenceKey,
  isDue,
  createCommunityScheduledMessageManager,
};
