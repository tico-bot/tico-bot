'use strict';

const {
  createTicoCommunitySubscriptionModel,
} = require('../../models/billing/TicoCommunitySubscription');

const MAX_PROFILE_IMAGE_BYTES = 1024 * 1024;

function normalizarNumeroDedicado(value) {
  const raw = String(value || '').trim().replace(/[\s().-]/g, '');
  if (!/^\+?\d{8,15}$/.test(raw)) return null;
  return '+' + raw.replace(/^\+/, '');
}

function numeroDoJid(value) {
  const jid = String(value || '').trim();
  if (!jid.endsWith('@s.whatsapp.net')) return null;
  const number = jid.split('@')[0].split(':')[0].replace(/\D/g, '');
  return /^\d{8,15}$/.test(number) ? number : null;
}

function aliasesValidos(identity = {}) {
  return [...new Set([
    ...(Array.isArray(identity.aliases) ? identity.aliases : []),
    identity.ownerJid,
  ].filter(value => typeof value === 'string' && value.includes('@')))];
}

function pertenceAoResponsavel(subscription, aliases) {
  if (!subscription || !aliases.length) return false;
  const allowed = new Set(aliases);
  return Boolean(
    (subscription.ownerJid && allowed.has(subscription.ownerJid)) ||
    (subscription.ownerAliases || []).some(alias => allowed.has(alias))
  );
}

function assinaturaAtiva(subscription, now = new Date()) {
  const expiresAt = new Date(subscription?.expiresAt);
  const currentTime = now instanceof Date ? now.getTime() : new Date(now).getTime();
  return subscription?.status === 'active' &&
    Number.isFinite(expiresAt.getTime()) &&
    Number.isFinite(currentTime) &&
    expiresAt.getTime() > currentTime;
}

async function resolveLean(query) {
  return query && typeof query.lean === 'function' ? query.lean() : query;
}

