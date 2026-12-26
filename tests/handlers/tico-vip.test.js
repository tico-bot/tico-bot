'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vip = require('../../src/handlers/tico-vip');

const groupId = '120363000000000000@g.us';
const adminJid = '5511999999999@s.whatsapp.net';
const activeSubscription = {
  groupId,
  plan: 'support',
  status: 'active',
  expiresAt: new Date(Date.now() + 86400000),
};

function groupModels({ config = {}, backups = [] } = {}) {
  const created = [];
  const updates = [];
  const backupRecords = [...backups];
  return {
    created,
    updates,
    records: backupRecords,
    billing: {
      Subscription: {
        findOne: async () => activeSubscription,
      },
    },
    vip: {
      Backup: {
        create: async values => {
          const record = { ...values, _id: 'backup-' + (backupRecords.length + 1), createdAt: new Date() };
          created.push(record);
          backupRecords.push(record);
          return record;
        },
        find: async () => backupRecords,
        deleteMany: async () => {},
      },
    },
    GrupoConfig: {
      findOne: () => ({
        select: () => ({ lean: async () => config }),
      }),
      findOneAndUpdate: async (...args) => {
        updates.push(args);
        return { _id: 'config' };
      },
    },
    isAdmin: async () => true,
  };
}

test('reconhece comandos VIP com prefixos e preserva argumentos', () => {
  assert.deepEqual(vip.parseVipCommand('/backupvip'), {
    prefix: '/', name: 'backupvip', rawArgs: '',
  });
  assert.deepEqual(vip.parseVipCommand('!suportevip preciso de ajuda'), {
    prefix: '!', name: 'suportevip', rawArgs: 'preciso de ajuda',
  });
  assert.equal(vip.parseVipCommand('/backupvip-extra'), null);
});

test('snapshot inclui somente configurações de grupo e preserva o fundo personalizado', () => {
  const snapshot = vip.snapshotFromConfig({
    prefixo: '/',
    antiLink: true,
    boasVindasFotoFundo: 'data:image/jpeg;base64,abc',
    idGrupo: groupId,
    ownerJid: adminJid,
  });
  assert.deepEqual(snapshot, {
    prefixo: '/',
    antiLink: true,
    boasVindasFotoFundo: 'data:image/jpeg;base64,abc',
  });
});

test('backup VIP é criado apenas para administrador de grupo com assinatura VIP ativa', async () => {
  const models = groupModels({
    config: {
      prefixo: '/',
      antiLink: true,
      boasVindasFotoFundo: 'fundo-base64',
      idGrupo: groupId,
    },
  });
  const sent = [];
  const sock = { sendMessage: async (...args) => sent.push(args) };
  const handled = await vip.handleGroupCommand(
    sock, {}, groupId, '/backupvip', adminJid, [], models
  );

  assert.equal(handled, true);
  assert.equal(models.created.length, 1);
  assert.equal(models.created[0].groupId, groupId);
  assert.equal(models.created[0].snapshot.prefixo, '/');
  assert.equal(models.created[0].snapshot.boasVindasFotoFundo, 'fundo-base64');
  assert.match(sent[0][1].text, /BACKUP CRIADO/);
  assert.match(sent[0][1].text, /restaurarvip/);
});

test('restauração cria um backup de segurança antes de aplicar a configuração salva', async () => {
  const latest = {
    _id: 'old-backup',
    groupId,
    createdAt: new Date(Date.now() - 60000),
    snapshot: { prefixo: '#', antiLink: true, regras: 'Respeito sempre' },
  };
  const models = groupModels({
    config: { prefixo: '/', antiLink: false, regras: 'Estado atual' },
    backups: [latest],
  });
  const sent = [];
  const sock = { sendMessage: async (...args) => sent.push(args) };
  const handled = await vip.handleGroupCommand(
    sock, {}, groupId, '/restaurarvip', adminJid, [], models
  );

  assert.equal(handled, true);
  assert.equal(models.created.length, 1);
  assert.equal(models.created[0].source, 'pre-restore');
  assert.deepEqual(models.updates[0][1].$set, {
    prefixo: '#',
    antiLink: true,
    regras: 'Respeito sempre',
  });
  assert.equal(models.updates[0][2].upsert, true);
  assert.match(sent[0][1].text, /CONFIGURAÇÕES RESTAURADAS/);
});

