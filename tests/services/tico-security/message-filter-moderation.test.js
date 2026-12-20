'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyMessageTypes } = require('../../../src/utils/message-content');
const {
  normalizarPalavraProibida,
  correspondePalavraProibida,
  obterViolacoesConteudo,
  combinarConsequencias,
  processContentModerationMessage,
} = require('../../../src/services/tico-security/message-filter-moderation');

const group = '120363000000000088@g.us';
const participant = '5511888888888@s.whatsapp.net';

test('classifica conteúdo depois de vários envelopes e preserva o marcador de Status', () => {
  const message = {
    ephemeralMessage: {
      message: {
        groupStatusMessage: {
          message: {
            videoMessage: { caption: 'Status do grupo' },
          },
        },
      },
    },
  };

  const categories = classifyMessageTypes(message);
  assert.equal(categories.has('status'), true);
  assert.equal(categories.has('video'), true);
});

test('classifica os tipos de mídia e catálogos previstos', () => {
  const types = classifyMessageTypes({
    imageMessage: {},
    audioMessage: {},
    documentMessage: {},
    contactsArrayMessage: {},
    liveLocationMessage: {},
    productMessage: {},
    stickerMessage: {},
  });

  for (const category of ['image', 'audio', 'document', 'contact', 'location', 'catalog', 'sticker']) {
    assert.equal(types.has(category), true, 'deve classificar ' + category);
  }
});

test('figurinhas com áudio são permitidas pelo Anti-Áudio e continuam sujeitas ao Anti-Figurinha', () => {
  const stickerWithAudio = {
    stickerMessage: {
      stickerAudio: true,
      sound: { mimetype: 'audio/ogg' },
    },
  };

  const categories = classifyMessageTypes(stickerWithAudio);
  assert.equal(categories.has('sticker'), true);
  assert.equal(categories.has('audio'), false);

  const audioOnlyConfig = {
    antiAudioAtivo: true,
    antiAudioMode: 'del',
  };
  assert.deepEqual(obterViolacoesConteudo(audioOnlyConfig, stickerWithAudio), []);

  const bothFiltersConfig = {
    ...audioOnlyConfig,
    antiStickerAtivo: true,
    antiStickerMode: 'del',
  };
  assert.deepEqual(
    obterViolacoesConteudo(bothFiltersConfig, stickerWithAudio).map(item => item.command),
    ['antisticker']
  );
});

test('normaliza acentos, caracteres alternativos e pontuação para o Anti-Palavrão', () => {
  assert.equal(normalizarPalavraProibida('PÁLAVRÃO'), 'palavrao');
  assert.equal(correspondePalavraProibida('Você escreveu p.a.l.a.v.r.a.o!', ['palavrao']), 'palavrao');
  assert.equal(correspondePalavraProibida('P4L4VRÃO', ['palavrao']), 'palavrao');
  assert.equal(correspondePalavraProibida('O assunto foi discutido', ['puta']), null);
});

test('só ativa violações cujos filtros estão ligados no grupo', () => {
  const violations = obterViolacoesConteudo({
    antiVideoAtivo: true,
    antiVideoMode: 'del',
    antiImgAtivo: false,
    antiPalavraAtivo: true,
    antiPalavrasProibidas: ['palavrao'],
    antiPalavraMode: 'adv',
  }, {
    videoMessage: { caption: 'palavrão' },
  });

  assert.deepEqual(violations.map(item => item.command).sort(), ['antipalavra', 'antivideo']);
});

test('combina ações de filtros sem duplicar consequências e dá prioridade ao banimento', () => {
  assert.equal(combinarConsequencias([{ mode: 'del' }, { mode: 'adv' }]), 'adv_del');
  assert.equal(combinarConsequencias([{ mode: 'adv' }, { mode: 'adv_del' }]), 'adv_del');
  assert.equal(combinarConsequencias([{ mode: 'ban' }, { mode: 'adv_del' }]), 'ban');
  assert.equal(combinarConsequencias([{ mode: 'del' }, { mode: 'del' }]), 'del');
});

test('uma mensagem que viola Anti-Vídeo e Anti-Palavrão recebe uma única ação combinada', async () => {
  const calls = [];
  const msg = {
    key: { remoteJid: group, participant, id: 'combined-1' },
    message: { videoMessage: { caption: 'palavrão' } },
  };
  const sock = {
    async sendMessage(_jid, payload) {
      calls.push(payload?.delete ? 'delete' : 'message');
      return {};
    },
    async groupParticipantsUpdate() {
      calls.push('remove');
      return [];
    },
  };

  const handled = await processContentModerationMessage({
    sock,
    msg,
    content: msg.message,
    jid: group,
    senderJid: participant,
    cfgGrupo: {
      antiVideoAtivo: true,
      antiVideoMode: 'del',
      antiPalavraAtivo: true,
      antiPalavraMode: 'adv',
      antiPalavrasProibidas: ['palavrao'],
    },
    isAdmin: async () => false,
    getVerifiedGroupParticipant: async () => ({ id: participant, notify: 'Membro' }),
    resolveDisplayName: async () => 'Membro',
  });

  assert.equal(handled, true);
  assert.deepEqual(calls, ['delete', 'message']);
});

