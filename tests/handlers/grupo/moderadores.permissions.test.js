'use strict';
const moderationMemory = require('../../helpers/group-moderation-store').install();

const test = require('node:test');
const assert = require('node:assert/strict');
const { assertTituloCabecalhoContem } = require('../../helpers/cabecalho-cartao');
const GrupoConfig = require('../../../src/models/GrupoConfig');
const BotLog = require('../../../src/models/BotLog');
const Usuario = require('../../../src/models/Usuario');
const LidMapping = require('../../../src/models/LidMapping');
const {
  handleBan,
  handleMute,
  handleMutados,
  handleDesmute,
  handleReportar,
  handleRemoverReporte,
  handleApagarMsg,
} = require('../../../src/handlers/grupo/moderacao');
const { handleFiltros } = require('../../../src/handlers/grupo/info');
const {
  getContentFilterDefinition,
  handleModerationFilterConfig,
} = require('../../../src/handlers/grupo/moderacao-filtros');
const {
  clearGroupMetadataCache,
  getMutedSet,
  clearMuted,
} = require('../../../src/handlers/grupo/helpers');
const {
  invalidateGrupoConfigCache,
} = require('../../../src/services/tico-router/group-config-cache');

const GROUP = '120363444444444444@g.us';
const MOD = '5511888888888@s.whatsapp.net';
const OTHER_MOD = '5511777777777@s.whatsapp.net';
const ADMIN = '5511666666666@s.whatsapp.net';
const MEMBER = '5511555555555@s.whatsapp.net';
const BOT = '5511444444444@s.whatsapp.net';

const originalFindOne = GrupoConfig.findOne;

function makeHarness({
  sender = MOD,
  target = MEMBER,
  text = '!mute @membro',
  moderators = [MOD, OTHER_MOD],
  participants = [
    { id: MOD, admin: null, notify: 'Moderador' },
    { id: OTHER_MOD, admin: null, notify: 'Outro moderador' },
    { id: ADMIN, admin: 'admin', notify: 'Administrador' },
    { id: MEMBER, admin: null, notify: 'Membro' },
    { id: BOT, admin: 'admin', notify: 'Tico' },
  ],
} = {}) {
  let config = { idGrupo: GROUP, moderadores: [...moderators] };
  const replies = [];
  const participantUpdates = [];
  const deletions = [];

  GrupoConfig.findOne = () => ({
    select() { return this; },
    lean: async () => config,
  });

  const sock = {
    getName(jid) {
      return participants.find(participant => participant.id === jid)?.notify || null;
    },
    async groupMetadata() {
      return { id: GROUP, participants };
    },
    async sendMessage(_jid, payload) {
      replies.push(payload);
      if (payload?.delete) deletions.push(payload.delete);
      return { key: { id: 'reply-' + replies.length } };
    },
    async groupParticipantsUpdate(jid, jids, action) {
      participantUpdates.push({ jid, jids, action });
      return jids.map(participant => ({ jid: participant, status: '200' }));
    },
  };

  const msg = {
    key: { remoteJid: GROUP, participant: sender, id: 'command-' + text },
    message: {},
  };
  const content = {
    extendedTextMessage: {
      text,
      contextInfo: {
        mentionedJid: target ? [target] : [],
      },
    },
  };

  clearGroupMetadataCache();
  invalidateGrupoConfigCache(GROUP);
  moderationMemory.docs.clear();

  return {
    sock,
    msg,
    content,
    replies,
    participantUpdates,
    deletions,
    getConfig: () => config,
    restore() {
      GrupoConfig.findOne = originalFindOne;
      clearGroupMetadataCache();
      invalidateGrupoConfigCache(GROUP);
      moderationMemory.docs.clear();
    },
  };
}

