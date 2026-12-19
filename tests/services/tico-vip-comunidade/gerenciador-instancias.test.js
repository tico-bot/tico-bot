'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { EventEmitter } = require('node:events');

const {
  HEALTH_MESSAGE,
  buildSecondaryInstanceOptions,
  createTicoInstanceManager,
} = require('../../../src/services/tico-vip-comunidade/gerenciador-instancias');

function fakeChild(pid) {
  const child = new EventEmitter();
  child.pid = pid;
  child.exitCode = null;
  child.signalCode = null;
  child.killed = false;
  child.sent = [];
  child.send = message => { child.sent.push(message); return true; };
  child.kill = signal => {
    child.killed = true;
    child.lastSignal = signal;
    return true;
  };
  return child;
}

function fakeTimers() {
  const timeouts = [];
  const intervals = [];
  return {
    timeouts,
    intervals,
    setTimeoutFn(fn, delay) {
      const timer = { fn, delay, cleared: false, unref() {} };
      timeouts.push(timer);
      return timer;
    },
    clearTimeoutFn(timer) {
      if (timer) timer.cleared = true;
    },
    setIntervalFn(fn, delay) {
      const timer = { fn, delay, unref() {} };
      intervals.push(timer);
      return timer;
    },
    clearIntervalFn(timer) {
      if (timer) timer.cleared = true;
    },
  };
}

const env = {
  MONGO_URI: 'mongodb://localhost:27017/tico_principal',
  TICO_SECONDARY_MONGO_URI: 'mongodb://localhost:27017/tico_secundario',
};

test('monta processo secundário com IPC e o mesmo banco para IDs diferentes', () => {
  const first = buildSecondaryInstanceOptions({ instanceId: 'community-001', env });
  const second = buildSecondaryInstanceOptions({ instanceId: 'community-002', env });

  assert.equal(first.options.env.TICO_INSTANCE_ROLE, 'secondary');
  assert.equal(first.options.env.TICO_INSTANCE_ID, 'community-001');
  assert.equal(second.options.env.TICO_INSTANCE_ID, 'community-002');
  assert.equal(first.options.env.TICO_SECONDARY_MONGO_URI, env.TICO_SECONDARY_MONGO_URI);
  assert.equal(second.options.env.TICO_SECONDARY_MONGO_URI, env.TICO_SECONDARY_MONGO_URI);
  assert.equal(first.options.cwd, second.options.cwd);
  assert.deepEqual(first.options.stdio, ['inherit', 'inherit', 'inherit', 'ipc']);
  assert.equal(first.modulePath, second.modulePath);
});

test('inicia processos independentes, recebe heartbeat e impede duplicação', () => {
  const spawned = [];
  const timers = fakeTimers();
  const manager = createTicoInstanceManager({
    env,
    autoWatchdog: true,
    ...timers,
    forkProcess: (modulePath, args, options) => {
      const child = fakeChild(100 + spawned.length);
      spawned.push({ modulePath, args, options, child });
      return child;
    },
  });

  const first = manager.start('community-001');
  const duplicate = manager.start('community-001');
  const second = manager.start('community-002');

  assert.equal(first.started, true);
  assert.equal(duplicate.started, false);
  assert.equal(duplicate.reason, 'ALREADY_RUNNING');
  assert.equal(second.started, true);
  assert.equal(spawned.length, 2);
  assert.equal(timers.intervals.length, 1);

  spawned[0].child.emit('message', {
    type: HEALTH_MESSAGE,
    instanceId: 'community-001',
    connectionStatus: 'connected',
  });
  assert.equal(manager.get('community-001').healthStatus, 'connected');
  assert.equal(manager.get('community-001').state, 'running');
  assert.deepEqual(manager.list().map(item => item.instanceId), ['community-001', 'community-002']);
  manager.dispose();
});