test('pedido de suporte VIP abre chamado e encaminha aviso prioritário ao responsável', async () => {
  const sent = [];
  let saved = null;
  const ownerJid = '5511888888888@s.whatsapp.net';
  const models = {
    billing: {
      Subscription: {
        find: async () => [{
          groupId,
          plan: 'support',
          status: 'active',
          expiresAt: new Date(Date.now() + 86400000),
        }],
      },
    },
    vip: {
      Ticket: {
        findOne: async () => null,
        create: async values => {
          saved = { ...values, createdAt: new Date() };
          return saved;
        },
      },
    },
  };
  const identity = { ownerJid, aliases: [ownerJid], phone: '5511888888888' };
  const sock = { sendMessage: async (...args) => sent.push(args) };
  const handled = await vip.handlePrivateSupport(
    sock,
    { pushName: 'Cliente VIP' },
    ownerJid,
    identity,
    'Preciso de ajuda para configurar as boas-vindas.',
    '/',
    models
  );

  assert.equal(handled, true);
  assert.match(saved.ticketId, /^VIP-[A-F0-9]{8}$/);
  assert.equal(saved.groupIds[0], groupId);
  assert.equal(saved.status, 'open');
  assert.equal(sent[0][0], '5565993354137@s.whatsapp.net');
  assert.match(sent[0][1].text, /NOVO CHAMADO — PRIORIDADE VIP/);
  assert.match(sent[1][1].text, /CHAMADO VIP REGISTRADO/);
});

test('somente responsáveis podem consultar e resolver chamados via handler administrativo', async () => {
  let updateArgs = null;
  const sent = [];
  const ownerJid = '5511888888888@s.whatsapp.net';
  const ticket = { ticketId: 'VIP-1A2B3C4D', ownerJid, ownerName: 'Cliente' };
  const models = {
    vip: {
      Ticket: {
        findOneAndUpdate: async (...args) => {
          updateArgs = args;
          return ticket;
        },
      },
    },
  };
  const sock = { sendMessage: async (...args) => sent.push(args) };
  const handled = await vip.handleAdminCommand(
    sock,
    {},
    '5565993354137@s.whatsapp.net',
    { name: 'vipresolver', rawArgs: 'VIP-1A2B3C4D' },
    models
  );

  assert.equal(handled, true);
  assert.equal(updateArgs[0].ticketId, 'VIP-1A2B3C4D');
  assert.equal(updateArgs[1].$set.status, 'resolved');
  assert.equal(sent.some(call => call[0] === ownerJid && /CHAMADO VIP CONCLUÍDO/.test(call[1].text)), true);
});

test('bloqueia backup para grupo sem assinatura VIP ativa', async () => {
  const sent = [];
  let backupCalls = 0;
  const models = {
    billing: {
      Subscription: {
        findOne: async () => ({
          groupId,
          plan: 'basic',
          status: 'active',
          expiresAt: new Date(Date.now() + 86400000),
        }),
      },
    },
    vip: {
      Backup: {
        create: async () => { backupCalls += 1; },
      },
    },
    GrupoConfig: {
      findOne: () => ({ select: () => ({ lean: async () => ({ antiLink: true }) }) }),
    },
    isAdmin: async () => true,
  };
  const sock = { sendMessage: async (...args) => sent.push(args) };
  const handled = await vip.handleGroupCommand(
    sock, {}, groupId, '/backupvip', adminJid, [], models
  );

  assert.equal(handled, true);
  assert.equal(backupCalls, 0);
  assert.match(sent[0][1].text, /RECURSO EXCLUSIVO DO TICO VIP/);
});

test('bloqueia backup de participante que não é administrador', async () => {
  const sent = [];
  let subscriptionReads = 0;
  const models = {
    billing: {
      Subscription: {
        findOne: async () => { subscriptionReads += 1; return activeSubscription; },
      },
    },
    isAdmin: async () => false,
  };
  const sock = { sendMessage: async (...args) => sent.push(args) };
  const handled = await vip.handleGroupCommand(
    sock, {}, groupId, '/backupvip', '5511777777777@s.whatsapp.net', [], models
  );

  assert.equal(handled, true);
  assert.equal(subscriptionReads, 0);
  assert.match(sent[0][1].text, /SOMENTE ADMINISTRADORES/);
});

