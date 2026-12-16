'use strict';

const RATE_LIMIT_PATTERN = /HTTP Error 429|too many requests|this content isn't available, try again later/i;

function defaultSleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function priorityWeight(priority) {
  return priority === 'vip' || priority === 'high' || priority === 1 ? 1 : 0;
}

function createYoutubeRequestQueue({
  minIntervalMs = 8000,
  rateLimitCooldownMs = 60000,
  now = Date.now,
  sleep = defaultSleep,
  onWait = () => {},
} = {}) {
  let nextAllowedAt = 0;
  let processing = false;
  let sequence = 0;
  let consecutiveVip = 0;
  const maxVipBurst = 3;
  const pending = [];

  function takeNext() {
    pending.sort((a, b) => b.priority - a.priority || a.sequence - b.sequence);
    const vipIndex = pending.findIndex(item => item.priority === 1);
    const normalIndex = pending.findIndex(item => item.priority === 0);
    let job;

    // Three VIPs may pass queued Basic requests. After that, one Basic job
    // advances to prevent starvation. A running job is never interrupted.
    if (vipIndex !== -1 && normalIndex !== -1 && consecutiveVip >= maxVipBurst) {
      job = pending.splice(normalIndex, 1)[0];
      consecutiveVip = 0;
    } else if (vipIndex !== -1) {
      job = pending.splice(vipIndex, 1)[0];
      consecutiveVip += 1;
    } else {
      job = pending.shift();
      consecutiveVip = 0;
    }
    return job;
  }

  async function runNext() {
    if (processing || pending.length === 0) return;
    processing = true;

    try {
      // Wait before selecting a task. VIP jobs arriving during the cooldown
      // can still be prioritised because no Basic task has been dequeued yet.
      const waitMs = Math.max(0, nextAllowedAt - now());
      if (waitMs > 0) {
        onWait(waitMs);
        await sleep(waitMs);
      }

      const job = takeNext();
      let result;
      try {
        result = await job.task();
      } catch (error) {
        nextAllowedAt = Math.max(nextAllowedAt, now() + minIntervalMs);
        if (RATE_LIMIT_PATTERN.test(String(error?.message || ''))) {
          nextAllowedAt = Math.max(nextAllowedAt, now() + rateLimitCooldownMs);
        }
        job.reject(error);
        return;
      }

      nextAllowedAt = Math.max(nextAllowedAt, now() + minIntervalMs);
      if (!result?.ok && RATE_LIMIT_PATTERN.test(String(result?.stderr || ''))) {
        nextAllowedAt = Math.max(nextAllowedAt, now() + rateLimitCooldownMs);
      }
      job.resolve(result);
    } finally {
      processing = false;
      if (pending.length > 0) queueMicrotask(runNext);
    }
  }

  return function enqueue(task, options = {}) {
    if (typeof task !== 'function') {
      return Promise.reject(new TypeError('A tarefa do YouTube precisa ser uma função.'));
    }

    return new Promise((resolve, reject) => {
      pending.push({
        task,
        resolve,
        reject,
        priority: priorityWeight(options?.priority),
        sequence: sequence++,
      });
      void runNext();
    });
  };
}

module.exports = { createYoutubeRequestQueue };