test('comando textual é ignorado, mas mídia anexada a comando continua sendo moderada; admin é isento', async () => {
  const calls = [];
  const sock = {
    async sendMessage(_jid, payload) {
      calls.push(payload?.delete ? 'delete' : 'message');
    },
  };
  const common = {
    sock,
    jid: group,
    senderJid: participant,
    cfgGrupo: { antiVideoAtivo: true, antiVideoMode: 'del' },
    isAdmin: async () => false,
    getVerifiedGroupParticipant: async () => ({ id: participant }),
  };
  const textCommand = {
    key: { remoteJid: group, participant, id: 'skip-text-command' },
    message: { conversation: '!ping' },
  };
  const mediaCommand = {
    key: { remoteJid: group, participant, id: 'moderate-media-command' },
    message: { videoMessage: { caption: '!s' } },
  };

  assert.equal(await processContentModerationMessage({
    ...common, msg: textCommand, content: textCommand.message, isCommand: true,
  }), false);
  assert.equal(await processContentModerationMessage({
    ...common, msg: mediaCommand, content: mediaCommand.message, isCommand: true,
  }), true);
  assert.deepEqual(calls, ['delete']);

  assert.equal(await processContentModerationMessage({
    ...common,
    msg: mediaCommand,
    content: mediaCommand.message,
    isAdmin: async () => true,
  }), false);
  assert.deepEqual(calls, ['delete']);
});

const antiFlood = require('../../../src/services/tico-security').antiFlood;

test('lista restrições Anti-Flood ativas sem incrementar tentativas', () => {
  const groupId = '120363000000000055@g.us';
  const userId = '5511555555555@s.whatsapp.net';
  antiFlood.limparGrupo(groupId);
  assert.equal(antiFlood.registrarViolacao(groupId, userId, [], 1_000).acao, 'aviso');
  assert.equal(antiFlood.registrarViolacao(groupId, userId, [], 2_000).acao, 'restricao');

  const listed = antiFlood.listarRestricoesAtivas(groupId, 2_000);
  assert.equal(listed.length, 1);
  assert.equal(listed[0].userJid, userId);
  assert.equal(listed[0].remainingMs, antiFlood.DURACAO_RESTRICAO_MS);
  assert.equal(listed[0].attempts, 0);

  assert.equal(antiFlood.listarRestricoesAtivas(groupId, 62_000).length, 0);
  antiFlood.limparGrupo(groupId);
});


test('detecta leetspeak, pontuação fragmentada, caracteres invisíveis e homoglifos', () => {
  for (const text of [
    'p.a.l.a.v.r.a.o',
    'p4l4vr4o',
    'p\u200Ba\u200Bl\u200Ba\u200Bv\u200Br\u200Ba\u200Bo',
    'pаlаvrаo',
    'pαlαvrαo',
  ]) {
    assert.equal(correspondePalavraProibida(text, ['palavrao']), 'palavrao', text);
  }
  assert.equal(correspondePalavraProibida('disputa saudável', ['puta']), null,
    'não deve bloquear uma palavra comum apenas por conter as mesmas letras');
});

test('reconhece vídeo PTV, figurinha Lottie e envelopes de spoiler', () => {
  const video = classifyMessageTypes({
    spoilerMessage: {
      message: {
        ephemeralMessage: {
          message: { ptvMessage: { mimetype: 'video/mp4' } },
        },
      },
    },
  });
  assert.equal(video.has('video'), true);

  const sticker = classifyMessageTypes({
    lottieStickerMessage: {
      message: { stickerMessage: { isAnimated: true } },
    },
  });
  assert.equal(sticker.has('sticker'), true);
});

test('identifica documentos disfarçados por MIME ou extensão como mídia e documento', () => {
  const categories = classifyMessageTypes({
    documentMessage: {
      mimetype: 'application/octet-stream',
      fileName: 'video-reenviado.mp4',
    },
  });
  assert.equal(categories.has('document'), true);
  assert.equal(categories.has('video'), true);

  const audio = classifyMessageTypes({
    documentMessage: {
      mimetype: 'audio/ogg; codecs=opus',
      fileName: 'audio.ogg',
    },
  });
  assert.equal(audio.has('document'), true);
  assert.equal(audio.has('audio'), true);
});
