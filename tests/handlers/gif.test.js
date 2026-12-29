'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  handleGif,
  getVideoFromMessage,
  getMediaSource,
  detectExtension,
  buildConversionArgs,
} = require('../../src/handlers/gif');

const GROUP = '120363000000000000@g.us';
const SENDER = '5511999999999@s.whatsapp.net';
const TARGET = '5511888888888@s.whatsapp.net';

function criarContexto(message, key = {}) {
  const enviados = [];
  const sock = {
    sendMessage: async (...args) => enviados.push(args),
    updateMediaMessage: async () => ({}),
  };
  const msg = {
    key: { remoteJid: GROUP, participant: SENDER, id: 'gif-test', ...key },
    message,
  };
  return { sock, msg, content: message, enviados };
}

test('/gif reconhece vídeos enviados directamente e dentro de mensagens temporárias', () => {
  const video = { mimetype: 'video/mp4', seconds: 5, caption: '/gif' };
  assert.equal(getVideoFromMessage({ videoMessage: video }), video);
  assert.equal(
    getVideoFromMessage({ ephemeralMessage: { message: { videoMessage: video } } }),
    video
  );
});

test('/gif encontra vídeo citado na mensagem respondida', () => {
  const quoted = { videoMessage: { mimetype: 'video/mp4', seconds: 7 } };
  const msg = { key: { remoteJid: GROUP, participant: SENDER } };
  const content = {
    extendedTextMessage: {
      contextInfo: {
        stanzaId: 'quoted-video',
        participant: TARGET,
        quotedMessage: quoted,
      },
    },
  };

  const source = getMediaSource(msg, content, GROUP);
  assert.equal(source.isQuoted, true);
  assert.equal(source.message.key.id, 'quoted-video');
  assert.equal(source.message.key.participant, TARGET);
  assert.equal(source.media, quoted.videoMessage);
});

test('/gif identifica GIF, MP4 e WebM e gera argumentos sem áudio', () => {
  assert.equal(detectExtension(Buffer.from('GIF89a-image')), 'gif');
  assert.equal(detectExtension(Buffer.from([0, 0, 0, 0, 0x66, 0x74, 0x79, 0x70, 0, 0, 0, 0])), 'mp4');
  assert.equal(detectExtension(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])), 'webm');

  const args = buildConversionArgs('input.mp4', 'output.mp4', {
    size: 480, fps: 12, quality: 29,
  });
  assert.ok(args.includes('-an'));
  assert.ok(args.includes('libx264'));
  assert.ok(args.some(value => value.startsWith('fps=12,')));
  assert.ok(args.includes('fps=12,scale=480:480:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1'));
});

test('/gif converte vídeo anexado e envia reprodução contínua no WhatsApp', async () => {
  const video = { mimetype: 'video/mp4', seconds: 4, caption: '/gif' };
  const context = criarContexto({ videoMessage: video });
  const input = Buffer.from('video-input');
  let downloadedMessage = null;
  let conversionArgs = null;

  await handleGif(context.sock, context.msg, context.content, GROUP, {
    downloadMediaMessage: async message => {
      downloadedMessage = message;
      return input;
    },
    convertVideoToGifPlayback: async (...args) => {
      conversionArgs = args;
      return {
        buffer: Buffer.from('mp4-animated-output'),
        duration: 4,
        sizeBytes: 1024,
      };
    },
  });

  assert.equal(downloadedMessage, context.msg);
  assert.equal(conversionArgs[1], 'mp4');
  assert.equal(conversionArgs[2], 4);
  const enviado = context.enviados.find(item => item[1]?.gifPlayback);
  assert.ok(enviado, 'deve enviar uma mídia com gifPlayback');
  assert.equal(enviado[1].mimetype, 'video/mp4');
  assert.deepEqual(enviado[1].video, Buffer.from('mp4-animated-output'));
  assert.equal(enviado[2].quoted, context.msg);
});

test('/gif converte vídeo citado e bloqueia visualização única', async () => {
  const quoted = { videoMessage: { mimetype: 'video/mp4', seconds: 3 } };
  const context = criarContexto({
    extendedTextMessage: {
      text: '/gif',
      contextInfo: {
        stanzaId: 'quoted-video',
        participant: TARGET,
        quotedMessage: quoted,
      },
    },
  });
  let downloadCount = 0;
  await handleGif(context.sock, context.msg, context.content, GROUP, {
    downloadMediaMessage: async message => {
      downloadCount += 1;
      assert.equal(message.key.participant, TARGET);
      return Buffer.from('quoted-video');
    },
    convertVideoToGifPlayback: async () => ({
      buffer: Buffer.from('animated'),
      duration: 3,
      sizeBytes: 900,
    }),
  });
  assert.equal(downloadCount, 1);
  assert.ok(context.enviados.some(item => item[1]?.gifPlayback));

  const once = criarContexto({
    extendedTextMessage: {
      text: '/gif',
      contextInfo: {
        stanzaId: 'view-once-video',
        participant: TARGET,
        quotedMessage: { viewOnceMessageV2: { message: quoted } },
      },
    },
  });
  let attemptedDownload = false;
  await handleGif(once.sock, once.msg, once.content, GROUP, {
    downloadMediaMessage: async () => { attemptedDownload = true; },
  });
  assert.equal(attemptedDownload, false);
  assert.match(once.enviados[0][1].text, /visualização única/i);
});

test('/gif explica a utilização quando não há vídeo', async () => {
  const context = criarContexto({ conversation: '/gif' });
  await handleGif(context.sock, context.msg, context.content, GROUP);
  assert.match(context.enviados[0][1].text, /COMO USAR O \/GIF/);
  assert.match(context.enviados[0][1].text, /responda ao vídeo/i);
});

test('/gif não expõe falhas internas e preserva orientações de validação', async () => {
  const { MediaInputError } = require('../../src/services/tico-media/whatsapp-media');
  for (const [failure, expected] of [
    [new Error('FFmpeg command failed C:/internal/secret.tmp'), 'Verifique o vídeo e tente novamente.'],
    [new MediaInputError('O vídeo ultrapassa o limite de 64 MB.'), 'O vídeo ultrapassa o limite de 64 MB.'],
  ]) {
    const context = criarContexto({videoMessage:{mimetype:'video/mp4',seconds:3}});
    await handleGif(context.sock, context.msg, context.content, GROUP, {
      downloadMediaMessage: async()=>Buffer.from('video-input'),
      convertVideoToGifPlayback: async()=>{throw failure;},
    });
    const reply=context.enviados.find(item=>item[1]?.text)?.[1].text;
    assert.ok(reply.includes(expected));
    assert.doesNotMatch(reply,/FFmpeg|secret\.tmp/);
  }
});