function createCommunityIdentityManager({
  databaseManager,
  modelFactory = createTicoCommunitySubscriptionModel,
  now = () => new Date(),
} = {}) {
  if (!databaseManager || typeof databaseManager.connect !== 'function') {
    throw new TypeError('Informe o gerenciador da conexão MongoDB secundária.');
  }

  let modelPromise = null;
  async function getModel() {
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

  async function findOwnedActiveSubscriptionByInstance(instanceId, identity, { requireNumber = true } = {}) {
    const normalizedInstanceId = String(instanceId || '').trim();
    if (!normalizedInstanceId) return { ok: false, reason: 'INSTANCE_REQUIRED' };

    const aliases = aliasesValidos(identity);
    if (!aliases.length) return { ok: false, reason: 'IDENTITY_REQUIRED' };

    const Model = await getModel();
    const subscription = await resolveLean(Model.findOne({ instanceId: normalizedInstanceId }));
    if (!subscription) return { ok: false, reason: 'INSTANCE_NOT_FOUND' };
    if (!pertenceAoResponsavel(subscription, aliases)) {
      return { ok: false, reason: 'NOT_OWNER' };
    }
    if (!assinaturaAtiva(subscription, now())) {
      return { ok: false, reason: 'SUBSCRIPTION_INACTIVE' };
    }
    if (requireNumber && !normalizarNumeroDedicado(subscription.dedicatedNumber)) {
      return { ok: false, reason: 'DEDICATED_NUMBER_REQUIRED' };
    }
    return { ok: true, subscription, aliases };
  }

  async function registerDedicatedNumber({ communityId, phoneNumber } = {}) {
    const normalizedNumber = normalizarNumeroDedicado(phoneNumber);
    if (!normalizedNumber) return { ok: false, reason: 'INVALID_NUMBER' };

    const Model = await getModel();
    const subscription = await resolveLean(Model.findOne({
      communityId: String(communityId || '').trim().toUpperCase(),
    }));
    if (!subscription) return { ok: false, reason: 'SUBSCRIPTION_NOT_FOUND' };
    if (!assinaturaAtiva(subscription, now())) {
      return { ok: false, reason: 'SUBSCRIPTION_INACTIVE' };
    }

    const existing = normalizarNumeroDedicado(subscription.dedicatedNumber);
    if (existing) {
      return existing === normalizedNumber
        ? { ok: true, alreadyConfigured: true, subscription }
        : { ok: false, reason: 'NUMBER_ALREADY_REGISTERED' };
    }

    const duplicate = await resolveLean(Model.findOne({
      dedicatedNumber: normalizedNumber,
      communityId: { $ne: subscription.communityId },
    }));
    if (duplicate) return { ok: false, reason: 'NUMBER_ALREADY_IN_USE' };

    const version = Number.isInteger(subscription.__v) ? subscription.__v : 0;
    let updated;
    try {
      updated = await Model.findOneAndUpdate(
        {
          communityId: subscription.communityId,
          __v: version,
          status: 'active',
          expiresAt: { $gt: now() },
          $or: [{ dedicatedNumber: null }, { dedicatedNumber: { $exists: false } }, { dedicatedNumber: '' }],
        },
        {
          $set: { dedicatedNumber: normalizedNumber, dedicatedJid: null },
          $inc: { __v: 1 },
        },
        { returnDocument: 'after', runValidators: true },
      );
    } catch (error) {
      if (error?.code === 11000) return { ok: false, reason: 'NUMBER_ALREADY_IN_USE' };
      throw error;
    }
    if (!updated) return { ok: false, reason: 'CONCURRENT_UPDATE' };
    return { ok: true, alreadyConfigured: false, subscription: updated };
  }

  async function updateBotNameForInstance({ instanceId, identity, displayName } = {}) {
    const name = String(displayName || '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
    if (!name || name.length > 25) return { ok: false, reason: 'INVALID_NAME' };

    const owned = await findOwnedActiveSubscriptionByInstance(instanceId, identity);
    if (!owned.ok) return owned;
    const Model = await getModel();
    const version = Number.isInteger(owned.subscription.__v) ? owned.subscription.__v : 0;
    const updated = await Model.findOneAndUpdate(
      {
        instanceId: owned.subscription.instanceId,
        communityId: owned.subscription.communityId,
        __v: version,
        status: 'active',
        expiresAt: { $gt: now() },
        dedicatedNumber: owned.subscription.dedicatedNumber,
      },
      { $set: { 'botIdentity.displayName': name }, $inc: { __v: 1 } },
      { returnDocument: 'after', runValidators: true },
    );
    if (!updated) return { ok: false, reason: 'CONCURRENT_UPDATE' };
    return { ok: true, subscription: updated };
  }

  async function updateBotPhotoForInstance({ instanceId, identity, imageBuffer } = {}) {
    if (!Buffer.isBuffer(imageBuffer) || imageBuffer.length === 0 ||
        imageBuffer.length > MAX_PROFILE_IMAGE_BYTES) {
      return { ok: false, reason: 'INVALID_IMAGE' };
    }

    const owned = await findOwnedActiveSubscriptionByInstance(instanceId, identity);
    if (!owned.ok) return owned;
    const Model = await getModel();
    const version = Number.isInteger(owned.subscription.__v) ? owned.subscription.__v : 0;
    const updated = await Model.findOneAndUpdate(
      {
        instanceId: owned.subscription.instanceId,
        communityId: owned.subscription.communityId,
        __v: version,
        status: 'active',
        expiresAt: { $gt: now() },
        dedicatedNumber: owned.subscription.dedicatedNumber,
      },
      {
        $set: {
          'botIdentity.profileImageData': imageBuffer,
          'botIdentity.profileImageConfigured': true,
        },
        $inc: { __v: 1 },
      },
      { returnDocument: 'after', runValidators: true },
    );
    if (!updated) return { ok: false, reason: 'CONCURRENT_UPDATE' };
    return { ok: true, subscription: updated };
  }

  async function getBotIdentityForInstance({ instanceId, identity } = {}) {
    const owned = await findOwnedActiveSubscriptionByInstance(instanceId, identity);
    if (!owned.ok) return owned;
    return {
      ok: true,
      subscription: {
        communityId: owned.subscription.communityId,
        instanceId: owned.subscription.instanceId,
        whatsappCommunityName: owned.subscription.whatsappCommunityName || null,
        dedicatedNumber: owned.subscription.dedicatedNumber || null,
        dedicatedJid: owned.subscription.dedicatedJid || null,
        botIdentity: {
          displayName: owned.subscription.botIdentity?.displayName || null,
          hasProfileImage: owned.subscription.botIdentity?.profileImageConfigured === true,
        },
      },
    };
  }

  async function applyIdentityToSocket(sock, { instanceId } = {}) {
    if (String(process.env.TICO_INSTANCE_ROLE || 'primary').trim().toLowerCase() !== 'secondary') {
      return { ok: false, reason: 'NOT_SECONDARY_INSTANCE' };
    }
    if (!sock?.user || typeof sock.updateProfileName !== 'function' ||
        typeof sock.updateProfilePicture !== 'function') {
      return { ok: false, reason: 'SOCKET_NOT_READY' };
    }

    const Model = await getModel();
    const query = Model.findOne({
      instanceId: String(instanceId || '').trim(),
      status: 'active',
      expiresAt: { $gt: now() },
    });
    if (query && typeof query.select === 'function') {
      query.select('+botIdentity.profileImageData');
    }
    const subscription = await resolveLean(query);
    if (!subscription) return { ok: false, reason: 'SUBSCRIPTION_NOT_ACTIVE' };

    const expectedNumber = normalizarNumeroDedicado(subscription.dedicatedNumber);
    const participantJids = require('../../utils/identity').getParticipantJids(sock.user);
    const phoneJid = participantJids.find(jid => jid.endsWith('@s.whatsapp.net')) ||
      [sock.user.id, sock.user.jid, sock.user.pn, sock.user.phoneNumber]
        .find(jid => typeof jid === 'string' && jid.endsWith('@s.whatsapp.net'));
    const actualNumber = numeroDoJid(phoneJid);
    if (!expectedNumber || !actualNumber ||
        expectedNumber.replace(/\D/g, '') !== actualNumber) {
      return { ok: false, reason: 'NUMBER_MISMATCH' };
    }

    const authenticatedJid = actualNumber + '@s.whatsapp.net';
    const version = Number.isInteger(subscription.__v) ? subscription.__v : 0;
    const verified = await Model.findOneAndUpdate(
      {
        instanceId: subscription.instanceId,
        __v: version,
        dedicatedNumber: subscription.dedicatedNumber,
        status: 'active',
        expiresAt: { $gt: now() },
        $or: [{ dedicatedJid: null }, { dedicatedJid: authenticatedJid }],
      },
      { $set: { dedicatedJid: authenticatedJid }, $inc: { __v: 1 } },
      { returnDocument: 'after', runValidators: true },
    );
    if (!verified) return { ok: false, reason: 'IDENTITY_BINDING_CONFLICT' };

    const applied = { name: false, photo: false };
    const warnings = [];
    const displayName = String(subscription.botIdentity?.displayName || '').trim();
    if (displayName) {
      try {
        await sock.updateProfileName(displayName);
        applied.name = true;
      } catch (error) {
        warnings.push({ feature: 'name', message: error?.message || String(error) });
      }
    }

    const photo = subscription.botIdentity?.profileImageData;
    const photoBuffer = Buffer.isBuffer(photo)
      ? photo
      : photo?.buffer ? Buffer.from(photo.buffer) : null;
    if (photoBuffer?.length) {
      try {
        await sock.updateProfilePicture(authenticatedJid, photoBuffer);
        applied.photo = true;
      } catch (error) {
        warnings.push({ feature: 'photo', message: error?.message || String(error) });
      }
    }

    return { ok: true, instanceId: subscription.instanceId, authenticatedJid, applied, warnings };
  }

  return {
    registerDedicatedNumber,
    updateBotNameForInstance,
    updateBotPhotoForInstance,
    getBotIdentityForInstance,
    applyIdentityToSocket,
  };
}

const mongoose = require('mongoose');
const isSecondaryProcess = String(process.env.TICO_INSTANCE_ROLE || 'primary').trim().toLowerCase() === 'secondary';
const { connectSecondaryDatabase } = require('./conexao-secundaria');
const defaultManager = createCommunityIdentityManager({
  databaseManager: isSecondaryProcess
    ? { connect: async () => {
      if (mongoose.connection.readyState !== 1) {
        throw new Error('A conexão MongoDB da instância secundária ainda não está pronta.');
      }
      return mongoose.connection;
    } }
    : { connect: connectSecondaryDatabase },
});

module.exports = {
  MAX_PROFILE_IMAGE_BYTES,
  normalizarNumeroDedicado,
  numeroDoJid,
  aliasesValidos,
  pertenceAoResponsavel,
  assinaturaAtiva,
  createCommunityIdentityManager,
  registerCommunityDedicatedNumber: (...args) => defaultManager.registerDedicatedNumber(...args),
  updateCommunityBotNameForInstance: (...args) => defaultManager.updateBotNameForInstance(...args),
  updateCommunityBotPhotoForInstance: (...args) => defaultManager.updateBotPhotoForInstance(...args),
  getCommunityBotIdentityForInstance: (...args) => defaultManager.getBotIdentityForInstance(...args),
  applyCommunityBotIdentity: (...args) => defaultManager.applyIdentityToSocket(...args),
};
