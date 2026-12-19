'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const {
  normalizarNumeroDedicado,
  numeroDoJid,
  createCommunityIdentityManager,
} = require('../../../src/services/tico-vip-comunidade/gestao-identidade');

const now = new Date('2026-12-18T12:00:00.000Z');
const ownerJid = '5511999999999@s.whatsapp.net';
const communityId = 'COM-AB12CD34';
const instanceId = 'community-identity-001';

function makeSubscription(overrides = {}) {
  return {
    communityId,
    instanceId,
    ownerJid,
    ownerAliases: [ownerJid],
    status: 'active',
    expiresAt: new Date('2027-01-18T12:00:00.000Z'),
    dedicatedNumber: null,
    dedicatedJid: null,
    botIdentity: { displayName: null, profileImageData: null },
    __v: 0,
    ...overrides,
  };
}

function matches(row, filter = {}) {
  if (!row) return false;
  for (const [key, expected] of Object.entries(filter)) {
    if (key === '$or') {
      if (!expected.some(option => matches(row, option))) return false;
      continue;
    }
    const actual = key.split('.').reduce((value, part) => value?.[part], row);
    if (expected && typeof expected === 'object' && !(expected instanceof Date) && !Buffer.isBuffer(expected)) {
      if ('$ne' in expected && actual === expected.$ne) return false;
      if ('$exists' in expected && Boolean(actual !== undefined) !== expected.$exists) return false;
      if ('$gt' in expected && !(new Date(actual).getTime() > new Date(expected.$gt).getTime())) return false;
      if ('$type' in expected && typeof actual !== expected.$type) return false;
    } else if (actual instanceof Date || expected instanceof Date) {
      if (new Date(actual).getTime() !== new Date(expected).getTime()) return false;
    } else if (actual !== expected) {
      return false;
    }
  }
  return true;
}

function createFakeModel(initialRows = []) {
  const rows = initialRows.map(row => ({
    ...row,
    botIdentity: { ...(row.botIdentity || {}) },
  }));

  function query(filter) {
    return {
      select() { return this; },
      lean() { return Promise.resolve(rows.find(row => matches(row, filter)) || null); },
    };
  }

  return {
    rows,
    findOne: query,
    async findOneAndUpdate(filter, update) {
      const row = rows.find(item => matches(item, filter));
      if (!row) return null;
      for (const [key, value] of Object.entries(update.$set || {})) {
        const parts = key.split('.');
        let target = row;
        while (parts.length > 1) {
          const part = parts.shift();
          target[part] ||= {};
          target = target[part];
        }
        target[parts[0]] = Buffer.isBuffer(value) ? Buffer.from(value) : value;
      }
      row.__v = (row.__v || 0) + (update.$inc?.__v || 0);
      return { ...row, botIdentity: { ...row.botIdentity } };
    },
  };
}

function createManager(rows = [makeSubscription()]) {
  const model = createFakeModel(rows);
  const manager = createCommunityIdentityManager({
    databaseManager: { async connect() { return {}; } },
    modelFactory: () => model,
    now: () => now,
  });
  return { manager, model };
}

test('normaliza o número dedicado para E.164 e rejeita formatos inválidos', () => {
  assert.equal(normalizarNumeroDedicado('(55) 11 99999-9999'), '+5511999999999');
  assert.equal(normalizarNumeroDedicado('+5511999999999'), '+5511999999999');
  assert.equal(normalizarNumeroDedicado('55abc'), null);
  assert.equal(numeroDoJid('5511999999999:4@s.whatsapp.net'), '5511999999999');
  assert.equal(numeroDoJid('5511999999999@g.us'), null);
});

