'use strict';
require('../helpers/group-moderation-store').install();

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createGroupModeratorService,
  normalizeModeratorJids,
} = require('../../src/services/tico-group-moderators');
const { getParticipantJids } = require('../../src/utils/identity');

const GROUP = '120363111111111111@g.us';
const ADMIN = '5511888888888@s.whatsapp.net';
const MOD_PN = '5511999999999@s.whatsapp.net';
const MOD_LID = '123456789012345@lid';
const OTHER = '5511777777777@s.whatsapp.net';

function makeHarness({ participants = [], moderators = [], admin = false, adminCheck = null } = {}) {
  let config = moderators.length ? { idGrupo: GROUP, moderadores: [...moderators] } : null;
  const invalidations = [];
  const writes = [];

  const service = createGroupModeratorService({
    GrupoConfig: {
      async updateOne(filter, update, options) {
        writes.push({ filter, update, options });
        const wasCreated = !config;
        if (!config) config = { idGrupo: filter.idGrupo, moderadores: [] };
        const before = JSON.stringify(config.moderadores);

        if (update.$addToSet?.moderadores?.$each) {
          for (const identifier of update.$addToSet.moderadores.$each) {
            if (!config.moderadores.includes(identifier)) config.moderadores.push(identifier);
          }
        }
        if (update.$pull?.moderadores?.$in) {
          const removals = new Set(update.$pull.moderadores.$in);
          config.moderadores = config.moderadores.filter(identifier => !removals.has(identifier));
        }
        return {
          modifiedCount: wasCreated || before !== JSON.stringify(config.moderadores) ? 1 : 0,
          upsertedCount: wasCreated ? 1 : 0,
        };
      },
    },
    getCachedGrupoConfig: async () => config,
    invalidateGrupoConfigCache: groupJid => invalidations.push(groupJid),
    getGroupMetadataCached: async () => ({ participants }),
    getVerifiedGroupParticipant: async (_sock, groupJid, userJid, alternateJids = []) => {
      if (groupJid !== GROUP) return null;
      const candidates = new Set(normalizeModeratorJids([userJid, ...alternateJids]));
      const matches = participants.filter(participant =>
        getParticipantJids(participant).some(identifier => candidates.has(identifier))
      );
      return matches.length === 1 ? matches[0] : null;
    },
    getParticipantJids,
    isAdmin: adminCheck || (async () => admin),
  });

  return {
    service,
    invalidations,
    writes,
    getConfig: () => config,
  };
}

test('normaliza identificadores PN/LID e mantém os domínios distintos', () => {
  assert.deepEqual(
    normalizeModeratorJids([
      '5511999999999:4@s.whatsapp.net',
      MOD_PN,
      MOD_LID,
      '5511999999999@lid',
      null,
    ]),
    [MOD_PN, MOD_LID, '5511999999999@lid'],
  );
});

test('concede e retira o cargo persistindo todos os identificadores PN/LID validados', async () => {
  const h = makeHarness();

  const added = await h.service.addModeratorIdentities(GROUP, [MOD_PN, MOD_LID, MOD_PN]);
  assert.deepEqual(added.identifiers, [MOD_PN, MOD_LID]);
  assert.deepEqual(h.getConfig().moderadores, [MOD_PN, MOD_LID]);
  assert.equal(h.invalidations.length, 1);
  assert.equal(h.invalidations[0], GROUP);

  const removed = await h.service.removeModeratorIdentities(GROUP, [MOD_PN, MOD_LID]);
  assert.equal(removed.changed, true);
  assert.deepEqual(h.getConfig().moderadores, []);
  assert.equal(h.invalidations.length, 2);
  assert.equal(h.writes[0].options.upsert, true);
  assert.ok(h.writes[0].update.$addToSet.moderadores.$each.includes(MOD_PN));
});

test('reconhece moderador por PN ou LID quando ambos pertencem ao mesmo participante', async () => {
  const participant = { id: MOD_LID, pn: MOD_PN, admin: null };
  const h = makeHarness({
    participants: [participant],
    moderators: [MOD_PN, MOD_LID],
  });

  assert.equal(await h.service.isTicoModerator({}, GROUP, MOD_PN), true);
  assert.equal(await h.service.isTicoModerator({}, GROUP, MOD_LID), true);
  assert.equal(
    await h.service.isTicoModerator({}, GROUP, '5511999999999@lid'),
    false,
    'um LID diferente não herda a permissão apenas por possuir os mesmos dígitos',
  );
});

test('falha fechada quando os identificadores apontam para mais de um participante', async () => {
  const h = makeHarness({
    participants: [
      { id: MOD_LID, admin: null },
      { id: MOD_PN, admin: null },
    ],
    moderators: [MOD_PN, MOD_LID],
  });

  assert.equal(await h.service.isTicoModerator({}, GROUP, MOD_LID, [MOD_PN]), false);
});

