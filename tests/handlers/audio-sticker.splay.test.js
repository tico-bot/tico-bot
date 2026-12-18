'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const sharp = require('sharp');

const baileysPath = require.resolve('@whiskeysockets/baileys');
const persistencePath = require.resolve('../../src/utils/persistence');
const originalBaileysExports = require(baileysPath);
const originalPersistenceExports = require(persistencePath);
let stickerBuffer = null;
let downloadedMessage = null;

require.cache[baileysPath].exports = {
  ...originalBaileysExports,
  downloadMediaMessage: async message => {
    downloadedMessage = message;
    return stickerBuffer;
  },
};
require.cache[persistencePath].exports = {
  ...originalPersistenceExports,
  contarSticker: () => {},
};

const downloads = require('../../src/handlers/utilidade/downloads');
const { handleYoutubeSoundSticker, formatDurationLabel, getDuration } = require('../../src/handlers/audio-sticker');
const originalLinkDownloader = downloads.downloadVideoForSoundSticker;
const originalYoutubeDownloader = downloads.getYoutubeAudioForSticker;

const jid = 'splay-test@s.whatsapp.net';

function makeCommand(query = 'áudio de gemidão', quotedMessage = {
  stickerMessage: {
    mimetype: 'image/webp',
    isAnimated: true,
  },
}) {
  return {
    key: { remoteJid: jid, id: 'splay-command-1', fromMe: false },
    message: {
      extendedTextMessage: {
        text: '/splay ' + query,
        contextInfo: {
          stanzaId: 'quoted-media-1',
          participant: jid,
          fromMe: false,
          quotedMessage: {
            ephemeralMessage: { message: quotedMessage },
          },
        },
      },
    },
    pushName: 'Teste',
  };
}

test.after(() => {
  require.cache[baileysPath].exports = originalBaileysExports;
  require.cache[persistencePath].exports = originalPersistenceExports;
  downloads.getYoutubeAudioForSticker = originalYoutubeDownloader;
  downloads.downloadVideoForSoundSticker = originalLinkDownloader;
});

