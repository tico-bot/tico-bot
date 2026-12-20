'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyMessageTypes } = require('../../../src/utils/message-content');
const {
  obterViolacoesConteudo,
  processContentModerationMessage,
} = require('../../../src/services/tico-security/message-filter-moderation');
const group = '120363000000000088@g.us';
const participant = '5511888888888@s.whatsapp.net';
test('detecta catálogo e mídia em cabeçalhos interativos sem confundir foto do produto com imagem avulsa', () => {
  const catalog = classifyMessageTypes({
    interactiveMessage: {
      shopStorefrontMessage: {},
      header: {
        productMessage: {
          product: { productImage: { mimetype: 'image/jpeg' } },
        },
      },
    },
  });
  assert.equal(catalog.has('catalog'), true);
  assert.equal(catalog.has('image'), false);

  const interactiveMedia = classifyMessageTypes({
    interactiveMessage: {
      header: {
        videoMessage: { mimetype: 'video/mp4' },
        documentMessage: { mimetype: 'application/pdf', fileName: 'regra.pdf' },
        locationMessage: { degreesLatitude: -15, degreesLongitude: -56 },
      },
    },
  });
  for (const category of ['video', 'document', 'location']) {
    assert.equal(interactiveMedia.has(category), true);
  }
});

test('Anti-Status detecta publicação de grupo marcada pelo WhatsApp e ignora aviso de menção e reação', () => {
  const cfg = {
    antiStatusGrupoAtivo: true,
    antiStatusGrupoMode: 'del',
    antiVideoAtivo: true,
    antiVideoMode: 'adv',
  };

  const status = {
    key: { remoteJid: group, participant },
    isGroupStatus: true,
    message: { videoMessage: {} },
  };
  const violations = obterViolacoesConteudo(cfg, status.message, status);
  assert.deepEqual(violations.map(item => item.command).sort(), ['antistatus', 'antivideo']);

  const envelopedStatus = {
    key: { remoteJid: group, participant, id: 'enveloped-status' },
    message: {
      ephemeralMessage: {
        message: {
          groupStatusMessageV2: {
            message: { imageMessage: {} },
          },
        },
      },
    },
  };
  assert.deepEqual(
    obterViolacoesConteudo(cfg, envelopedStatus.message, envelopedStatus)
      .map(item => item.command),
    ['antistatus'],
  );

  const mentionNotice = {
    key: { remoteJid: group, participant },
    isGroupStatus: true,
    message: {
      groupStatusMentionMessage: {
        message: { protocolMessage: { type: 25 } },
      },
    },
  };
  assert.deepEqual(obterViolacoesConteudo(cfg, mentionNotice.message, mentionNotice), []);

  const reaction = {
    key: { remoteJid: group, participant },
    isGroupStatus: true,
    message: { reactionMessage: { text: '❤️' } },
  };
  assert.deepEqual(obterViolacoesConteudo(cfg, reaction.message, reaction), []);

  const wrappedReaction = {
    key: { remoteJid: group, participant },
    isGroupStatus: true,
    message: {
      groupStatusMessageV2: {
        message: { reactionMessage: { text: '❤️' } },
      },
    },
  };
  assert.deepEqual(obterViolacoesConteudo(cfg, wrappedReaction.message, wrappedReaction), []);
});

test('Anti-Status só considera publicações identificadas no grupo de origem', () => {
  const cfg = {
    antiStatusGrupoAtivo: true,
    antiStatusGrupoMode: 'del',
  };
  const ownGroupStatus = {
    key: { remoteJid: group, participant },
    statusKind: 'group',
    message: { imageMessage: {} },
  };
  const otherGroupStatus = {
    key: { remoteJid: '120363000000000099@g.us', participant },
    statusKind: 'group',
    message: { imageMessage: {} },
  };
  const ordinaryGroupMedia = {
    key: { remoteJid: group, participant },
    message: { imageMessage: {} },
  };

  assert.deepEqual(
    obterViolacoesConteudo(cfg, ownGroupStatus.message, ownGroupStatus, { groupJid: group })
      .map(item => item.command),
    ['antistatus'],
  );
  assert.deepEqual(
    obterViolacoesConteudo(cfg, otherGroupStatus.message, otherGroupStatus, { groupJid: group }),
    [],
  );
  assert.deepEqual(
    obterViolacoesConteudo(cfg, ordinaryGroupMedia.message, ordinaryGroupMedia, { groupJid: group }),
    [],
  );
});