test('registra o número somente em assinatura ativa e evita duplicidade', async () => {
  const first = makeSubscription();
  const second = makeSubscription({
    communityId: 'COM-11223344',
    instanceId: 'community-identity-002',
  });
  const { manager, model } = createManager([first, second]);

  const invalid = await manager.registerDedicatedNumber({
    communityId,
    phoneNumber: 'telefone',
  });
  assert.equal(invalid.reason, 'INVALID_NUMBER');

  const registered = await manager.registerDedicatedNumber({
    communityId,
    phoneNumber: '(55) 11 99999-9999',
  });
  assert.equal(registered.ok, true);
  assert.equal(registered.subscription.dedicatedNumber, '+5511999999999');

  const duplicate = await manager.registerDedicatedNumber({
    communityId: second.communityId,
    phoneNumber: '+5511999999999',
  });
  assert.equal(duplicate.reason, 'NUMBER_ALREADY_IN_USE');

  const immutable = await manager.registerDedicatedNumber({
    communityId,
    phoneNumber: '+5511888888888',
  });
  assert.equal(immutable.reason, 'NUMBER_ALREADY_REGISTERED');
  assert.equal(model.rows[0].dedicatedNumber, '+5511999999999');
});

test('nome e foto exigem titularidade, assinatura ativa e número cadastrado', async () => {
  const row = makeSubscription({ dedicatedNumber: '+5511999999999' });
  const { manager } = createManager([row]);

  const notOwner = await manager.updateBotNameForInstance({
    instanceId,
    identity: { aliases: ['5511888888888@s.whatsapp.net'] },
    displayName: 'Tico da Comunidade',
  });
  assert.equal(notOwner.reason, 'NOT_OWNER');

  const invalidName = await manager.updateBotNameForInstance({
    instanceId,
    identity: { aliases: [ownerJid] },
    displayName: 'Este nome de bot é maior que vinte e cinco caracteres',
  });
  assert.equal(invalidName.reason, 'INVALID_NAME');

  const noNumber = createManager([makeSubscription()]);
  const blocked = await noNumber.manager.updateBotNameForInstance({
    instanceId,
    identity: { aliases: [ownerJid] },
    displayName: 'Tico Comunidade',
  });
  assert.equal(blocked.reason, 'DEDICATED_NUMBER_REQUIRED');

  const name = await manager.updateBotNameForInstance({
    instanceId,
    identity: { aliases: [ownerJid] },
    displayName: '  Tico   Comunidade  ',
  });
  assert.equal(name.ok, true);
  assert.equal(name.subscription.botIdentity.displayName, 'Tico Comunidade');

  const tooLarge = await manager.updateBotPhotoForInstance({
    instanceId,
    identity: { aliases: [ownerJid] },
    imageBuffer: Buffer.alloc(1024 * 1024 + 1),
  });
  assert.equal(tooLarge.reason, 'INVALID_IMAGE');

  const photo = await manager.updateBotPhotoForInstance({
    instanceId,
    identity: { aliases: [ownerJid] },
    imageBuffer: Buffer.from('jpeg-binary'),
  });
  assert.equal(photo.ok, true);
  assert.deepEqual(photo.subscription.botIdentity.profileImageData, Buffer.from('jpeg-binary'));
});

test('personalização por instância isola assinaturas de titulares diferentes', async () => {
  const otherOwner = '5511888888888@s.whatsapp.net';
  const first = makeSubscription({
    communityId: 'COM-11111111',
    instanceId: 'community-instance-a',
    dedicatedNumber: '+5511999999999',
  });
  const second = makeSubscription({
    communityId: 'COM-22222222',
    instanceId: 'community-instance-b',
    ownerJid: otherOwner,
    ownerAliases: [otherOwner],
    dedicatedNumber: '+5511888888888',
  });
  const { manager, model } = createManager([first, second]);

  const ownConfiguration = await manager.getBotIdentityForInstance({
    instanceId: 'community-instance-b',
    identity: { aliases: [otherOwner] },
  });
  assert.equal(ownConfiguration.ok, true);
  assert.equal(ownConfiguration.subscription.communityId, 'COM-22222222');

  const denied = await manager.getBotIdentityForInstance({
    instanceId: 'community-instance-a',
    identity: { aliases: [otherOwner] },
  });
  assert.equal(denied.reason, 'NOT_OWNER');

  const updated = await manager.updateBotNameForInstance({
    instanceId: 'community-instance-b',
    identity: { aliases: [otherOwner] },
    displayName: 'Tico da Outra Conta',
  });
  assert.equal(updated.ok, true);
  assert.equal(model.rows[0].botIdentity.displayName, null);
  assert.equal(model.rows[1].botIdentity.displayName, 'Tico da Outra Conta');

  const missingInstance = await manager.getBotIdentityForInstance({
    identity: { aliases: [otherOwner] },
  });
  assert.equal(missingInstance.reason, 'INSTANCE_REQUIRED');
});