test('/splay transforma a figurinha respondida em figurinha sonora com áudio pesquisado no YouTube', async () => {
  const ffmpeg = require('ffmpeg-static');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tico-splay-'));
  const audioPath = path.join(dir, 'twelve-seconds.mp3');

  try {
    execFileSync(ffmpeg, [
      '-y',
      '-f', 'lavfi',
      '-i', 'sine=frequency=520:duration=12',
      '-c:a', 'libmp3lame',
      '-b:a', '128k',
      audioPath,
    ], { stdio: 'ignore' });

    const mp3 = fs.readFileSync(audioPath);
    stickerBuffer = await sharp({
      create: { width: 96, height: 96, channels: 3, background: '#8844cc' },
    }).webp().toBuffer();
    assert.ok(stickerBuffer.length < 100, 'the handler should accept a small but valid WebP sticker');

    downloadedMessage = null;
    const sent = [];
    const sock = {
      sendMessage: async (_jid, payload, options) => {
        sent.push({ payload, options });
        return {};
      },
    };
    const searches = [];
    downloads.getYoutubeAudioForSticker = async (query, targetJid) => {
      searches.push({ query, targetJid });
      return {
        audioBuffer: mp3,
        meta: { title: 'Efeito sonoro de teste', ext: 'mp3', duration: 12 },
      };
    };

    const msg = makeCommand();
    await handleYoutubeSoundSticker(sock, msg, msg.message, jid, 'Pessoa Teste', null, '/splay áudio de gemidão');

    assert.deepEqual(searches, [{ query: 'áudio de gemidão', targetJid: jid }]);
    assert.equal(downloadedMessage.key.id, 'quoted-media-1');
    assert.ok(downloadedMessage.message.stickerMessage, 'should download the quoted sticker');

    const stickerSend = sent.find(item => item.payload?.sticker && item.payload?.sound);
    assert.ok(stickerSend, 'should send a sticker with embedded sound');
    assert.deepEqual(stickerSend.payload.sticker, stickerBuffer, 'should preserve the original sticker artwork');
    assert.equal(stickerSend.payload.sound.toString('ascii', 0, 4), 'OggS');
    assert.ok(await getDuration(stickerSend.payload.sound, 'ogg') <= 10, 'should trim the sound to the WhatsApp sticker limit');

    const warning = sent.find(item =>
      typeof item.payload?.text === 'string' && item.payload.text.includes('ÁUDIO ENCONTRADO'));
    assert.ok(warning, 'should explain that only the first ten seconds are used');
    assert.equal(warning.payload.text,
      '🎧 *ÁUDIO ENCONTRADO:* _Efeito sonoro de teste_\n\n✂️ O áudio original tem *12 segundos*. A figurinha sonora permite até *10 segundos*, então vou usar apenas os primeiros *10 segundos*.');
    assert.equal(formatDurationLabel(1639), '27 minutos e 19 segundos');
    assert.ok(sent.some(item => item.payload?.react?.text === '✅'));
  } finally {
    stickerBuffer = null;
    downloadedMessage = null;
    downloads.getYoutubeAudioForSticker = originalYoutubeDownloader;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('/splay exige que o comando seja uma resposta a uma figurinha', async () => {
  stickerBuffer = null;
  downloadedMessage = null;
  let searchCalled = false;
  downloads.getYoutubeAudioForSticker = async () => {
    searchCalled = true;
    return { audioBuffer: Buffer.from('not used') };
  };
  const sent = [];
  const sock = { sendMessage: async (_jid, payload) => { sent.push(payload); return {}; } };
  const msg = {
    key: { remoteJid: jid, id: 'splay-no-quote', fromMe: false },
    message: { conversation: '/splay áudio de gemidão' },
  };

  try {
    await handleYoutubeSoundSticker(sock, msg, msg.message, jid, 'Teste', null, '/splay áudio de gemidão');
    assert.equal(searchCalled, false);
    assert.equal(downloadedMessage, null);
    assert.ok(sent.some(payload => typeof payload?.text === 'string' && /responda à \*figurinha, imagem, vídeo ou GIF\*/i.test(payload.text)));
  } finally {
    downloads.getYoutubeAudioForSticker = originalYoutubeDownloader;
  }
});


test('/splay aceita link do YouTube sem precisar responder a outra mídia', async () => {
  const ffmpeg = require('ffmpeg-static');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tico-splay-link-'));
  const videoPath = path.join(dir, 'source.mp4');

  try {
    execFileSync(ffmpeg, [
      '-y',
      '-f', 'lavfi', '-i', 'testsrc2=size=128x128:rate=8:duration=2',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-shortest', '-movflags', '+faststart',
      videoPath,
    ], { stdio: 'ignore' });

    const video = fs.readFileSync(videoPath);
    const requests = [];
    downloads.downloadVideoForSoundSticker = async (link, targetJid) => {
      requests.push({ link, targetJid });
      return {
        videoBuffer: video,
        ext: 'mp4',
        meta: { title: 'Vídeo de teste', duration: 2 },
        platform: 'youtube',
      };
    };

    const sent = [];
    const sock = {
      sendMessage: async (_jid, payload, options) => {
        sent.push({ payload, options });
        return {};
      },
    };
    const msg = {
      key: { remoteJid: jid, id: 'splay-link-command', fromMe: false },
      message: { conversation: '/splay https://youtu.be/video-test' },
      pushName: 'Teste',
    };

    await handleYoutubeSoundSticker(
      sock, msg, msg.message, jid, 'Pessoa Teste', null,
      '/splay https://youtu.be/video-test'
    );

    assert.deepEqual(requests, [{
      link: 'https://youtu.be/video-test',
      targetJid: jid,
    }]);
    const stickerSend = sent.find(item => item.payload?.sticker && item.payload?.sound);
    assert.ok(stickerSend, 'should create and send a sound sticker from the linked video');
    assert.equal(stickerSend.payload.sound.toString('ascii', 0, 4), 'OggS');
    assert.ok(await getDuration(stickerSend.payload.sound, 'ogg') <= 10);
    assert.equal(stickerSend.payload.sticker.toString('ascii', 0, 4), 'RIFF');
    assert.equal(stickerSend.payload.sticker.toString('ascii', 8, 12), 'WEBP');
    assert.ok(sent.some(item => item.payload?.react?.text === '✅'));
  } finally {
    downloads.downloadVideoForSoundSticker = originalLinkDownloader;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

async function createTestYoutubeAudio(dir) {
  const ffmpeg = require('ffmpeg-static');
  const audioPath = path.join(dir, 'youtube-result.mp3');
  execFileSync(ffmpeg, [
    '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
    '-c:a', 'libmp3lame', '-b:a', '96k', audioPath,
  ], { stdio: 'ignore' });
  return fs.readFileSync(audioPath);
}

async function assertSplayMediaWorks({ mediaMessage, mediaBuffer, audioBuffer, expectedType }) {
  stickerBuffer = mediaBuffer;
  downloadedMessage = null;
  const sent = [];
  const sock = {
    sendMessage: async (_jid, payload, options) => {
      sent.push({ payload, options });
      return {};
    },
  };
  const searches = [];
  downloads.getYoutubeAudioForSticker = async (query, targetJid) => {
    searches.push({ query, targetJid });
    return {
      audioBuffer,
      meta: { title: 'Áudio de teste', ext: 'mp3', duration: 2 },
    };
  };

  const msg = makeCommand('som de teste', mediaMessage);
  await handleYoutubeSoundSticker(sock, msg, msg.message, jid, 'Pessoa Teste', null, '/splay som de teste');

  assert.deepEqual(searches, [{ query: 'som de teste', targetJid: jid }]);
  assert.equal(downloadedMessage.key.id, 'quoted-media-1');
  assert.ok(downloadedMessage.message[expectedType], 'should download the quoted source media');
  const stickerSend = sent.find(item => item.payload?.sticker && item.payload?.sound);
  assert.ok(stickerSend, 'should send the resulting media as a sound sticker');
  assert.equal(stickerSend.payload.sticker.toString('ascii', 0, 4), 'RIFF');
  assert.equal(stickerSend.payload.sticker.toString('ascii', 8, 12), 'WEBP');
  assert.equal(stickerSend.payload.sound.toString('ascii', 0, 4), 'OggS');
  assert.ok((await getDuration(stickerSend.payload.sound, 'ogg')) >= 1 && (await getDuration(stickerSend.payload.sound, 'ogg')) <= 10);
  assert.ok(sent.some(item => item.payload?.react?.text === '✅'));
}

test('/splay também transforma uma imagem respondida em figurinha sonora', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tico-splay-image-'));
  try {
    const image = await sharp({
      create: { width: 160, height: 120, channels: 3, background: '#cc8844' },
    }).png().toBuffer();
    const audio = await createTestYoutubeAudio(dir);
    await assertSplayMediaWorks({
      mediaMessage: { imageMessage: { mimetype: 'image/png' } },
      mediaBuffer: image,
      audioBuffer: audio,
      expectedType: 'imageMessage',
    });
  } finally {
    stickerBuffer = null;
    downloads.getYoutubeAudioForSticker = originalYoutubeDownloader;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('/splay também preserva a animação de um vídeo respondido', async () => {
  const ffmpeg = require('ffmpeg-static');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tico-splay-video-'));
  const videoPath = path.join(dir, 'source.mp4');
  try {
    execFileSync(ffmpeg, [
      '-y', '-f', 'lavfi', '-i', 'testsrc2=size=128x128:rate=8:duration=2',
      '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', videoPath,
    ], { stdio: 'ignore' });
    const video = fs.readFileSync(videoPath);
    const audio = await createTestYoutubeAudio(dir);
    await assertSplayMediaWorks({
      mediaMessage: { videoMessage: { mimetype: 'video/mp4', seconds: 2 } },
      mediaBuffer: video,
      audioBuffer: audio,
      expectedType: 'videoMessage',
    });
  } finally {
    stickerBuffer = null;
    downloads.getYoutubeAudioForSticker = originalYoutubeDownloader;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('/splay também aceita GIF enviado como documento e mantém os frames animados', async () => {
  const ffmpeg = require('ffmpeg-static');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tico-splay-gif-'));
  const gifPath = path.join(dir, 'source.gif');
  try {
    execFileSync(ffmpeg, [
      '-y', '-f', 'lavfi', '-i', 'testsrc2=size=128x128:rate=8:duration=2',
      '-loop', '0', gifPath,
    ], { stdio: 'ignore' });
    const gif = fs.readFileSync(gifPath);
    const audio = await createTestYoutubeAudio(dir);
    await assertSplayMediaWorks({
      mediaMessage: { documentMessage: { mimetype: 'image/gif', fileName: 'source.gif' } },
      mediaBuffer: gif,
      audioBuffer: audio,
      expectedType: 'documentMessage',
    });
  } finally {
    stickerBuffer = null;
    downloads.getYoutubeAudioForSticker = originalYoutubeDownloader;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