test('não abre chamado prioritário quando o responsável não possui VIP ativo', async () => {
  const sent = [];
  let ticketWrites = 0;
  const ownerJid = '5511888888888@s.whatsapp.net';
  const models = {
    billing: {
      Subscription: {
        find: async () => [{
          groupId,
          plan: 'basic',
          status: 'active',
          expiresAt: new Date(Date.now() + 86400000),
        }],
      },
    },
    vip: {
      Ticket: {
        create: async () => { ticketWrites += 1; },
      },
    },
  };
  const identity = { ownerJid, aliases: [ownerJid], phone: '5511888888888' };
  const sock = { sendMessage: async (...args) => sent.push(args) };
  const handled = await vip.handlePrivateSupport(
    sock, {}, ownerJid, identity, 'Preciso de ajuda com o grupo.', '/', models
  );

  assert.equal(handled, true);
  assert.equal(ticketWrites, 0);
  assert.match(sent[0][1].text, /RECURSO EXCLUSIVO DO TICO VIP/);
});

test('backup automático cria cópia diária para assinaturas VIP e não duplica em cada ciclo', async () => {
  const base = new Date('2026-12-01T12:00:00.000Z');
  const backups = [];
  const config = { prefixo: '/', antiLink: true, regras: 'Regras atuais' };
  const models = {
    billing: {
      Subscription: {
        find: async () => [{
          groupId,
          plan: 'support',
          status: 'active',
          expiresAt: new Date(base.getTime() + 7 * 86400000),
        }],
      },
    },
    vip: {
      Backup: {
        find: async query => backups.filter(item => item.groupId === query.groupId),
        create: async values => {
          const existingCount = backups.filter(item => item.groupId === values.groupId).length;
          const record = {
            ...values,
            _id: 'auto-' + (backups.length + 1),
            createdAt: new Date(base.getTime() + (existingCount ? 24 * 60 * 60 * 1000 + 1000 : 0)),
          };
          backups.push(record);
          return record;
        },
        deleteMany: async () => {},
      },
    },
    GrupoConfig: {
      findOne: () => ({
        select: () => ({ lean: async () => config }),
      }),
    },
  };

  const first = await vip.processVipBackupMaintenance({}, models, base);
  assert.deepEqual(first, { scanned: 8, created: 8 });
  assert.equal(backups[0].source, 'automatic');
  assert.equal(backups[0].snapshot.antiLink, true);

  const second = await vip.processVipBackupMaintenance(
    {}, models, new Date(base.getTime() + 12 * 60 * 60 * 1000)
  );
  assert.deepEqual(second, { scanned: 8, created: 0 });
  assert.equal(backups.length, 8);

  const third = await vip.processVipBackupMaintenance(
    {}, models, new Date(base.getTime() + 24 * 60 * 60 * 1000 + 1000)
  );
  assert.deepEqual(third, { scanned: 8, created: 8 });
  assert.equal(backups.length, 16);
});

test('somente uma assinatura VIP ativa e não vencida libera a fila prioritária', async () => {
  const now = new Date('2026-12-01T12:00:00.000Z');
  const queries = [];
  const Subscription = {
    findOne: async query => {
      queries.push(query);
      return {
        groupId,
        plan: 'support',
        status: 'active',
        expiresAt: new Date(now.getTime() + 60000),
      };
    },
  };

  assert.equal(await vip.isVipGroupActive(groupId, { now, Subscription }), true);
  assert.equal(queries.length, 1);
  assert.equal(queries[0].groupId, groupId);
  assert.equal(queries[0].plan, 'support');
  assert.equal(queries[0].status, 'active');
  assert.equal(queries[0].expiresAt.$gt.getTime(), now.getTime());
  assert.equal(await vip.isVipGroupActive('5511999999999@s.whatsapp.net', { now, Subscription }), false);

  const basicSubscription = {
    findOne: async () => ({
      groupId,
      plan: 'basic',
      status: 'active',
      expiresAt: new Date(now.getTime() + 60000),
    }),
  };
  assert.equal(await vip.isVipGroupActive(groupId, { now, Subscription: basicSubscription }), false);

  const expiredSubscription = {
    findOne: async () => ({
      groupId,
      plan: 'support',
      status: 'active',
      expiresAt: new Date(now.getTime() - 1),
    }),
  };
  assert.equal(await vip.isVipGroupActive(groupId, { now, Subscription: expiredSubscription }), false);
});