test('uso autorizado e tentativa de operação em massa são registados na auditoria', async () => {
  const originalCreate = BotLog.create;
  const originalReadyState = BotLog.db.readyState;
  const writes = [];
  BotLog.db.readyState = 1;
  BotLog.create = async document => {
    writes.push(document);
    return document;
  };

  const permitted = makeHarness();
  const denied = makeHarness({ text: '!mute @all', target: null });

  try {
    await handleMute(permitted.sock, permitted.msg, permitted.content, GROUP, BOT, {});
    await handleMute(denied.sock, denied.msg, denied.content, GROUP, BOT, {});

    assert.equal(writes.length, 3);
    assert.equal(writes[0].auditoriaModerador.fase, 'autorizacao');
    assert.equal(writes[0].auditoriaModerador.resultado, 'autorizada');
    assert.equal(writes[0].auditoriaModerador.atorJid, MOD);
    assert.deepEqual(writes[0].auditoriaModerador.alvosJids, [MEMBER]);
    assert.equal(writes[1].auditoriaModerador.fase, 'execucao');
    assert.equal(writes[1].auditoriaModerador.resultado, 'sucesso');
    assert.equal(writes[1].auditoriaModerador.comando, 'mute');
    assert.equal(writes[2].auditoriaModerador.fase, 'autorizacao');
    assert.equal(writes[2].auditoriaModerador.resultado, 'negada');
    assert.equal(writes[2].auditoriaModerador.operacao, 'mass');
    assert.equal(writes[2].tipo, 'warn');
    assert.match(denied.replies.at(-1).text.replace(/\r?\n┋\s+/gu, ' '), /Operações em massa continuam exclusivas/u);
  } finally {
    BotLog.create = originalCreate;
    BotLog.db.readyState = originalReadyState;
    permitted.restore();
    denied.restore();
  }
});

test('moderador pode silenciar e liberar individualmente um membro comum', async () => {
  const h = makeHarness();
  try {
    await handleMute(h.sock, h.msg, h.content, GROUP, BOT, {});
    assert.ok((await getMutedSet(GROUP)).has(MEMBER));

    h.content.extendedTextMessage.text = '!desmute @membro';
    await handleDesmute(h.sock, h.msg, h.content, GROUP, BOT, {});
    assert.equal((await getMutedSet(GROUP)).has(MEMBER), false);
    assertTituloCabecalhoContem(h.replies.at(-1).text, /PARTICIPANTE LIBERADO/u);
  } finally {
    h.restore();
  }
});

test('moderador não consegue silenciar administradores, outros moderadores ou a si próprio', async t => {
  for (const [label, target] of [
    ['administrador', ADMIN],
    ['outro moderador', OTHER_MOD],
    ['a si próprio', MOD],
  ]) {
    await t.test(label, async () => {
      const h = makeHarness({ target });
      try {
        await handleMute(h.sock, h.msg, h.content, GROUP, BOT, {});
        assert.equal((await getMutedSet(GROUP)).has(target), false);
        assert.match(h.replies.at(-1).text, /PROTEGIDO/u);
      } finally {
        h.restore();
      }
    });
  }
});

test('moderador não pode moderar um alvo cujo cargo depende de um PN duplicado', async () => {
  const sharedPn = '5511333333333@s.whatsapp.net';
  const targetLid = '123456789012345@lid';
  const otherLid = '123456789012346@lid';
  const h = makeHarness({
    text: '!mute @alvo',
    target: targetLid,
    moderators: [MOD, sharedPn],
    participants: [
      { id: MOD, admin: null, notify: 'Moderador' },
      { id: ADMIN, admin: 'admin', notify: 'Administrador' },
      { id: targetLid, pn: sharedPn, admin: null, notify: 'Alvo escolhido' },
      { id: otherLid, pn: sharedPn, admin: null, notify: 'Outro participante' },
    ],
  });

  try {
    await handleMute(h.sock, h.msg, h.content, GROUP, BOT, {});
    assert.equal((await getMutedSet(GROUP)).has(targetLid), false);
    assert.equal((await getMutedSet(GROUP)).has(sharedPn), false);
    assertTituloCabecalhoContem(h.replies.at(-1).text, /ALVO NÃO CONFIRMADO/u);
  } finally {
    h.restore();
  }
});

test('moderador não consegue desmutar administradores ou outros moderadores', async t => {
  for (const target of [ADMIN, OTHER_MOD]) {
    await t.test(target, async () => {
      const h = makeHarness({ target, text: '!desmute @membro' });
      try {
        await handleDesmute(h.sock, h.msg, h.content, GROUP, BOT, {});
        assert.equal((await getMutedSet(GROUP)).has(target), false);
        assert.match(h.replies.at(-1).text, /PROTEGIDO/u);
      } finally {
        h.restore();
      }
    });
  }
});

