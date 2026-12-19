'use strict';

const path = require('node:path');
const {
  getSecondaryInstanceId,
  resolveTicoInstanceConfig,
} = require('../../config/tico-runtime-instance');

const HEALTH_MESSAGE = 'tico:health';
const DEFAULT_HEARTBEAT_TIMEOUT_MS = 45_000;
const DEFAULT_STARTUP_GRACE_MS = 60_000;
const DEFAULT_RESTART_BASE_DELAY_MS = 2_000;
const DEFAULT_RESTART_MAX_DELAY_MS = 60_000;
const DEFAULT_MAX_RESTARTS = 5;
const DEFAULT_WATCHDOG_INTERVAL_MS = 15_000;

function buildSecondaryInstanceOptions({
  instanceId,
  env = process.env,
  entryPoint = path.resolve(__dirname, '..', '..', 'bot.js'),
  workingDirectory = path.resolve(__dirname, '..', '..', '..'),
  nodeExecutable = process.execPath,
} = {}) {
  const normalizedInstanceId = getSecondaryInstanceId({ TICO_INSTANCE_ID: instanceId });
  const instanceConfig = resolveTicoInstanceConfig({
    ...env,
    TICO_INSTANCE_ROLE: 'secondary',
    TICO_INSTANCE_ID: normalizedInstanceId,
  });

  return {
    modulePath: entryPoint,
    args: [],
    options: {
      cwd: workingDirectory,
      env: {
        ...env,
        TICO_INSTANCE_ROLE: 'secondary',
        TICO_INSTANCE_ID: normalizedInstanceId,
        TICO_SECONDARY_MONGO_URI: instanceConfig.mongoUri,
      },
      execPath: nodeExecutable,
      stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
      windowsHide: true,
    },
  };
}

module.exports = {
  HEALTH_MESSAGE,
  DEFAULT_HEARTBEAT_TIMEOUT_MS,
  DEFAULT_STARTUP_GRACE_MS,
  DEFAULT_RESTART_BASE_DELAY_MS,
  DEFAULT_RESTART_MAX_DELAY_MS,
  DEFAULT_MAX_RESTARTS,
  DEFAULT_WATCHDOG_INTERVAL_MS,
  buildSecondaryInstanceOptions,
};