test('reinicia uma falha inesperada com espera exponencial', () => {
  const spawned = [];
  const timers = fakeTimers();
  const manager = createTicoInstanceManager({
    env,
    autoWatchdog: false,
    ...timers,
    forkProcess: () => {
      const child = fakeChild(200 + spawned.length);
      spawned.push(child);
      return child;
    },
  });

  manager.start('community-001');
  spawned[0].exitCode = 1;
  spawned[0].emit('exit', 1, null);

  const firstRestart = timers.timeouts[0];
  assert.equal(firstRestart.delay, 2_000);
  assert.equal(manager.get('community-001').state, 'restarting');
  assert.equal(manager.get('community-001').restartCount, 1);

  firstRestart.fn();
  assert.equal(spawned.length, 2);
  assert.equal(manager.get('community-001').state, 'starting');
  assert.equal(manager.get('community-001').pid, 201);
  manager.dispose();
});

test('detecta ausência de heartbeat, encerra o processo travado e programa reinício', () => {
  const spawned = [];
  const timers = fakeTimers();
  let clock = 0;
  const manager = createTicoInstanceManager({
    env,
    now: () => clock,
    autoWatchdog: false,
    startupGraceMs: 30_000,
    ...timers,
    forkProcess: () => {
      const child = fakeChild(300 + spawned.length);
      spawned.push(child);
      return child;
    },
  });

  manager.start('community-001');
  clock = 31_000;
  assert.deepEqual(manager.checkHealth(), ['community-001']);
  assert.equal(spawned[0].lastSignal, 'SIGTERM');

  spawned[0].exitCode = 0;
  spawned[0].signalCode = 'SIGTERM';
  spawned[0].emit('exit', 0, 'SIGTERM');
  assert.equal(manager.get('community-001').state, 'restarting');
  assert.equal(timers.timeouts[0].delay, 5_000);
  assert.equal(timers.timeouts[0].cleared, true);
  assert.equal(timers.timeouts[1].delay, 2_000);
  manager.dispose();
});

test('usa SIGKILL quando uma instância travada não responde ao SIGTERM', () => {
  const spawned = [];
  const timers = fakeTimers();
  let clock = 0;
  const manager = createTicoInstanceManager({
    env,
    now: () => clock,
    autoWatchdog: false,
    startupGraceMs: 10_000,
    killEscalationMs: 5_000,
    ...timers,
    forkProcess: () => {
      const child = fakeChild(350 + spawned.length);
      spawned.push(child);
      return child;
    },
  });

  manager.start('community-001');
  clock = 11_000;
  manager.checkHealth();
  assert.equal(spawned[0].lastSignal, 'SIGTERM');
  assert.equal(timers.timeouts[0].delay, 5_000);

  timers.timeouts[0].fn();
  assert.equal(spawned[0].lastSignal, 'SIGKILL');
  manager.dispose();
});

test('não reinicia um processo encerrado intencionalmente', () => {
  const spawned = [];
  const timers = fakeTimers();
  const manager = createTicoInstanceManager({
    env,
    autoWatchdog: false,
    ...timers,
    forkProcess: () => {
      const child = fakeChild(400 + spawned.length);
      spawned.push(child);
      return child;
    },
  });

  manager.start('community-001');
  const result = manager.stop('community-001');
  assert.equal(result.stopped, true);
  assert.equal(spawned[0].lastSignal, 'SIGTERM');

  spawned[0].exitCode = 0;
  spawned[0].signalCode = 'SIGTERM';
  spawned[0].emit('exit', 0, 'SIGTERM');
  assert.equal(manager.get('community-001').state, 'stopped');
  assert.equal(timers.timeouts.length, 1);
  assert.equal(timers.timeouts[0].cleared, true);
  manager.dispose();
});

