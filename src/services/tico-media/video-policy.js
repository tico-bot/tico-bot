'use strict';

const VIDEO_STICKER_MAX_SECONDS = 9;
const VIDEO_INPUT_MAX_SECONDS = 35;
const VIDEO_SPEED_TIER_START_SECONDS = 20;

/**
 * Mantém a animação dentro do tempo permitido pela figurinha.
 * Até 20s, usa a aceleração proporcional habitual. Acima disso,
 * usa 3x até 3 durações-alvo (27s) e 4x para durações maiores.
 * Com o limite de entrada de 35s, o resultado permanece em até 9s.
 *
 * @param {number} durationSeconds
 * @param {number} targetDurationSeconds
 * @returns {number}
 */
function getVideoPlaybackSpeed(durationSeconds, targetDurationSeconds = VIDEO_STICKER_MAX_SECONDS) {
  const duration = Number(durationSeconds);
  const target = Number(targetDurationSeconds);

  if (!Number.isFinite(duration) || duration <= 0 ||
      !Number.isFinite(target) || target <= 0 ||
      duration <= target) {
    return 1;
  }

  if (duration <= VIDEO_SPEED_TIER_START_SECONDS) {
    return duration / target;
  }

  if (duration <= target * 3) {
    return 3;
  }

  return 4;
}

module.exports = {
  VIDEO_STICKER_MAX_SECONDS,
  VIDEO_INPUT_MAX_SECONDS,
  VIDEO_SPEED_TIER_START_SECONDS,
  getVideoPlaybackSpeed,
};