test('moderador pode banir individualmente um membro comum, mas não @all', async t => {
  await t.test('ban individual', async () => {
    const h = makeHarness({ text: '!ban @membro' });
    try {
      await handleBan(h.sock, h.msg, h.content, GROUP, BOT, {});
      assert.deepEqual(h.participantUpdates, [{
        jid: GROUP,
        jids: [MEMBER],
        action: 'remove',
      }]);
    } finally {
      h.restore();
    }
  });

  for (const [command, handler] of [
    ['!ban @all', (h) => handleBan(h.sock, h.msg, h.content, GROUP, BOT, {})],
    ['!mute @all', (h) => handleMute(h.sock, h.msg, h.content, GROUP, BOT, {})],
    ['!desmute @all', (h) => handleDesmute(h.sock, h.msg, h.content, GROUP, BOT, {})],
  ]) {
    await t.test(command, async () => {
      const h = makeHarness({ text: command, target: null });
      try {
        await handler(h);
        assert.deepEqual(h.participantUpdates, []);
        assert.equal((await getMutedSet(GROUP)).size, 0);
        assert.match(h.replies.at(-1).text, /Operações em massa.*exclusivas/su);
      } finally {
        h.restore();
      }
    });
  }
});

test('moderador não pode reportar nem retirar advertência de administradores ou moderadores', async t => {
  for (const [command, handler] of [
    ['!reportar', handleReportar],
    ['!rmreporte', handleRemoverReporte],
  ]) {
    for (const target of [ADMIN, OTHER_MOD]) {
      await t.test(command + ' ' + target, async () => {
        const h = makeHarness({ target, text: command + ' @membro' });
        try {
          await handler(h.sock, h.msg, h.content, GROUP, {}, BOT);
          assert.match(h.replies.at(-1).text, /PROTEGIDO/u);
          assert.equal(h.participantUpdates.length, 0);
        } finally {
          h.restore();
        }
      });
    }
  }
});

test('moderador só pode apagar mensagem citada de membro comum', async t => {
  await t.test('bloqueia mensagem de administrador ou moderador', async () => {
    const h = makeHarness({ text: '!delete', target: OTHER_MOD });
    h.content.extendedTextMessage.contextInfo = {
      stanzaId: 'quoted-1',
      participant: OTHER_MOD,
    };
    try {
      await handleApagarMsg(h.sock, h.msg, h.content, GROUP);
      assert.equal(h.deletions.length, 0);
      assertTituloCabecalhoContem(h.replies.at(-1).text, /MODERADOR PROTEGIDO/u);
    } finally {
      h.restore();
    }
  });

  await t.test('permite apagar mensagem citada de membro comum', async () => {
    const h = makeHarness({ text: '!delete', target: MEMBER });
    h.content.extendedTextMessage.contextInfo = {
      stanzaId: 'quoted-2',
      participant: MEMBER,
    };
    try {
      await handleApagarMsg(h.sock, h.msg, h.content, GROUP);
      assert.equal(h.deletions.length, 1);
      assert.equal(h.deletions[0].id, 'quoted-2');
    } finally {
      h.restore();
    }
  });
});

test('moderador pode consultar mutados e filtros, sem receber permissões de configuração', async t => {
  await t.test('mutados', async () => {
    const h = makeHarness({ text: '!mutados', target: null });
    try {
      await handleMutados(h.sock, h.msg, GROUP, {});
      assertTituloCabecalhoContem(h.replies.at(-1).text, /NINGUÉM ESTÁ MUTADO/u);
    } finally {
      h.restore();
    }
  });

  await t.test('filtros', async () => {
    const h = makeHarness({ text: '!filtros', target: null });
    try {
      await handleFiltros(h.sock, h.msg, GROUP);
      assert.match(h.replies.at(-1).text, /FILTROS/u);
    } finally {
      h.restore();
    }
  });
});

test('não moderador continua sem acesso aos comandos de moderação', async () => {
  const h = makeHarness({ sender: MEMBER, moderators: [], text: '!mute @membro' });
  try {
    await handleMute(h.sock, h.msg, h.content, GROUP, BOT, {});
    assert.equal((await getMutedSet(GROUP)).size, 0);
    assert.match(h.replies.at(-1).text, /Apenas administradores ou.*moderadores autorizados/su);
  } finally {
    h.restore();
  }
});


