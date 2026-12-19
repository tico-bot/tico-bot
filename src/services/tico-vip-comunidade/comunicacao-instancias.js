'use strict';

const { getSecondaryInstanceId } = require('../../config/tico-runtime-instance');

const IDENTITY_REFRESH_MESSAGE = 'tico:community-identity-refresh';

function attachChildHealthListener(child, record, {
  healthMessage,
  now,
  clearRestartTimer,
  isRunning,
} = {}) {
  child.on('message', message => {
    if (record.child !== child || !message || message.type !== healthMessage) return;
    if (message.instanceId !== record.instanceId) return;
    record.lastHeartbeatAt = now();

    if (message.connectionStatus === 'number_mismatch') {
      record.desiredState = 'stopped';
      record.state = 'failed';
      record.healthStatus = 'number_mismatch';
      record.lastError = 'O número autenticado não corresponde ao número dedicado cadastrado.';
      clearRestartTimer(record);
      try { if (isRunning(child)) child.kill('SIGTERM'); } catch {}
      return;
    }

    record.healthStatus = ['connected', 'connecting', 'starting', 'stopping']
      .includes(message.connectionStatus)
      ? message.connectionStatus
      : 'running';
    if (record.state !== 'stopping') record.state = 'running';
  });
}

function refreshSecondaryIdentity(instances, instanceId, isRunning) {
  const normalizedInstanceId = getSecondaryInstanceId({ TICO_INSTANCE_ID: instanceId });
  const record = instances.get(normalizedInstanceId);
  if (!record || !isRunning(record.child) || typeof record.child.send !== 'function') {
    return { sent: false, reason: 'INSTANCE_NOT_RUNNING', instanceId: normalizedInstanceId };
  }

  try {
    record.child.send({
      type: IDENTITY_REFRESH_MESSAGE,
      instanceId: normalizedInstanceId,
    });
    return { sent: true, instanceId: normalizedInstanceId };
  } catch (error) {
    return {
      sent: false,
      reason: 'IPC_SEND_FAILED',
      instanceId: normalizedInstanceId,
      error: error?.message,
    };
  }
}

module.exports = {
  IDENTITY_REFRESH_MESSAGE,
  attachChildHealthListener,
  refreshSecondaryIdentity,
};
