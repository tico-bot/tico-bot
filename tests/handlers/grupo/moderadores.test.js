'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { assertTituloCabecalhoContem } = require('../../helpers/cabecalho-cartao');
const GrupoConfig = require('../../../src/models/GrupoConfig');
const BotLog = require('../../../src/models/BotLog');
const {
  clearGroupMetadataCache,
} = require('../../../src/handlers/grupo/helpers');
const {
  invalidateGrupoConfigCache,
} = require('../../../src/services/tico-router/group-config-cache');
const {
  handlePromoverModerador,
  handleRebaixarModerador,
  handleModeradores,
} = require('../../../src/handlers/grupo/moderadores');

const GROUP = '120363222222222222@g.us';
const ADMIN = '5511888888888@s.whatsapp.net';
const OTHER_ADMIN = '5511777777777@s.whatsapp.net';
const MOD_PN = '5511999999999@s.whatsapp.net';
const MOD_LID = '123456789012345@lid';
const DEPARTED = '5511666666666@s.whatsapp.net';
const BOT = '5511555555555@s.whatsapp.net';

function makeHarness({
  sender = ADMIN,
  participants = [
    { id: ADMIN, admin: 'admin', notify: 'Admin' },
    { id: MOD_LID, pn: MOD_PN, admin: null, notify: 'Membro alvo' },
  ],
  text = '!promovermoderador @membro',
  target = MOD_LID,
  moderators = [],
} = {}) {
  const originalFindOne = GrupoConfig.findOne;
  const originalUpdateOne = GrupoConfig.updateOne;
  let config = moderators.length
    ? { idGrupo: GROUP, moderadores: [...moderators] }
    : null;
  const replies = [];
  const writes = [];

  GrupoConfig.findOne = () => ({
    lean: async () => config,
  });
  GrupoConfig.updateOne = async (filter, update, options) => {
    writes.push({ filter, update, options });
    const created = !config;
    if (!config) config = { idGrupo: filter.idGrupo, moderadores: [] };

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
      acknowledged: true,
      matchedCount: created ? 0 : 1,
      modifiedCount: 1,
      upsertedCount: created ? 1 : 0,
    };
  };

  clearGroupMetadataCache();
  invalidateGrupoConfigCache(GROUP);

  const sock = {
    async groupMetadata() {
      return { id: GROUP, participants };
    },
    async sendMessage(_jid, payload) {
      replies.push(payload);
      return { key: { id: 'reply' } };
    },
    getName(jid) {
      const participant = participants.find(item =>
        [item.id, item.pn, item.lid].filter(Boolean).includes(jid)
      );
      return participant?.notify || null;
    },
  };
  const msg = {
    key: { remoteJid: GROUP, participant: sender, id: 'message-1' },
    message: {},
  };
  const content = {
    extendedTextMessage: {
      text,
      contextInfo: { mentionedJid: target ? [target] : [] },
    },
  };

  return {
    sock,
    msg,
    content,
    replies,
    writes,
    getConfig: () => config,
    restore() {
      GrupoConfig.findOne = originalFindOne;
      GrupoConfig.updateOne = originalUpdateOne;
      clearGroupMetadataCache();
      invalidateGrupoConfigCache(GROUP);
    },
  };
}

test('administrador promove um membro e persiste os identificadores PN/LID', async () => {
  const h = makeHarness();
  try {
    await handlePromoverModerador(h.sock, h.msg, h.content, GROUP, BOT, {});

    assert.deepEqual(h.getConfig().moderadores, [MOD_LID, MOD_PN]);
    assert.equal(h.writes.length, 1);
    assert.equal(h.writes[0].options.upsert, true);
    assertTituloCabecalhoContem(h.replies.at(-1).text, /NOVO MODERADOR/u);
    assert.match(h.replies.at(-1).text, /Membro alvo/u);
  } finally {
    h.restore();
  }
});

test('não administrador não consegue conceder nem remover o cargo', async () => {
  const h = makeHarness({
    sender: MOD_PN,
    moderators: [MOD_PN, MOD_LID],
    text: '!rebaixarmoderador @membro',
  });
  try {
    await handleRebaixarModerador(h.sock, h.msg, h.content, GROUP, BOT, {});

    assert.deepEqual(h.getConfig().moderadores, [MOD_PN, MOD_LID]);
    assert.equal(h.writes.length, 0);
    assert.match(h.replies.at(-1).text, /Apenas admins/u);
  } finally {
    h.restore();
  }
});

test('não concede o cargo a outro administrador real do WhatsApp', async () => {
  const h = makeHarness({
    participants: [
      { id: ADMIN, admin: 'admin', notify: 'Admin' },
      { id: OTHER_ADMIN, admin: 'superadmin', notify: 'Outro admin' },
    ],
    target: OTHER_ADMIN,
  });
  try {
    await handlePromoverModerador(h.sock, h.msg, h.content, GROUP, BOT, {});

    assert.equal(h.getConfig(), null);
    assert.equal(h.writes.length, 0);
    assertTituloCabecalhoContem(h.replies.at(-1).text, /ADMINISTRADOR PROTEGIDO/u);
  } finally {
    h.restore();
  }
});