test('a autenticação secundária exige correspondência exata com o número dedicado', async () => {
  const row = makeSubscription({
    dedicatedNumber: '+5511999999999',
    botIdentity: {
      displayName: 'Tico Comunidade',
      profileImageData: Buffer.from('image'),
    },
  });
  const { manager, model } = createManager([row]);
  const previousRole = process.env.TICO_INSTANCE_ROLE;
  process.env.TICO_INSTANCE_ROLE = 'secondary';
  const calls = [];
  const sock = {
    user: { id: '5511888888888:2@s.whatsapp.net' },
    async updateProfileName(name) { calls.push(['name', name]); },
    async updateProfilePicture(jid, image) { calls.push(['photo', jid, image]); },
  };

  try {
    const mismatch = await manager.applyIdentityToSocket(sock, { instanceId });
    assert.equal(mismatch.reason, 'NUMBER_MISMATCH');
    assert.equal(calls.length, 0);
    assert.equal(model.rows[0].dedicatedJid, null);

    sock.user = {
      id: '983746281@lid',
      pn: '5511999999999',
    };
    const applied = await manager.applyIdentityToSocket(sock, { instanceId });
    assert.equal(applied.ok, true);
    assert.deepEqual(applied.applied, { name: true, photo: true });
    assert.deepEqual(calls.map(call => call[0]), ['name', 'photo']);
    assert.equal(model.rows[0].dedicatedJid, '5511999999999@s.whatsapp.net');
  } finally {
    if (previousRole === undefined) delete process.env.TICO_INSTANCE_ROLE;
    else process.env.TICO_INSTANCE_ROLE = previousRole;
  }
});

test('não aplica identidade a partir do processo principal', async () => {
  const { manager } = createManager([makeSubscription({
    dedicatedNumber: '+5511999999999',
  })]);
  const previousRole = process.env.TICO_INSTANCE_ROLE;
  delete process.env.TICO_INSTANCE_ROLE;
  try {
    const result = await manager.applyIdentityToSocket({
      user: { id: '5511999999999@s.whatsapp.net' },
      updateProfileName() {},
      updateProfilePicture() {},
    }, { instanceId });
    assert.equal(result.reason, 'NOT_SECONDARY_INSTANCE');
  } finally {
    if (previousRole !== undefined) process.env.TICO_INSTANCE_ROLE = previousRole;
  }
});


test('erros ao atualizar nome ou foto não invalidam a autenticação do número correto', async () => {
  const row = makeSubscription({
    dedicatedNumber: '+5511999999999',
    botIdentity: { displayName: 'Tico Comunidade' },
  });
  const { manager } = createManager([row]);
  const previousRole = process.env.TICO_INSTANCE_ROLE;
  process.env.TICO_INSTANCE_ROLE = 'secondary';
  try {
    const result = await manager.applyIdentityToSocket({
      user: { id: '5511999999999@s.whatsapp.net' },
      async updateProfileName() { throw new Error('WhatsApp temporariamente indisponível'); },
      async updateProfilePicture() {},
    }, { instanceId });
    assert.equal(result.ok, true);
    assert.equal(result.applied.name, false);
    assert.equal(result.warnings[0].feature, 'name');
    assert.equal(result.warnings[0].message, 'WhatsApp temporariamente indisponível');
  } finally {
    if (previousRole === undefined) delete process.env.TICO_INSTANCE_ROLE;
    else process.env.TICO_INSTANCE_ROLE = previousRole;
  }
});

test('consulta da identidade também exige número dedicado já cadastrado', async () => {
  const { manager } = createManager([makeSubscription()]);
  const result = await manager.getBotIdentityForInstance({
    instanceId,
    identity: { aliases: [ownerJid] },
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'DEDICATED_NUMBER_REQUIRED');
});