test('moderador não pode banir administradores nem outros moderadores', async t => {
  for (const target of [ADMIN, OTHER_MOD]) {
    await t.test(target, async () => {
      const h = makeHarness({ target, text: '!ban @membro' });
      try {
        await handleBan(h.sock, h.msg, h.content, GROUP, BOT, {});
        assert.deepEqual(h.participantUpdates, []);
        assert.match(h.replies.at(-1).text, /PROTEGIDO/u);
      } finally {
        h.restore();
      }
    });
  }
});

test('moderador não pode alterar a configuração dos filtros', async () => {
  const h = makeHarness({ text: '!antipalavra off', target: null });
  const originalUpdateOne = GrupoConfig.findOneAndUpdate;
  let writes = 0;
  GrupoConfig.findOneAndUpdate = async () => {
    writes += 1;
    return {};
  };
  try {
    const filter = getContentFilterDefinition('antipalavra');
    await handleModerationFilterConfig(h.sock, h.msg, h.content, GROUP, filter);
    assert.equal(writes, 0);
    assert.match(h.replies.at(-1).text, /Apenas admins/u);
  } finally {
    GrupoConfig.findOneAndUpdate = originalUpdateOne;
    h.restore();
  }
});


test('!delete valida o autor citado e ignora menções usadas para tentar contornar a proteção', async () => {
  const h = makeHarness({ text: '!delete @membro', target: MEMBER });
  h.content.extendedTextMessage.contextInfo = {
    stanzaId: 'quoted-admin-message',
    participant: ADMIN,
    mentionedJid: [MEMBER],
  };
  try {
    await handleApagarMsg(h.sock, h.msg, h.content, GROUP);
    assert.equal(h.deletions.length, 0);
    assertTituloCabecalhoContem(h.replies.at(-1).text, /ADMINISTRADOR PROTEGIDO/u);
  } finally {
    h.restore();
  }
});


test('moderador pode aplicar uma advertência a membro comum', async () => {
  const h = makeHarness({ text: '!reportar @membro', target: MEMBER });
  const originalFindOne = Usuario.findOne;
  const originalFindOneAndUpdate = Usuario.findOneAndUpdate;
  const originalLidFind = LidMapping.find;
  const groupKey = GROUP.replace(/\./gu, '_');

  LidMapping.find = () => ({ select() { return this; }, lean: async () => [] });
  Usuario.findOne = () => ({ lean: async () => null });
  Usuario.findOneAndUpdate = async () => ({
    warnings: { [groupKey]: 1 },
  });

  try {
    await handleReportar(h.sock, h.msg, h.content, GROUP, {}, BOT);
    assertTituloCabecalhoContem(h.replies.at(-1).text, /PRIMEIRA ADVERTÊNCIA/u);
    assert.match(h.replies.at(-1).text, /1\/3/u);
  } finally {
    Usuario.findOne = originalFindOne;
    Usuario.findOneAndUpdate = originalFindOneAndUpdate;
    LidMapping.find = originalLidFind;
    h.restore();
  }
});

test('moderador pode retirar apenas uma advertência por chamada', async () => {
  const h = makeHarness({ text: '!rmreporte @membro', target: MEMBER });
  const originalFindOne = Usuario.findOne;
  const originalUpdateOne = Usuario.updateOne;
  const originalLidFind = LidMapping.find;
  const groupKey = GROUP.replace(/\./gu, '_');
  const writes = [];

  LidMapping.find = () => ({ select() { return this; }, lean: async () => [] });
  Usuario.findOne = () => ({
    lean: async () => ({
      idWhatsApp: MEMBER,
      warnings: { [groupKey]: 2 },
    }),
  });
  Usuario.updateOne = async (...args) => {
    writes.push(args);
    return {};
  };

  try {
    await handleRemoverReporte(h.sock, h.msg, h.content, GROUP, {}, BOT);
    assert.equal(writes.length, 1);
    assert.deepEqual(writes[0][1], {
      $set: { [`warnings.${groupKey}`]: 1 },
    });
    assert.match(h.replies.at(-1).text, /1\/3/u);
  } finally {
    Usuario.findOne = originalFindOne;
    Usuario.updateOne = originalUpdateOne;
    LidMapping.find = originalLidFind;
    h.restore();
  }
});