test('um PN duplicado não transfere cargo entre participantes com LIDs distintos', async () => {
  const otherLid = '123456789012346@lid';
  const first = { id: MOD_LID, pn: MOD_PN, admin: null };
  const second = { id: otherLid, pn: MOD_PN, admin: null };
  const h = makeHarness({
    participants: [first, second],
    moderators: [MOD_PN],
  });

  assert.equal(
    await h.service.isTicoModerator({}, GROUP, MOD_LID),
    false,
    'o PN partilhado é ambíguo e não deve conceder o cargo ao primeiro LID'
  );
  assert.equal(
    await h.service.isTicoModerator({}, GROUP, otherLid),
    false,
    'o mesmo PN ambíguo não deve conceder o cargo ao segundo LID'
  );
  assert.equal(
    await h.service.hasGroupCommandPermission({
      sock: {},
      groupJid: GROUP,
      userJid: MOD_LID,
      command: 'mute',
      operation: 'individual',
    }),
    false,
    'o PN ambíguo também não pode autorizar comandos para o primeiro LID'
  );

  const explicitlyAssigned = makeHarness({
    participants: [first, second],
    moderators: [MOD_PN, MOD_LID],
  });
  assert.equal(
    await explicitlyAssigned.service.isTicoModerator({}, GROUP, MOD_LID),
    true,
    'um LID único, guardado separadamente, continua a confirmar o cargo do primeiro participante'
  );
  assert.equal(
    await explicitlyAssigned.service.isTicoModerator({}, GROUP, otherLid),
    false,
    'o segundo LID não herda o cargo através do PN partilhado'
  );
});

test('só permite operações e comandos expressamente listados para moderadores', () => {
  const h = makeHarness();

  assert.equal(h.service.isModeratorCommandAllowed('!ban', 'individual'), true);
  assert.equal(h.service.isModeratorCommandAllowed('mute', 'mass'), false);
  assert.equal(h.service.isModeratorCommandAllowed('desmute', 'individual'), true);
  assert.equal(h.service.isModeratorCommandAllowed('mutados', 'read'), true);
  assert.equal(h.service.isModeratorCommandAllowed('reportar', 'individual'), true);
  assert.equal(h.service.isModeratorCommandAllowed('rmreporte', 'mass'), false);
  assert.equal(h.service.isModeratorCommandAllowed('delete', 'quoted'), true);
  assert.equal(h.service.isModeratorCommandAllowed('filtros', 'read'), true);
  assert.equal(h.service.isModeratorCommandAllowed('antilink', 'read'), false);

  assert.equal(h.service.isModeratorCommandAllowed('!rmfig', 'individual'), true);
  assert.equal(h.service.isModeratorCommandAllowed('permfig', 'individual'), true);
  assert.equal(h.service.isModeratorCommandAllowed('figbanidas', 'read'), true);
  assert.equal(h.service.isModeratorCommandAllowed('fig', 'manage'), true);
  assert.equal(h.service.isModeratorCommandAllowed('figadv', 'manage'), true);
  assert.equal(h.service.isModeratorCommandAllowed('figban', 'manage'), true);
  assert.equal(h.service.isModeratorCommandAllowed('rmfig', 'mass'), false);
  assert.equal(h.service.isModeratorCommandAllowed('permfig', 'manage'), false);
  assert.equal(h.service.isModeratorCommandAllowed('figbanidas', 'manage'), false);
});

test('autoriza apenas comandos e escopos permitidos; administradores reais mantêm acesso integral', async () => {
  const h = makeHarness({
    participants: [{ id: MOD_LID, pn: MOD_PN, admin: null }],
    moderators: [MOD_PN, MOD_LID],
  });

  const base = {
    sock: {},
    groupJid: GROUP,
    userJid: MOD_LID,
    alternateJids: [MOD_PN],
  };

  assert.equal(await h.service.hasGroupCommandPermission({
    ...base, command: 'mute', operation: 'individual',
  }), true);
  assert.equal(await h.service.hasGroupCommandPermission({
    ...base, command: 'mute', operation: 'mass',
  }), false);
  assert.equal(await h.service.hasGroupCommandPermission({
    ...base, command: 'antilink', operation: 'read',
  }), false);

  const adminHarness = makeHarness({ admin: true });
  assert.equal(await adminHarness.service.hasGroupCommandPermission({
    ...base, command: 'antilink', operation: 'configure',
  }), true);
});

