'use strict';

const VIDEO_STICKER_MAX_SECONDS = 10;
const VIDEO_SOUND_15_MAX_SECONDS = 15;
const VIDEO_SOUND_LONG_MAX_SECONDS = 20;
const VIDEO_SOUND_EXPERIMENTAL_MAX_SECONDS = 25;
const VIDEO_INPUT_MAX_SECONDS = 35;
const VIDEO_STICKER_MAX_BYTES = 1_000_000;
const VIDEO_SPEED_TIER_START_SECONDS = 20;

/**
 * Mantém a animação dentro do tempo-alvo da figurinha.
 * Até 20s, usa a aceleração proporcional habitual. Acima disso,
 * usa 3x até 3 durações-alvo e 4x para durações maiores.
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
  VIDEO_SOUND_15_MAX_SECONDS,
  VIDEO_SOUND_LONG_MAX_SECONDS,
  VIDEO_SOUND_EXPERIMENTAL_MAX_SECONDS,
  VIDEO_INPUT_MAX_SECONDS,
  VIDEO_STICKER_MAX_BYTES,
  VIDEO_SPEED_TIER_START_SECONDS,
  getVideoPlaybackSpeed,
};