test('Anti-Status usa a exclusão de Status de grupo e combina filtros sem duplicar ações', async () => {
  const calls = [];
  const msg = {
    key: { remoteJid: group, participant, id: 'status-video-1' },
    isGroupStatus: true,
    message: { videoMessage: {} },
  };
  const sock = {
    async sendMessage(jid, payload, options) {
      calls.push({ type: payload?.delete ? 'delete' : 'message', jid, options });
      return {};
    },
  };
  const common = {
    sock,
    jid: group,
    senderJid: participant,
    cfgGrupo: {
      antiStatusGrupoAtivo: true,
      antiStatusGrupoMode: 'del',
      antiVideoAtivo: true,
      antiVideoMode: 'del',
    },
    isAdmin: async () => false,
    getVerifiedGroupParticipant: async () => ({ id: participant }),
  };

  assert.equal(await processContentModerationMessage({
    ...common, msg, content: msg.message,
  }), true);
  assert.deepEqual(calls, [{
    type: 'delete', jid: group, options: { groupStatus: true },
  }]);

  const otherGroupStatus = {
    key: { remoteJid: '120363000000000099@g.us', participant, id: 'status-other-group' },
    isGroupStatus: true,
    message: { imageMessage: {} },
  };
  assert.equal(await processContentModerationMessage({
    ...common,
    msg: otherGroupStatus,
    content: otherGroupStatus.message,
    cfgGrupo: { antiStatusGrupoAtivo: true, antiStatusGrupoMode: 'del' },
  }), false);

  const ordinaryMedia = {
    key: { remoteJid: group, participant, id: 'ordinary-image' },
    message: { imageMessage: {} },
  };
  assert.equal(await processContentModerationMessage({
    ...common,
    msg: ordinaryMedia,
    content: ordinaryMedia.message,
    cfgGrupo: { antiStatusGrupoAtivo: true, antiStatusGrupoMode: 'del' },
  }), false);
  const adminStatus = {
    key: { remoteJid: group, participant, id: 'admin-status' },
    isGroupStatus: true,
    message: { videoMessage: {} },
  };
  assert.equal(await processContentModerationMessage({
    ...common,
    msg: adminStatus,
    content: adminStatus.message,
    isAdmin: async () => true,
  }), false);

  const personalStatus = {
    key: { remoteJid: 'status@broadcast', participant, id: 'personal-status' },
    statusKind: 'personal',
    message: { imageMessage: {} },
  };
  assert.equal(await processContentModerationMessage({
    ...common,
    jid: 'status@broadcast',
    msg: personalStatus,
    content: personalStatus.message,
  }), false);
  assert.equal(calls.length, 1);
});

test('mídia em comando continua bloqueada e a palavra do próprio comando não aciona Anti-Palavrão', () => {
  const cfg = {
    antiVideoAtivo: true,
    antiVideoMode: 'del',
    antiPalavraAtivo: true,
    antiPalavraMode: 'adv',
    antiPalavrasProibidas: ['palavrao'],
  };
  const msg = {
    key: { remoteJid: group, participant },
    message: { videoMessage: { caption: '!comando palavrao' } },
  };

  const violations = obterViolacoesConteudo(cfg, msg.message, msg, { isCommand: true });
  assert.deepEqual(violations.map(item => item.command), ['antivideo']);
});


test('Anti-Contato também identifica cartões vCard enviados como documento', () => {
  const categories = classifyMessageTypes({
    documentMessage: {
      mimetype: 'text/vcard',
      fileName: 'contato.vcf',
    },
  });
  assert.equal(categories.has('document'), true);
  assert.equal(categories.has('contact'), true);
});