test('a verificação de VIP falha de forma segura quando o banco de assinaturas falha', async () => {
  const now = new Date('2026-12-01T12:00:00.000Z');
  const Subscription = {
    findOne: async () => { throw new Error('database unavailable'); },
  };
  assert.equal(await vip.isVipGroupActive(groupId, { now, Subscription }), false);
});


test('inclui permanentemente os sete grupos no Tico VIP sem consultar cobrança', async () => {
  const now = new Date('2026-12-01T12:00:00.000Z');
  let databaseReads = 0;
  const Subscription = {
    findOne: async () => { databaseReads += 1; return null; },
  };
  const includedGroups = [
    '120363409568918044@g.us',
    '120363431760137347@g.us',
    '120363431499204883@g.us',
    '120363428035975980@g.us',
    '120363412598798040@g.us',
    '120363412361310676@g.us',
    '120363414994479898@g.us',
  ];

  for (const id of includedGroups) {
    assert.equal(await vip.isVipGroupActive(id, { now, Subscription }), true);
  }
  assert.equal(databaseReads, 0);
});

test('Eitcha pode criar backup manual mesmo sem assinatura cadastrada', async () => {
  const includedGroupId = '120363431499204883@g.us';
  const models = groupModels({ config: { prefixo: '!' } });
  models.billing.Subscription.findOne = async () => null;
  const sent = [];
  const sock = { sendMessage: async (...args) => sent.push(args) };

  const handled = await vip.handleGroupCommand(
    sock, {}, includedGroupId, '/backupvip', adminJid, [], models
  );

  assert.equal(handled, true);
  assert.equal(models.created.length, 1);
  assert.equal(models.created[0].groupId, includedGroupId);
  assert.match(sent[0][1].text, /BACKUP CRIADO/);
});

test('backup automático diário também inclui os sete grupos com VIP permanente', async () => {
  const now = new Date('2026-12-01T12:00:00.000Z');
  const backups = [];
  const models = {
    billing: { Subscription: { find: async () => [] } },
    vip: {
      Backup: {
        find: async query => backups.filter(item => item.groupId === query.groupId),
        create: async values => {
          const record = { ...values, createdAt: now };
          backups.push(record);
          return record;
        },
        deleteMany: async () => {},
      },
    },
    GrupoConfig: {
      findOne: () => ({ select: () => ({ lean: async () => ({ prefixo: '!' }) }) }),
    },
  };

  const result = await vip.processVipBackupMaintenance({}, models, now);
  assert.deepEqual(result, { scanned: 7, created: 7 });
  assert.deepEqual(backups.map(item => item.groupId).sort(), [
    '120363409568918044@g.us',
    '120363412361310676@g.us',
    '120363412598798040@g.us',
    '120363414994479898@g.us',
    '120363428035975980@g.us',
    '120363431499204883@g.us',
    '120363431760137347@g.us',
  ]);
});

test('o suporte VIP reconhece o responsável e associa os sete grupos incluídos ao chamado', async () => {
  const ownerJid = '5565993354137@s.whatsapp.net';
  const sent = [];
  let saved = null;
  const models = {
    billing: { Subscription: { find: async () => [] } },
    vip: {
      Ticket: {
        findOne: async () => null,
        create: async values => { saved = values; return values; },
      },
    },
  };
  const identity = { ownerJid, aliases: [ownerJid], phone: '5565993354137' };
  const sock = { sendMessage: async (...args) => sent.push(args) };

  const handled = await vip.handlePrivateSupport(
    sock, { pushName: 'Responsável' }, ownerJid, identity,
    'Preciso de ajuda com as configurações dos meus grupos.', '/', models
  );

  assert.equal(handled, true);
  assert.deepEqual(saved.groupIds.sort(), [
    '120363409568918044@g.us',
    '120363412361310676@g.us',
    '120363412598798040@g.us',
    '120363414994479898@g.us',
    '120363428035975980@g.us',
    '120363431499204883@g.us',
    '120363431760137347@g.us',
  ]);
  assert.match(sent[0][1].text, /Resenha Obscura/);
  assert.match(sent[0][1].text, /Resenha Obscura 2/);
  assert.match(sent[0][1].text, /Eitcha/);
  assert.match(sent[0][1].text, /𝐋𝐈𝐕𝐈𝐄𝐒/);
  assert.match(sent[0][1].text, /Chat'da resenha/);
  assert.match(sent[0][1].text, /suruba goletiva/);
});