test('não concede o cargo quando PN/LID do alvo não identificam um único membro', async () => {
  const h = makeHarness({
    participants: [
      { id: ADMIN, admin: 'admin', notify: 'Admin' },
      { id: MOD_LID, pn: MOD_PN, admin: null, notify: 'Primeiro registo' },
      { id: MOD_PN, admin: null, notify: 'Segundo registo' },
    ],
    target: MOD_PN,
  });
  try {
    await handlePromoverModerador(h.sock, h.msg, h.content, GROUP, BOT, {});

    assert.equal(h.getConfig(), null);
    assert.equal(h.writes.length, 0);
    assertTituloCabecalhoContem(h.replies.at(-1).text, /ALVO NÃO CONFIRMADO/u);
  } finally {
    h.restore();
  }
});

test('administrador retira o cargo e remove os identificadores do mesmo participante', async () => {
  const h = makeHarness({
    text: '!rebaixarmoderador @membro',
    moderators: [MOD_PN, MOD_LID, DEPARTED],
  });
  try {
    await handleRebaixarModerador(h.sock, h.msg, h.content, GROUP, BOT, {});

    assert.deepEqual(h.getConfig().moderadores, [DEPARTED]);
    assert.equal(h.writes.length, 1);
    assertTituloCabecalhoContem(h.replies.at(-1).text, /CARGO REMOVIDO/u);
  } finally {
    h.restore();
  }
});

test('não promove quando o cargo existente só está ligado a um PN ambíguo', async () => {
  const sharedPn = '5511222233333@s.whatsapp.net';
  const otherLid = '123456789012346@lid';
  const h = makeHarness({
    participants: [
      { id: ADMIN, admin: 'admin', notify: 'Admin' },
      { id: MOD_LID, pn: sharedPn, admin: null, notify: 'Membro alvo' },
      { id: otherLid, pn: sharedPn, admin: null, notify: 'Outro membro' },
    ],
    moderators: [sharedPn],
  });

  try {
    await handlePromoverModerador(h.sock, h.msg, h.content, GROUP, BOT, {});
    assert.deepEqual(h.getConfig().moderadores, [sharedPn]);
    assert.equal(h.writes.length, 0);
    assertTituloCabecalhoContem(h.replies.at(-1).text, /IDENTIDADE AMBÍGUA/u);
  } finally {
    h.restore();
  }
});

test('administrador consegue limpar um cargo associado a PN ambíguo', async () => {
  const sharedPn = '5511222233333@s.whatsapp.net';
  const otherLid = '123456789012346@lid';
  const h = makeHarness({
    text: '!rebaixarmoderador @membro',
    participants: [
      { id: ADMIN, admin: 'admin', notify: 'Admin' },
      { id: MOD_LID, pn: sharedPn, admin: null, notify: 'Membro alvo' },
      { id: otherLid, pn: sharedPn, admin: null, notify: 'Outro membro' },
    ],
    moderators: [sharedPn],
  });

  try {
    await handleRebaixarModerador(h.sock, h.msg, h.content, GROUP, BOT, {});
    assert.deepEqual(h.getConfig().moderadores, []);
    assert.equal(h.writes.length, 1);
    assertTituloCabecalhoContem(h.replies.at(-1).text, /CARGO REMOVIDO/u);
  } finally {
    h.restore();
  }
});

test('concessão e revogação de cargo geram eventos de auditoria com actor e alvo', async () => {
  const h = makeHarness();
  const originalCreate = BotLog.create;
  const originalReadyState = BotLog.db.readyState;
  const writes = [];
  BotLog.db.readyState = 1;
  BotLog.create = async document => {
    writes.push(document);
    return document;
  };

  try {
    await handlePromoverModerador(h.sock, h.msg, h.content, GROUP, BOT, {});
    h.content.extendedTextMessage.text = '!rebaixarmoderador @membro';
    await handleRebaixarModerador(h.sock, h.msg, h.content, GROUP, BOT, {});

    assert.deepEqual(
      writes.map(document => document.auditoriaModerador.evento),
      ['cargo-concedido', 'cargo-removido']
    );
    assert.ok(writes.every(document => document.usuario === ADMIN));
    assert.ok(writes.every(document => document.grupo === GROUP));
    assert.ok(writes.every(document => document.auditoriaModerador.fase === 'execucao'));
    assert.ok(writes.every(document =>
      document.auditoriaModerador.alvosJids.includes(MOD_PN)
      && document.auditoriaModerador.alvosJids.includes(MOD_LID)
    ));
  } finally {
    BotLog.create = originalCreate;
    BotLog.db.readyState = originalReadyState;
    h.restore();
  }
});

test('lista somente moderadores que continuam presentes no grupo', async () => {
  const h = makeHarness({
    moderators: [MOD_PN, MOD_LID, DEPARTED],
  });
  try {
    await handleModeradores(h.sock, h.msg, GROUP, {});

    assertTituloCabecalhoContem(h.replies.at(-1).text, /MODERADORES DO GRUPO/u);
    assert.match(h.replies.at(-1).text, /Membro alvo/u);
    assert.doesNotMatch(h.replies.at(-1).text, /5511666666666/u);
  } finally {
    h.restore();
  }
});