test('status de autorização força metadata actual e separa administrador de moderador', async () => {
  const calls = [];
  const h = makeHarness({
    adminCheck: async (...args) => {
      calls.push(args[4]);
      return true;
    },
  });

  const status = await h.service.getGroupCommandPermissionStatus({
    sock: {},
    groupJid: GROUP,
    userJid: ADMIN,
    command: 'antilink',
    operation: 'configure',
  });

  assert.equal(status.allowed, true);
  assert.equal(status.isAdmin, true);
  assert.equal(status.isModerator, false);
  assert.deepEqual(calls, [{ forceRefresh: true }]);
});

test('lista apenas moderadores que correspondem univocamente a membros actuais', async () => {
  const active = { id: MOD_LID, pn: MOD_PN, notify: 'Moderador activo' };
  const duplicated = { id: OTHER, pn: MOD_PN, notify: 'Identidade contraditória' };
  const h = makeHarness({
    participants: [active, duplicated],
    moderators: [MOD_LID, MOD_PN],
  });

  // O PN aparece em dois registos; o LID ainda identifica unicamente o primeiro.
  const listed = await h.service.listActiveGroupModerators({}, GROUP);
  assert.deepEqual(listed, [active]);
});

test('concessões concorrentes do mesmo cargo são idempotentes', async () => {
  const h = makeHarness();

  const results = await Promise.all([
    h.service.addModeratorIdentities(GROUP, [MOD_PN, MOD_LID]),
    h.service.addModeratorIdentities(GROUP, [MOD_PN, MOD_LID]),
  ]);

  assert.equal(results.filter(result => result.changed).length, 1);
  assert.deepEqual(h.getConfig().moderadores, [MOD_PN, MOD_LID]);
});

test('concessão recupera corrida de upsert por chave única do grupo', async () => {
  const calls = [];
  const invalidations = [];
  const service = createGroupModeratorService({
    GrupoConfig: {
      async updateOne(filter, update, options) {
        calls.push({ filter, update, options });
        if (options?.upsert) {
          const error = new Error('E11000 duplicate key idGrupo');
          error.code = 11000;
          error.keyPattern = { idGrupo: 1 };
          throw error;
        }
        return { modifiedCount: 1, upsertedCount: 0 };
      },
    },
    getCachedGrupoConfig: async () => null,
    invalidateGrupoConfigCache: groupJid => invalidations.push(groupJid),
  });

  const result = await service.addModeratorIdentities(GROUP, [MOD_PN, MOD_LID]);

  assert.equal(result.changed, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].options.upsert, true);
  assert.equal(calls[1].options.upsert, undefined);
  assert.deepEqual(calls[1].update.$addToSet.moderadores.$each, [MOD_PN, MOD_LID]);
  assert.deepEqual(invalidations, [GROUP]);
});

test('revogações concorrentes do mesmo cargo não recriam nem duplicam identificadores', async () => {
  const h = makeHarness({ moderators: [MOD_PN, MOD_LID] });

  const results = await Promise.all([
    h.service.removeModeratorIdentities(GROUP, [MOD_PN, MOD_LID]),
    h.service.removeModeratorIdentities(GROUP, [MOD_PN, MOD_LID]),
  ]);

  assert.equal(results.filter(result => result.changed).length, 1);
  assert.deepEqual(h.getConfig().moderadores, []);
});

test('falha de MongoDB nega permissões de moderador sem impedir o fluxo de administrador', async () => {
  const service = createGroupModeratorService({
    GrupoConfig: {
      async updateOne() { throw new Error('Mongo indisponível'); },
    },
    getCachedGrupoConfig: async () => { throw new Error('Mongo indisponível'); },
    invalidateGrupoConfigCache() {},
    getGroupMetadataCached: async () => ({
      participants: [{ id: MOD_PN, admin: null }],
    }),
    getVerifiedGroupParticipant: async () => ({ id: MOD_PN }),
    getParticipantJids,
    isAdmin: async () => false,
  });

  assert.equal(await service.hasGroupCommandPermission({
    sock: {},
    groupJid: GROUP,
    userJid: MOD_PN,
    command: 'mute',
    operation: 'individual',
  }), false);

  const adminService = createGroupModeratorService({
    getCachedGrupoConfig: async () => { throw new Error('Mongo indisponível'); },
    getGroupMetadataCached: async () => { throw new Error('metadata indisponível'); },
    getVerifiedGroupParticipant: async () => null,
    isAdmin: async (_sock, _group, _user, _aliases, options) =>
      options?.forceRefresh === true,
  });

  assert.equal(await adminService.hasGroupCommandPermission({
    sock: {},
    groupJid: GROUP,
    userJid: ADMIN,
    command: 'antilink',
    operation: 'configure',
  }), true);
});

test('rejeita gravação sem identificadores de participante válidos', async () => {
  const h = makeHarness();
  await assert.rejects(
    h.service.addModeratorIdentities(GROUP, ['not-a-jid', '120363111111111111@g.us']),
    /identificadores PN\/LID válidos/,
  );
});
