'use strict';

async function shutdownManagedInstances({
  records,
  stop,
  list,
  dispose,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
  signal = 'SIGTERM',
  timeoutMs = 15_000,
} = {}) {
  const activeRecords = [...records].filter(record => record.desiredState === 'running');

  await Promise.all(activeRecords.map(record => new Promise(resolve => {
    const child = record.child;
    if (!child || child.exitCode !== null || child.signalCode !== null) {
      stop(record.instanceId, signal);
      resolve();
      return;
    }

    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeoutFn(timer);
      resolve();
    };
    const timer = setTimeoutFn(() => {
      if (record.child === child &&
          child.exitCode === null &&
          child.signalCode === null) {
        try { child.kill('SIGKILL'); } catch {}
      }
      finish();
    }, timeoutMs);
    timer?.unref?.();
    child.once('exit', finish);

    const result = stop(record.instanceId, signal);
    if (!result.stopped) finish();
  })));

  dispose();
  return list();
}

module.exports = { shutdownManagedInstances };
