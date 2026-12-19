'use strict';

const mongoose = require('mongoose');
const scheduledMessages = require('./mensagens-programadas');
const {
  normalizarInstanceId,
} = require('./mensagens-programadas-utils');
const {
  TICO_VIP_COMUNIDADE_LIFETIME_GRANTS,
  getLifetimeCommunityGrantForGroup,
  isLifetimeCommunityGrantOwner,
  createLifetimeCommunityGrantSubscription,
} = require('../../config/tico-vip-comunidade-vitalicio');

const secondaryManagers = new Map();
const lifetimeManagers = new Map();

function activeRole() {
  return String(process.env.TICO_INSTANCE_ROLE || 'primary').trim().toLowerCase();
}

function getDefaultManager(instanceId = process.env.TICO_INSTANCE_ID) {
  if (activeRole() !== 'secondary') {
    throw new Error('Assinaturas comunitárias pagas só estão disponíveis na instância dedicada.');
  }

  const normalized = normalizarInstanceId(instanceId);
  if (!normalized) throw new Error('A instância dedicada não possui um instanceId válido.');

  if (!secondaryManagers.has(normalized)) {
    secondaryManagers.set(normalized, scheduledMessages.createCommunityScheduledMessageManager({
      instanceId: normalized,
      databaseManager: {
        async connect() {
          if (mongoose.connection.readyState !== 1) {
            throw new Error('A conexão MongoDB da instância ainda não está pronta.');
          }
          return mongoose.connection;
        },
      },
    }));
  }
  return secondaryManagers.get(normalized);
}

function getLifetimeGrantManager(groupId) {
  if (activeRole() !== 'primary') return null;
  const grant = getLifetimeCommunityGrantForGroup(groupId);
  if (!grant) return null;

  if (!lifetimeManagers.has(grant.instanceId)) {
    lifetimeManagers.set(grant.instanceId, scheduledMessages.createCommunityScheduledMessageManager({
      instanceId: grant.instanceId,
      skipSubscriptionModel: true,
      lifetimeGroupIds: [grant.groupId],
      databaseManager: {
        async connect() {
          if (mongoose.connection.readyState !== 1) {
            throw new Error('A conexão MongoDB principal ainda não está pronta.');
          }
          return mongoose.connection;
        },
      },
      lifetimeGrantResolver: async (requestedGroupId, identity) => {
        const current = getLifetimeCommunityGrantForGroup(requestedGroupId);
        if (!current) return null;
        if (!isLifetimeCommunityGrantOwner(identity, current)) {
          return { ok: false, reason: 'NOT_OWNER' };
        }
        return createLifetimeCommunityGrantSubscription(current);
      },
    }));
  }
  return lifetimeManagers.get(grant.instanceId);
}

function managerFor(options = {}) {
  return getLifetimeGrantManager(options.groupId) || getDefaultManager();
}

function processDueLifetimeGrantMessages(sock, currentTime = new Date()) {
  if (activeRole() !== 'primary') {
    return Promise.resolve({ checked: 0, sent: 0, failed: 0, inactive: true });
  }
  const managers = TICO_VIP_COMUNIDADE_LIFETIME_GRANTS
    .map(grant => getLifetimeGrantManager(grant.groupId))
    .filter(Boolean);
  return Promise.all(managers.map(manager => manager.processDueMessages(sock, currentTime)));
}

module.exports = {
  ...scheduledMessages,
  getDefaultManager,
  getLifetimeGrantManager,
  processDueLifetimeGrantMessages,
  createSchedule: options => managerFor(options).createSchedule(options),
  listSchedules: options => managerFor(options).listSchedules(options),
  getSchedule: options => managerFor(options).getSchedule(options),
  editSchedule: options => managerFor(options).editSchedule(options),
  changeScheduleStatus: options => managerFor(options).changeScheduleStatus(options),
  processDueMessages: (...args) => getDefaultManager().processDueMessages(...args),
};
