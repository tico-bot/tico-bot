'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const {
  createScheduledMessageHandler,
  parseDaysToken,
  parseScheduleDefinition,
} = require('../../src/handlers/tico-vip-comunidade/mensagens');
const {
  parseCommunityCommand,
  handleCommunityMessage,
} = require('../../src/handlers/tico-vip-comunidade');

const ownerJid = '5511999999999@s.whatsapp.net';
const groupJid = '120363000000000001@g.us';
const instanceId = 'community-instance-a';

function createHarness({ isAdmin = async () => true, role = 'secondary' } = {}) {
  const sent = [];
  const calls = { add: [], list: [], get: [], edit: [], status: [] };
  const manager = {
    async createSchedule(args) {
      calls.add.push(args);
      return {
        ok: true,
        schedule: {
          scheduleId: 'MSG-A1B2C3D4',
          time: args.time,
          timeZone: 'America/Sao_Paulo',
          weekdays: args.weekdays,
        },
      };
    },
    async listSchedules(args) {
      calls.list.push(args);
      return { ok: true, schedules: [] };
    },
    async getSchedule(args) {
      calls.get.push(args);
      return { ok: true, schedule: {
        scheduleId: args.scheduleId,
        time: '08:30',
        timeZone: 'America/Sao_Paulo',
        weekdays: [],
        status: 'active',
        message: 'Aviso',
      } };
    },
    async editSchedule(args) {
      calls.edit.push(args);
      return { ok: true, schedule: {
        scheduleId: args.scheduleId,
        time: args.time,
        timeZone: 'America/Sao_Paulo',
        weekdays: args.weekdays,
        status: 'active',
        message: args.message,
      } };
    },
    async changeScheduleStatus(args) {
      calls.status.push(args);
      return { ok: true, schedule: {
        scheduleId: args.scheduleId,
        time: '08:30',
        timeZone: 'America/Sao_Paulo',
        weekdays: [],
        status: args.action === 'pause' ? 'paused' : args.action === 'cancel' ? 'cancelled' : 'active',
        message: 'Aviso',
      } };
    },
  };
  const handler = createScheduledMessageHandler({ manager, isAdmin, role });
  const sock = { async sendMessage(...args) { sent.push(args); } };
  return { handler, manager, sock, sent, calls };
}

function context(overrides = {}) {
  return {
    jid: groupJid,
    senderJid: ownerJid,
    alternateJids: [],
    identity: { aliases: [ownerJid] },
    instanceId,
    role: 'secondary',
    ...overrides,
  };
}

test('o parser central da comunidade reconhece os sete comandos de mensagens', () => {
  for (const command of [
    'msgadd', 'msglista', 'msgver', 'msgedit',
    'msgcancel', 'msgpausa', 'msgretoma',
  ]) {
    assert.equal(parseCommunityCommand('!' + command, ['!'])?.name, command);
  }
});

test('converte dias da semana e reconhece agendamentos diários e semanais', () => {
  assert.deepEqual(parseDaysToken('seg,qua,sex'), [1, 3, 5]);
  assert.deepEqual(parseDaysToken('domingo'), [0]);
  assert.equal(parseDaysToken('fundesemana'), null);
  assert.deepEqual(parseScheduleDefinition(['08:00', 'Bom', 'dia!']), {
    ok: true, time: '08:00', weekdays: [], message: 'Bom dia!',
  });
  assert.deepEqual(parseScheduleDefinition(['seg,qua', '19:30', 'Reunião']), {
    ok: true, time: '19:30', weekdays: [1, 3], message: 'Reunião',
  });
  assert.deepEqual(parseScheduleDefinition(['sexta', '10:00', 'Aviso']), {
    ok: true, time: '10:00', weekdays: [5], message: 'Aviso',
  });
});

test('cria agendamento com o titular e a instância atual e apresenta o ID curto', async () => {
  const harness = createHarness();
  const handled = await harness.handler.handle(
    harness.sock,
    {},
    { name: 'msgadd', prefix: '!', args: ['seg,qua', '19:30', 'Reunião semanal'] },
    context(),
  );

  assert.equal(handled, true);
  assert.equal(harness.calls.add.length, 1);
  assert.deepEqual(harness.calls.add[0], {
    groupId: groupJid,
    identity: { aliases: [ownerJid] },
    createdBy: ownerJid,
    time: '19:30',
    weekdays: [1, 3],
    message: 'Reunião semanal',
  });
  assert.match(harness.sent[0][1].text, /MSG-A1B2C3D4/u);
  assert.match(harness.sent[0][1].text, /America\/Sao_Paulo/u);
});

test('recusa número principal, chats privados e não administradores', async () => {
  const primary = createHarness({ role: 'primary' });
  await primary.handler.handle(
    primary.sock, {}, { name: 'msglista', prefix: '!', args: [] },
    context({ role: 'primary' }),
  );
  assert.equal(primary.calls.list.length, 0);
  assert.match(primary.sent[0][1].text, /número dedicado/u);

  const privateChat = createHarness();
  await privateChat.handler.handle(
    privateChat.sock, {}, { name: 'msglista', prefix: '!', args: [] },
    context({ jid: ownerJid }),
  );
  assert.equal(privateChat.calls.list.length, 0);
  assert.match(privateChat.sent[0][1].text, /dentro do grupo/u);

  const member = createHarness({ isAdmin: async () => false });
  await member.handler.handle(
    member.sock, {}, { name: 'msglista', prefix: '!', args: [] },
    context(),
  );
  assert.equal(member.calls.list.length, 0);
  assert.match(member.sent[0][1].text, /administrador do grupo/u);
});

