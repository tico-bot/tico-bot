'use strict';

const now = new Date('2026-12-18T12:00:00.000Z');
const ownerJid = '5511999999999@s.whatsapp.net';
const otherJid = '5511888888888@s.whatsapp.net';
const groupA = '120363000000000001@g.us';
const groupB = '120363000000000002@g.us';
const instanceA = 'community-instance-a';
const owner = { aliases: [ownerJid] };

function subscription(overrides = {}) {
  return {
    instanceId: instanceA,
    communityId: 'COM-AB12CD34',
    ownerJid,
    ownerAliases: [ownerJid],
    status: 'active',
    expiresAt: new Date('2027-01-18T12:00:00.000Z'),
    dedicatedNumber: '+5511999999999',
    groups: [{ groupId: groupA, groupName: 'Grupo A' }],
    ...overrides,
  };
}

function readPath(row, path) {
  return path.split('.').reduce((value, part) => value?.[part], row);
}

function matches(row, filter = {}) {
  if (!row) return false;
  for (const [key, expected] of Object.entries(filter)) {
    if (key === '$or') {
      if (!expected.some(option => matches(row, option))) return false;
      continue;
    }
    const actual = readPath(row, key);
    if (expected && typeof expected === 'object' && !(expected instanceof Date)) {
      if ('$in' in expected && !expected.$in.includes(actual)) return false;
      if ('$ne' in expected && actual === expected.$ne) return false;
      if ('$gt' in expected && !(new Date(actual).getTime() > new Date(expected.$gt).getTime())) return false;
      if ('$lte' in expected && !(new Date(actual).getTime() <= new Date(expected.$lte).getTime())) return false;
      if ('$exists' in expected && Boolean(actual !== undefined) !== expected.$exists) return false;
    } else if (actual instanceof Date || expected instanceof Date) {
      if (new Date(actual).getTime() !== new Date(expected).getTime()) return false;
    } else if (actual !== expected) {
      return false;
    }
  }
  return true;
}

function createFakeModel(seed = []) {
  const rows = seed.map(row => ({ ...row, weekdays: [...(row.weekdays || [])] }));

  function queryOne(filter) {
    return { lean: async () => rows.find(row => matches(row, filter)) || null };
  }

  function queryMany(filter) {
    const query = {
      sort() { return query; },
      lean: async () => rows.filter(row => matches(row, filter)),
    };
    return query;
  }

  return {
    rows,
    findOne: queryOne,
    find: queryMany,
    async create(value) {
      const duplicateSlot = value.activeSlot && rows.some(row =>
        row.instanceId === value.instanceId &&
        row.groupId === value.groupId &&
        row.activeSlot === value.activeSlot
      );
      if (duplicateSlot || rows.some(row => row.scheduleId === value.scheduleId)) {
        throw Object.assign(new Error('duplicate key'), { code: 11000 });
      }
      const row = {
        _id: 'schedule-' + (rows.length + 1),
        createdAt: now,
        updatedAt: now,
        lastOccurrenceKey: null,
        status: 'active',
        ...value,
      };
      rows.push(row);
      return row;
    },
    async findOneAndUpdate(filter, update) {
      const row = rows.find(item => matches(item, filter));
      if (!row) return null;
      if (update.$set?.activeSlot) {
        const duplicateSlot = rows.some(item => item !== row &&
          item.instanceId === row.instanceId && item.groupId === row.groupId &&
          item.activeSlot === update.$set.activeSlot);
        if (duplicateSlot) throw Object.assign(new Error('duplicate key'), { code: 11000 });
      }
      for (const [key, value] of Object.entries(update.$set || {})) {
        const parts = key.split('.');
        let target = row;
        while (parts.length > 1) {
          const part = parts.shift();
          target[part] ||= {};
          target = target[part];
        }
        target[parts[0]] = value;
      }
      for (const key of Object.keys(update.$unset || {})) delete row[key];
      row.updatedAt = new Date(row.updatedAt.getTime() + 1);
      return row;
    },
    async updateOne(filter, update) {
      const row = rows.find(item => matches(item, filter));
      if (!row) return { matchedCount: 0 };
      Object.assign(row, update.$set || {});
      return { matchedCount: 1 };
    },
  };
}

function createFixture({
  subscriptions = [subscription()],
  schedules = [],
  instanceId = instanceA,
  local = { iso: '2026-12-18', hora: 8, minuto: 30, diaSemana: 5 },
  maxSchedulesPerGroup = 10,
} = {}) {
  const Subscription = createFakeModel(subscriptions);
  const ScheduledMessage = createFakeModel(schedules);
  const calls = { connections: 0, subscriptionFactories: 0, scheduleFactories: 0, sends: [] };
  const manager = require('../../src/services/tico-vip-comunidade/mensagens-programadas')
    .createCommunityScheduledMessageManager({
      databaseManager: {
        async connect() {
          calls.connections += 1;
          return { name: 'secondary-mock' };
        },
      },
      instanceId,
      subscriptionModelFactory(connection) {
        calls.subscriptionFactories += 1;
        if (connection.name !== 'secondary-mock') throw new Error('conexão inesperada');
        return Subscription;
      },
      scheduledModelFactory(connection, requestedInstanceId) {
        calls.scheduleFactories += 1;
        if (connection.name !== 'secondary-mock' || requestedInstanceId !== instanceId) {
          throw new Error('modelo solicitado para outra instância');
        }
        return ScheduledMessage;
      },
      now: () => now,
      localTime: () => local,
      maxSchedulesPerGroup,
    });
  return { manager, Subscription, ScheduledMessage, calls };
}

module.exports = {
  now,
  ownerJid,
  otherJid,
  groupA,
  groupB,
  instanceA,
  owner,
  subscription,
  createFixture,
};