test('cancelar reinício pendente ao parar uma instância', () => {
  const spawned = [];
  const timers = fakeTimers();
  const manager = createTicoInstanceManager({
    env,
    autoWatchdog: false,
    ...timers,
    forkProcess: () => {
      const child = fakeChild(500 + spawned.length);
      spawned.push(child);
      return child;
    },
  });

  manager.start('community-001');
  spawned[0].exitCode = 1;
  spawned[0].emit('exit', 1, null);
  assert.equal(manager.get('community-001').state, 'restarting');

  const result = manager.stop('community-001');
  assert.equal(result.stopped, true);
  assert.equal(manager.get('community-001').state, 'stopped');
  assert.equal(timers.timeouts[0].cleared, true);
  assert.equal(spawned.length, 1);
  manager.dispose();
});

test('encerra todas as instâncias de forma graciosa antes do processo principal sair', async () => {
  const spawned = [];
  const timers = fakeTimers();
  const manager = createTicoInstanceManager({
    env,
    ...timers,
    forkProcess: () => {
      const child = fakeChild(600 + spawned.length);
      child.kill = signal => {
        child.killed = true;
        child.lastSignal = signal;
        setImmediate(() => {
          child.exitCode = 0;
          child.signalCode = signal;
          child.emit('exit', 0, signal);
        });
        return true;
      };
      spawned.push(child);
      return child;
    },
  });

  manager.start('community-001');
  manager.start('community-002');
  manager.start('community-003');
  spawned[2].exitCode = 1;
  spawned[2].emit('exit', 1, null);
  const pendingRestart = timers.timeouts.find(timer => timer.delay === 2_000);

  const result = await manager.shutdownAll({ timeoutMs: 1_000 });

  assert.equal(spawned.length, 3);
  assert.deepEqual(spawned.slice(0, 2).map(child => child.lastSignal), ['SIGTERM', 'SIGTERM']);
  assert.equal(pendingRestart.cleared, true);
  assert.deepEqual(result.map(item => item.state), ['stopped', 'stopped', 'stopped']);
  assert.equal(timers.intervals[0].cleared, true);
});

test('não inicia processo sem banco secundário ou com ID inválido', () => {
  const manager = createTicoInstanceManager({
    env: { MONGO_URI: env.MONGO_URI },
    autoWatchdog: false,
    forkProcess: () => {
      throw new Error('Não deveria criar processo.');
    },
  });
  assert.throws(() => manager.start('community-001'), /TICO_SECONDARY_MONGO_URI/);
  assert.throws(() => manager.start('../primary'), /TICO_INSTANCE_ID/);
  manager.dispose();
});


test('envia atualização de identidade por IPC sem reiniciar a instância', () => {
  const spawned = [];
  const manager = createTicoInstanceManager({
    env,
    autoWatchdog: false,
    forkProcess: () => {
      const child = fakeChild(700 + spawned.length);
      spawned.push(child);
      return child;
    },
  });

  manager.start('community-001');
  const result = manager.refreshIdentity('community-001');
  assert.equal(result.sent, true);
  assert.deepEqual(spawned[0].sent, [{
    type: 'tico:community-identity-refresh',
    instanceId: 'community-001',
  }]);
  assert.equal(manager.get('community-001').state, 'starting');
  manager.dispose();
});

test('interrompe sem reinício quando o número autenticado diverge do cadastrado', () => {
  const spawned = [];
  const manager = createTicoInstanceManager({
    env,
    autoWatchdog: false,
    forkProcess: () => {
      const child = fakeChild(710 + spawned.length);
      spawned.push(child);
      return child;
    },
  });

  manager.start('community-001');
  spawned[0].emit('message', {
    type: HEALTH_MESSAGE,
    instanceId: 'community-001',
    connectionStatus: 'number_mismatch',
  });
  const status = manager.get('community-001');
  assert.equal(status.state, 'failed');
  assert.equal(status.healthStatus, 'number_mismatch');
  assert.equal(status.desiredState, 'stopped');
  assert.equal(spawned[0].lastSignal, 'SIGTERM');

  spawned[0].exitCode = 1;
  spawned[0].signalCode = 'SIGTERM';
  spawned[0].emit('exit', 1, 'SIGTERM');
  assert.equal(manager.get('community-001').state, 'failed');
  assert.equal(manager.list()[0].restartCount, 0);
  manager.dispose();
});