test('lista e consulta somente as mensagens do grupo atual', async () => {
  const harness = createHarness();
  await harness.handler.handle(
    harness.sock, {}, { name: 'msglista', prefix: '!', args: [] }, context(),
  );
  await harness.handler.handle(
    harness.sock, {}, { name: 'msgver', prefix: '!', args: ['MSG-A1B2C3D4'] }, context(),
  );
  assert.deepEqual(harness.calls.list[0], { groupId: groupJid, identity: { aliases: [ownerJid] } });
  assert.deepEqual(harness.calls.get[0], {
    groupId: groupJid,
    identity: { aliases: [ownerJid] },
    scheduleId: 'MSG-A1B2C3D4',
  });
});

test('edita, pausa, retoma e cancela pelo identificador do grupo', async () => {
  const harness = createHarness();
  await harness.handler.handle(
    harness.sock, {},
    { name: 'msgedit', prefix: '!', args: ['MSG-A1B2C3D4', '08:45', 'Novo', 'texto'] },
    context(),
  );
  assert.deepEqual(harness.calls.edit[0], {
    groupId: groupJid,
    identity: { aliases: [ownerJid] },
    scheduleId: 'MSG-A1B2C3D4',
    time: '08:45',
    weekdays: [],
    message: 'Novo texto',
  });

  for (const [name, action] of [['msgpausa', 'pause'], ['msgretoma', 'resume'], ['msgcancel', 'cancel']]) {
    await harness.handler.handle(
      harness.sock, {}, { name, prefix: '!', args: ['MSG-A1B2C3D4'] }, context(),
    );
  }
  assert.deepEqual(harness.calls.status.map(item => item.action), ['pause', 'resume', 'cancel']);
  assert.ok(harness.calls.status.every(item => item.groupId === groupJid));
});

test('roteia o comando comunitário usando identidade central e instância atual', async () => {
  const sent = [];
  const calls = [];
  const sock = { async sendMessage(...args) { sent.push(args); } };
  const scheduledMessageManager = {
    async listSchedules(args) {
      calls.push(args);
      return { ok: true, schedules: [] };
    },
  };
  const handled = await handleCommunityMessage(sock, {
    key: { remoteJid: groupJid, participant: ownerJid, id: 'MESSAGE-01' },
  }, {
    jid: groupJid,
    caption: '!msglista',
    senderJid: ownerJid,
    alternateJids: [],
    isPrivate: false,
    prefixes: ['!'],
    instanceId,
  }, {
    role: 'secondary',
    scheduledMessageManager,
    isAdmin: async () => true,
    resolveMessageIdentity: async () => ({
      senderJid: ownerJid,
      canonicalUserId: ownerJid,
      verifiedIdentityMappings: [],
    }),
  });

  assert.equal(handled, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].groupId, groupJid);
  assert.ok(calls[0].identity.aliases.includes(ownerJid));
  assert.equal(sent.length, 1);
});

test('não executa comando desconhecido e converte falha do serviço em resposta segura', async () => {
  const harness = createHarness();
  const unknown = await harness.handler.handle(
    harness.sock, {}, { name: 'other', prefix: '!', args: [] }, context(),
  );
  assert.equal(unknown, false);

  const failing = createScheduledMessageHandler({
    manager: { async listSchedules() { throw new Error('erro interno'); } },
    isAdmin: async () => true,
    role: 'secondary',
    logger: { error() {} },
  });
  await failing.handle(
    harness.sock, {}, { name: 'msglista', prefix: '!', args: [] }, context(),
  );
  assert.match(harness.sent[0][1].text, /não conseguiu concluir/u);
  assert.doesNotMatch(harness.sent[0][1].text, /erro interno/u);
});


test('aceita agendamentos no número principal somente para o grupo com concessão vitalícia', async () => {
  const lifetimeOwner = '5565993354137@s.whatsapp.net';
  const lifetimeGroup = '120363431760137347@g.us';
  const sent = [];
  const calls = [];
  const manager = {
    async createSchedule(args) {
      calls.push(args);
      return {
        ok: true,
        schedule: {
          scheduleId: 'MSG-FE120002',
          time: args.time,
          timeZone: 'America/Sao_Paulo',
          weekdays: args.weekdays,
        },
      };
    },
  };
  const handler = createScheduledMessageHandler({
    manager,
    isAdmin: async () => true,
    role: 'primary',
  });

  const handled = await handler.handle(
    { async sendMessage(...args) { sent.push(args); } },
    {},
    { name: 'msgadd', prefix: '!', args: ['08:30', 'Aviso do grupo'] },
    context({
      jid: lifetimeGroup,
      senderJid: lifetimeOwner,
      identity: { aliases: [lifetimeOwner] },
      role: 'primary',
      instanceId: null,
    }),
  );

  assert.equal(handled, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].groupId, lifetimeGroup);
  assert.deepEqual(calls[0].identity.aliases, [lifetimeOwner]);
  assert.match(sent[0][1].text, /MSG-FE120002/u);
});
