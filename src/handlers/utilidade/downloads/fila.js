'use strict';

const { createYoutubeRequestQueue } = require('../../../services/tico-queue');

const { log } = require('./log');

// O YouTube limita extrações em sequência. Serializa chamadas e aplica cooldown após HTTP 429.
const enqueueYoutubeRequest = createYoutubeRequestQueue({
  minIntervalMs: 8000,
  rateLimitCooldownMs: 60000,
  onWait: (ms) => log.info('[yt-dlp] Aguardando intervalo do YouTube:', Math.ceil(ms / 1000) + 's'),
});

module.exports = { enqueueYoutubeRequest };
