'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { juntarContinuacoesVisuais } = require('../helpers/texto-formatado');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const baileysPath = require.resolve('@whiskeysockets/baileys');
const persistencePath = require.resolve('../../src/utils/persistence');
require(baileysPath);
require(persistencePath);

const originalBaileysExports = require.cache[baileysPath].exports;
const originalPersistenceExports = require.cache[persistencePath].exports;

let mediaBuffer = null;
let downloadedMessage = null;
require.cache[baileysPath].exports = {
  ...originalBaileysExports,
  downloadMediaMessage: async message => {
    downloadedMessage = message;
    return mediaBuffer;
  },
};
require.cache[persistencePath].exports = {
  ...originalPersistenceExports,
  contarSticker: () => {},
};

const {
  handleVideoSoundSticker,
  handleSoundStickerImage,
  handlePendingVisual,
  handlePendingAudio,
  handleCutAudio,
  parseCutAudioSeconds,
  getDuration,
  ensureSoundStickerSize,
} = require('../../src/handlers/audio-sticker');

function getAnimatedWebpStats(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.toString('ascii', 0, 4) !== 'RIFF' ||
      buffer.toString('ascii', 8, 12) !== 'WEBP') {
    throw new Error('Invalid animated WebP buffer');
  }

  let offset = 12;
  let frames = 0;
  let durationMs = 0;
  while (offset + 8 <= buffer.length) {
    const chunkType = buffer.toString('ascii', offset, offset + 4);
    const chunkSize = buffer.readUInt32LE(offset + 4);
    const dataOffset = offset + 8;
    if (chunkType === 'ANMF' && chunkSize >= 16) {
      frames += 1;
      durationMs += buffer.readUIntLE(dataOffset + 12, 3);
    }
    offset = dataOffset + chunkSize + (chunkSize % 2);
  }
  return { frames, durationMs };
}

const jid = 'sound-sticker-test@s.whatsapp.net';
const sent = [];
const sock = {
  sendMessage: async (_jid, payload) => {
    sent.push(payload);
    return {};
  },
};

test.after(() => {
  require.cache[baileysPath].exports = originalBaileysExports;
  require.cache[persistencePath].exports = originalPersistenceExports;
});

test('/sa envia o aviso de aceleração ao ultrapassar 10 segundos', async () => {
  const ffmpeg = require('ffmpeg-static');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tico-sa-warning-'));
  const videoPath = path.join(dir, 'twelve-seconds-with-audio.mp4');

  try {
    execFileSync(ffmpeg, [
      '-y',
      '-f', 'lavfi',
      '-i', 'color=c=blue:s=128x128:r=8:d=12',
      '-f', 'lavfi',
      '-i', 'sine=frequency=440:duration=12',
      '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-shortest',
      videoPath,
    ], { stdio: 'ignore' });

    mediaBuffer = fs.readFileSync(videoPath);
    sent.length = 0;
    const msg = {
      key: { remoteJid: jid },
      message: { videoMessage: { mimetype: 'video/mp4', seconds: 5 } },
    };
    const content = {
      videoMessage: { mimetype: 'video/mp4', seconds: 5 },
    };

    await handleVideoSoundSticker(sock, msg, content, jid, null, null);

    const warningIndex = sent.findIndex(payload =>
      typeof payload?.text === 'string' && /Vou acelerar o vídeo e o áudio/.test(juntarContinuacoesVisuais(payload.text)));
    const stickerIndex = sent.findIndex(payload => Boolean(payload?.sticker));

    assert.ok(warningIndex >= 0, 'should send the acceleration warning');
    assert.ok(stickerIndex > warningIndex, 'warning should arrive before the sound sticker');
    assert.ok(sent[stickerIndex].sticker.length <= 1_000_000, '!sa must never send a WebP above 1 MB');
    assert.match(juntarContinuacoesVisuais(sent[warningIndex].text), /até \*10 segundos\*/);

    // A mesma mídia permite validar o recorte explícito do comando real.
    sent.length = 0;
    const quoted = {extendedTextMessage:{text:'/sa15 00:02-00:05',contextInfo:{quotedMessage:msg.message,stanzaId:'studio-clip'}}};
    await handleVideoSoundSticker(sock,{key:{remoteJid:jid,id:'clip'},message:quoted},quoted,jid,null,null,'long15');
    const clip = sent.find(payload=>payload.sticker&&payload.sound);
    assert.ok(clip,'recorte sonoro deve ser enviado');
    const stats = getAnimatedWebpStats(clip.sticker);
    assert.ok(stats.durationMs>=2800&&stats.durationMs<=3200);
    const audioDuration=await getDuration(clip.sound,'ogg');
    assert.ok(audioDuration>=2.5&&audioDuration<=3.1);
    assert.equal(sent.some(payload=>/Vou acelerar/.test(payload.text||'')),false);
  } finally {
    mediaBuffer = null;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('/saudio explica as duas ordens possíveis e os limites das mídias', async () => {
  sent.length = 0;
  const msg = { key: { remoteJid: jid }, message: {} };

  await handleSoundStickerImage(sock, msg, {}, jid, null);

  const prompt = sent.find(payload => typeof payload?.text === 'string')?.text || '';
  assert.match(prompt, /imagem ou vídeo/);
  assert.match(prompt, /áudio ou nota de voz/);
  assert.match(prompt, /vou cortar e manter os primeiros 10 segundos/);
  assert.match(prompt, /áudio nunca será acelerado por causa do limite/);
  assert.ok(prompt.includes('1️⃣ Responda a uma *imagem ou vídeo* com */saudio*'));
  assert.ok(prompt.includes('2️⃣ Responda a um *áudio ou nota de voz* com */saudio*'));
  assert.match(prompt, /2 minutos/);
});

test('/saudio reconhece vídeo citado dentro de envelopes do WhatsApp', async () => {
  const ffmpeg = require('ffmpeg-static');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tico-saudio-quoted-video-'));
  const videoPath = path.join(dir, 'quoted-video.mp4');

  try {
    execFileSync(ffmpeg, [
      '-y',
      '-f', 'lavfi',
      '-i', 'testsrc2=s=128x128:r=8:d=3',
      '-an',
      '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p',
      videoPath,
    ], { stdio: 'ignore' });

    mediaBuffer = fs.readFileSync(videoPath);
    downloadedMessage = null;
    sent.length = 0;

    const quotedVideo = {
      ephemeralMessage: {
        message: {
          documentWithCaptionMessage: {
            message: {
              videoMessage: { mimetype: 'video/mp4', seconds: 3 },
            },
          },
        },
      },
    };
    const msg = {
      key: { remoteJid: jid },
      message: {
        extendedTextMessage: {
          text: '/saudio',
          contextInfo: {
            stanzaId: 'quoted-video-message',
            fromMe: true,
            quotedMessage: quotedVideo,
          },
        },
      },
    };

    await handleSoundStickerImage(sock, msg, msg.message, jid, null);

    const readyPrompt = sent.find(payload =>
      typeof payload?.text === 'string' && /Vídeo preparado/.test(payload.text));

    assert.ok(readyPrompt, 'should prepare the quoted video instead of returning the usage prompt');
    assert.ok(downloadedMessage?.message?.videoMessage, 'should download the unwrapped quoted video');
    assert.equal(downloadedMessage.key.id, 'quoted-video-message');
    assert.equal(downloadedMessage.key.fromMe, true);
  } finally {
    mediaBuffer = null;
    downloadedMessage = null;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('/saudio também aceita selecionar primeiro o áudio e depois enviar a imagem', async () => {
  const ffmpeg = require('ffmpeg-static');
  const sharp = require('sharp');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tico-saudio-audio-first-'));
  const audioPath = path.join(dir, 'three-seconds.ogg');

  try {
    execFileSync(ffmpeg, [
      '-y',
      '-f', 'lavfi',
      '-i', 'sine=frequency=550:duration=3',
      '-c:a', 'libopus',
      '-b:a', '64k',
      '-f', 'ogg',
      audioPath,
    ], { stdio: 'ignore' });

    mediaBuffer = fs.readFileSync(audioPath);
    downloadedMessage = null;
    sent.length = 0;

    const msg = {
      key: { remoteJid: jid },
      message: {
        extendedTextMessage: {
          text: '/saudio',
          contextInfo: {
            stanzaId: 'quoted-audio-message',
            fromMe: true,
            quotedMessage: {
              ephemeralMessage: {
                message: {
                  audioMessage: { mimetype: 'audio/ogg', seconds: 3, ptt: true },
                },
              },
            },
          },
        },
      },
    };

    await handleSoundStickerImage(sock, msg, msg.message, jid, null);

    const readyPrompt = sent.find(payload =>
      typeof payload?.text === 'string' && /Áudio preparado/.test(payload.text));
    assert.ok(readyPrompt, 'should prepare the quoted audio and ask for an image or video');
    assert.match(readyPrompt.text, /imagem ou vídeo/);
    assert.ok(downloadedMessage?.message?.audioMessage, 'should download the quoted audio');

    mediaBuffer = await sharp({
      create: { width: 96, height: 96, channels: 3, background: '#bb44cc' },
    }).png().toBuffer();
    downloadedMessage = null;
    const imageMsg = {
      key: { remoteJid: jid },
      message: { imageMessage: { mimetype: 'image/png' } },
    };

    const handled = await handlePendingVisual(
      sock, imageMsg, imageMsg.message, jid, null, jid, null
    );

    const sticker = sent.find(payload => payload?.sticker && payload?.sound);
    assert.equal(handled, true);
    assert.ok(sticker, 'should send the sound sticker after the image arrives');
    assert.ok(downloadedMessage?.message?.imageMessage, 'should download the image sent after the audio');
    assert.ok(Buffer.isBuffer(sticker.sound));
    assert.ok(await getDuration(sticker.sound, 'ogg') <= 10);
    assert.equal(sticker.sound.toString('ascii', 0, 4), 'OggS');
  } finally {
    mediaBuffer = null;
    downloadedMessage = null;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('/saudio também prepara um áudio enviado diretamente com o comando', async () => {
  const ffmpeg = require('ffmpeg-static');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tico-saudio-direct-audio-'));
  const audioPath = path.join(dir, 'three-seconds.ogg');

  try {
    execFileSync(ffmpeg, [
      '-y',
      '-f', 'lavfi',
      '-i', 'sine=frequency=520:duration=3',
      '-c:a', 'libopus',
      '-b:a', '64k',
      '-f', 'ogg',
      audioPath,
    ], { stdio: 'ignore' });

    mediaBuffer = fs.readFileSync(audioPath);
    downloadedMessage = null;
    sent.length = 0;

    const audioCommand = {
      key: { remoteJid: jid },
      message: {
        audioMessage: {
          mimetype: 'audio/ogg',
          seconds: 3,
          caption: '/saudio',
        },
      },
    };

    await handleSoundStickerImage(sock, audioCommand, audioCommand.message, jid, null);

    const readyPrompt = sent.find(payload =>
      typeof payload?.text === 'string' && /Áudio preparado/.test(payload.text));

    assert.ok(readyPrompt, 'should prepare an audio message with /saudio instead of showing usage instructions');
    assert.match(readyPrompt.text, /imagem ou vídeo/);
    assert.equal(downloadedMessage, audioCommand, 'should download the direct audio message');
  } finally {
    mediaBuffer = null;
    downloadedMessage = null;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('/saudio também aceita selecionar primeiro o áudio e depois enviar um vídeo', async () => {
  const ffmpeg = require('ffmpeg-static');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tico-saudio-audio-first-video-'));
  const audioPath = path.join(dir, 'four-seconds.ogg');
  const videoPath = path.join(dir, 'five-seconds.mp4');

  try {
    execFileSync(ffmpeg, [
      '-y',
      '-f', 'lavfi',
      '-i', 'sine=frequency=440:duration=4',
      '-c:a', 'libopus',
      '-b:a', '64k',
      '-f', 'ogg',
      audioPath,
    ], { stdio: 'ignore' });
    execFileSync(ffmpeg, [
      '-y',
      '-f', 'lavfi',
      '-i', 'testsrc2=s=128x128:r=8:d=5',
      '-an',
      '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p',
      videoPath,
    ], { stdio: 'ignore' });

    mediaBuffer = fs.readFileSync(audioPath);
    sent.length = 0;
    const audioCommand = {
      key: { remoteJid: jid },
      message: {
        extendedTextMessage: {
          text: '/saudio',
          contextInfo: {
            stanzaId: 'quoted-audio-before-video',
            quotedMessage: {
              audioMessage: { mimetype: 'audio/ogg', seconds: 4 },
            },
          },
        },
      },
    };
    await handleSoundStickerImage(sock, audioCommand, audioCommand.message, jid, null);
    assert.ok(sent.some(payload => typeof payload?.text === 'string' && /Áudio preparado/.test(payload.text)));

    mediaBuffer = fs.readFileSync(videoPath);
    const videoMsg = {
      key: { remoteJid: jid },
      message: { videoMessage: { mimetype: 'video/mp4', seconds: 5 } },
    };
    const handled = await handlePendingVisual(sock, videoMsg, videoMsg.message, jid, null, jid, null);
    const sticker = sent.find(payload => payload?.sticker && payload?.sound);

    assert.equal(handled, true);
    assert.ok(sticker, 'should create a sound sticker after the video arrives');
    assert.ok(sticker.sticker.length > 100);
    assert.ok(await getDuration(sticker.sound, 'ogg') <= 10);
  } finally {
    mediaBuffer = null;
    downloadedMessage = null;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('/saudio corta automaticamente o áudio acima de 10 segundos e avisa antes da figurinha', async () => {
  const ffmpeg = require('ffmpeg-static');
  const sharp = require('sharp');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tico-saudio-limit-'));
  const audioPath = path.join(dir, 'eleven-seconds.ogg');

  try {
    execFileSync(ffmpeg, [
      '-y',
      '-f', 'lavfi',
      '-i', 'sine=frequency=440:duration=11',
      '-c:a', 'libopus',
      '-b:a', '64k',
      '-f', 'ogg',
      audioPath,
    ], { stdio: 'ignore' });

    mediaBuffer = await sharp({
      create: { width: 64, height: 64, channels: 3, background: '#ffffff' },
    }).png().toBuffer();
    sent.length = 0;

    const imageMsg = {
      key: { remoteJid: jid },
      message: { imageMessage: { mimetype: 'image/png' } },
    };
    await handleSoundStickerImage(sock, imageMsg, imageMsg.message, jid, null);

    const readyPrompt = sent.find(payload =>
      typeof payload?.text === 'string' && /Imagem preparada/.test(payload.text));
    assert.ok(readyPrompt, 'should ask the user to send the audio');

    mediaBuffer = fs.readFileSync(audioPath);
    const audioMsg = {
      key: { remoteJid: jid },
      message: { audioMessage: { mimetype: 'audio/ogg' } },
    };
    const handled = await require('../../src/handlers/audio-sticker').handlePendingAudio(
      sock,
      audioMsg,
      { audioMessage: { mimetype: 'audio/ogg', seconds: 8 } },
      jid,
      null,
      jid,
      null,
    );

    const trimNoticeIndex = sent.findIndex(payload =>
      typeof payload?.text === 'string' && /Vou cortar e manter os primeiros/.test(payload.text));
    const stickerIndex = sent.findIndex(payload => payload?.sticker && payload?.sound);
    assert.equal(handled, true);
    assert.ok(trimNoticeIndex >= 0, 'should explain that the audio will be trimmed');
    assert.match(sent[trimNoticeIndex].text, /10 segundos/);
    assert.ok(stickerIndex > trimNoticeIndex, 'the warning should arrive before the sound sticker');
    assert.ok(await getDuration(sent[stickerIndex].sound, 'ogg') <= 10);
  } finally {
    mediaBuffer = null;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('/saudio aceita vídeo animado e depois anexa o áudio enviado separadamente', async () => {
  const ffmpeg = require('ffmpeg-static');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tico-saudio-video-'));
  const videoPath = path.join(dir, 'twelve-seconds.mp4');
  const audioPath = path.join(dir, 'three-seconds.ogg');

  try {
    execFileSync(ffmpeg, [
      '-y',
      '-f', 'lavfi',
      '-i', 'color=c=purple:s=128x128:r=8:d=12',
      '-an',
      '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p',
      videoPath,
    ], { stdio: 'ignore' });
    execFileSync(ffmpeg, [
      '-y',
      '-f', 'lavfi',
      '-i', 'sine=frequency=660:duration=3',
      '-c:a', 'libopus',
      '-b:a', '64k',
      '-f', 'ogg',
      audioPath,
    ], { stdio: 'ignore' });

    mediaBuffer = fs.readFileSync(videoPath);
    sent.length = 0;
    const videoMsg = {
      key: { remoteJid: jid },
      message: { videoMessage: { mimetype: 'video/mp4', seconds: 12 } },
    };

    await handleSoundStickerImage(sock, videoMsg, videoMsg.message, jid, null);

    const accelerationNotice = sent.find(payload =>
      typeof payload?.text === 'string' && /Vou acelerar apenas a animação/.test(payload.text));
    const readyPrompt = sent.find(payload =>
      typeof payload?.text === 'string' && /Vídeo preparado/.test(payload.text));
    assert.ok(accelerationNotice, 'should explain that the long video animation will be accelerated');
    assert.ok(readyPrompt, 'should ask the user to send a separate audio track');
    assert.match(readyPrompt.text, /cortar.*10 segundos/);

    mediaBuffer = fs.readFileSync(audioPath);
    const audioMsg = {
      key: { remoteJid: jid },
      message: { audioMessage: { mimetype: 'audio/ogg' } },
    };
    const handled = await require('../../src/handlers/audio-sticker').handlePendingAudio(
      sock,
      audioMsg,
      { audioMessage: { mimetype: 'audio/ogg', seconds: 3 } },
      jid,
      null,
      jid,
      null,
    );

    const soundSticker = sent.find(payload => payload?.sticker && payload?.sound);
    assert.equal(handled, true);
    assert.ok(soundSticker, 'should send the animated sticker with the separately provided audio');
  } finally {
    mediaBuffer = null;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


test('/saudio corta áudio longo quando a pessoa envia o áudio antes da imagem', async () => {
  const ffmpeg = require('ffmpeg-static');
  const sharp = require('sharp');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tico-saudio-audio-first-trim-'));
  const audioPath = path.join(dir, 'twelve-seconds.ogg');

  try {
    execFileSync(ffmpeg, [
      '-y',
      '-f', 'lavfi',
      '-i', 'sine=frequency=440:duration=12',
      '-c:a', 'libopus',
      '-b:a', '64k',
      '-f', 'ogg',
      audioPath,
    ], { stdio: 'ignore' });

    mediaBuffer = fs.readFileSync(audioPath);
    sent.length = 0;
    const command = {
      key: { remoteJid: jid },
      message: {
        extendedTextMessage: {
          text: '/saudio',
          contextInfo: {
            stanzaId: 'long-audio-first',
            fromMe: true,
            quotedMessage: {
              audioMessage: { mimetype: 'audio/ogg', seconds: 12 },
            },
          },
        },
      },
    };

    await handleSoundStickerImage(sock, command, command.message, jid, null);

    const trimNotice = sent.find(payload =>
      typeof payload?.text === 'string' && /Vou cortar e manter os primeiros/.test(payload.text));
    const readyPrompt = sent.find(payload =>
      typeof payload?.text === 'string' && /Áudio preparado/.test(payload.text));
    assert.ok(trimNotice, 'should warn that the audio will be trimmed');
    assert.ok(readyPrompt, 'should continue preparing the sound sticker');
    assert.ok(downloadedMessage?.message?.audioMessage);

    mediaBuffer = await sharp({
      create: { width: 64, height: 64, channels: 3, background: '#ffffff' },
    }).png().toBuffer();
    const imageMsg = {
      key: { remoteJid: jid },
      message: { imageMessage: { mimetype: 'image/png' } },
    };
    const handled = await handlePendingVisual(sock, imageMsg, imageMsg.message, jid, null, jid, null);
    const sticker = sent.find(payload => payload?.sticker && payload?.sound);

    assert.equal(handled, true);
    assert.ok(sticker, 'should send the sound sticker with the cropped audio');
    assert.ok(await getDuration(sticker.sound, 'ogg') <= 10);
  } finally {
    mediaBuffer = null;
    downloadedMessage = null;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('/cortaraudio 30 transforma um áudio de 34 segundos em 30 segundos', async () => {
  const ffmpeg = require('ffmpeg-static');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tico-cortaraudio-'));
  const audioPath = path.join(dir, 'thirty-four-seconds.ogg');

  try {
    execFileSync(ffmpeg, [
      '-y',
      '-f', 'lavfi',
      '-i', 'sine=frequency=520:duration=34',
      '-c:a', 'libopus',
      '-b:a', '64k',
      '-f', 'ogg',
      audioPath,
    ], { stdio: 'ignore' });

    mediaBuffer = fs.readFileSync(audioPath);
    downloadedMessage = null;
    sent.length = 0;
    const command = {
      key: { remoteJid: jid },
      message: {
        extendedTextMessage: {
          text: '/cortaraudio 30',
          contextInfo: {
            stanzaId: 'source-audio-34s',
            fromMe: true,
            quotedMessage: {
              audioMessage: { mimetype: 'audio/ogg', seconds: 34 },
            },
          },
        },
      },
    };

    await handleCutAudio(sock, command, command.message, jid, '/cortaraudio 30');

    const notice = sent.find(payload =>
      typeof payload?.text === 'string' && /ÁUDIO CORTADO/.test(payload.text));
    const output = sent.find(payload => Buffer.isBuffer(payload?.audio));
    assert.ok(notice, 'should report the original and final durations');
    assert.match(notice.text, /34 segundos/);
    assert.match(notice.text, /30 segundos/);
    assert.ok(output, 'should send the trimmed audio');
    assert.equal(downloadedMessage.key.id, 'source-audio-34s');

    const outputDuration = await getDuration(output.audio, 'ogg');
    assert.ok(outputDuration >= 29.8 && outputDuration <= 30.1, 'output should be approximately 30 seconds');
  } finally {
    mediaBuffer = null;
    downloadedMessage = null;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('/cortaraudio valida o intervalo e exige um áudio respondido', async () => {
  assert.equal(parseCutAudioSeconds('/cortaraudio 30'), 30);
  assert.equal(parseCutAudioSeconds('!cortaraudio 30s'), 30);
  assert.equal(parseCutAudioSeconds('/cortaraudio 600'), 600);
  assert.equal(parseCutAudioSeconds('/cortaraudio 0'), null);
  assert.equal(parseCutAudioSeconds('/cortaraudio 601'), null);
  assert.equal(parseCutAudioSeconds('/cortaraudio trinta'), null);

  sent.length = 0;
  const command = {
    key: { remoteJid: jid },
    message: { extendedTextMessage: { text: '/cortaraudio 30' } },
  };
  await handleCutAudio(sock, command, command.message, jid, '/cortaraudio 30');
  assert.match(sent[0].text, /Responda a um .*áudio ou nota de voz/);
});


test('/sahd corta automaticamente vídeo e áudio em 10 segundos sem acelerar', async () => {
  const ffmpeg = require('ffmpeg-static');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tico-sahd-auto-cut-'));
  const videoPath = path.join(dir, 'twelve-seconds-with-audio.mp4');

  try {
    execFileSync(ffmpeg, [
      '-y',
      '-f', 'lavfi',
      '-i', 'color=c=blue:s=128x128:r=15:d=12',
      '-f', 'lavfi',
      '-i', 'sine=frequency=440:duration=12',
      '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-shortest',
      videoPath,
    ], { stdio: 'ignore' });

    mediaBuffer = fs.readFileSync(videoPath);
    sent.length = 0;
    const msg = {
      key: { remoteJid: jid },
      message: { videoMessage: { mimetype: 'video/mp4', seconds: 12 } },
    };

    await handleVideoSoundSticker(sock, msg, msg.message, jid, null, null, 'hd');

    const warningIndex = sent.findIndex(payload =>
      typeof payload?.text === 'string' && /MODO HD — CORTE AUTOMÁTICO/.test(payload.text));
    const stickerIndex = sent.findIndex(payload => Boolean(payload?.sticker && payload?.sound));
    assert.ok(warningIndex >= 0, 'must explain that the HD mode will cut the clip');
    assert.ok(stickerIndex > warningIndex, 'the warning must arrive before the sound sticker');

    const sticker = sent[stickerIndex];
    const audioDuration = await getDuration(sticker.sound, 'ogg');
    assert.ok(audioDuration > 9.4 && audioDuration <= 10, 'the audio must be cropped to no more than 10 seconds');

    const visualStats = getAnimatedWebpStats(sticker.sticker);











    assert.equal(visualStats.frames, 150, 'the HD profile should produce 15 FPS × 10 seconds');
    assert.ok(visualStats.durationMs >= 9_800 && visualStats.durationMs <= 10_100, 'the animated WebP itself must last no more than 10 seconds');
  } finally {
    mediaBuffer = null;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('/sa25 rejeita vídeo maior que 25 segundos sem enviar figurinha', async () => {
  const ffmpeg = require('ffmpeg-static');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tico-sa25-duration-'));
  const videoPath = path.join(dir, 'twenty-six-seconds-with-audio.mp4');

  try {
    execFileSync(ffmpeg, [
      '-y',
      '-f', 'lavfi',
      '-i', 'color=c=blue:s=96x96:r=5:d=26',
      '-f', 'lavfi',
      '-i', 'sine=frequency=440:duration=26',
      '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-shortest',
      videoPath,
    ], { stdio: 'ignore' });

    mediaBuffer = fs.readFileSync(videoPath);
    sent.length = 0;
    const msg = {
      key: { remoteJid: jid },
      message: { videoMessage: { mimetype: 'video/mp4', seconds: 26 } },
    };

    await handleVideoSoundSticker(sock, msg, msg.message, jid, null, null, 'long25');

    assert.ok(sent.some(payload => typeof payload?.text === 'string' && /sa25.*25 segundos/i.test(payload.text)));
    assert.equal(sent.some(payload => payload?.sticker && payload?.sound), false);
  } finally {
    mediaBuffer = null;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


test('/sa15 rejeita vídeo maior que 15 segundos sem enviar figurinha', async () => {
  const ffmpeg = require('ffmpeg-static');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tico-sa15-duration-'));
  const videoPath = path.join(dir, 'sixteen-seconds-with-audio.mp4');

  try {
    execFileSync(ffmpeg, [
      '-y',
      '-f', 'lavfi',
      '-i', 'color=c=blue:s=96x96:r=5:d=16',
      '-f', 'lavfi',
      '-i', 'sine=frequency=440:duration=16',
      '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-shortest',
      videoPath,
    ], { stdio: 'ignore' });

    mediaBuffer = fs.readFileSync(videoPath);
    sent.length = 0;
    const msg = {
      key: { remoteJid: jid },
      message: { videoMessage: { mimetype: 'video/mp4', seconds: 16 } },
    };

    await handleVideoSoundSticker(sock, msg, msg.message, jid, null, null, 'long15');

    assert.ok(sent.some(payload => typeof payload?.text === 'string' && /sa15.*15 segundos/i.test(payload.text)));
    assert.equal(sent.some(payload => payload?.sticker && payload?.sound), false);
  } finally {
    mediaBuffer = null;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('/sa15 mantém 15 segundos sem acelerar e limita o WebP a 1 MB', async () => {
  const ffmpeg = require('ffmpeg-static');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tico-sa15-preserve-'));
  const videoPath = path.join(dir, 'fifteen-seconds-with-audio.mp4');

  try {
    execFileSync(ffmpeg, [
      '-y',
      '-f', 'lavfi',
      '-i', 'testsrc2=size=160x120:rate=10:duration=15',
      '-f', 'lavfi',
      '-i', 'sine=frequency=440:duration=15',
      '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-shortest',
      videoPath,
    ], { stdio: 'ignore' });

    mediaBuffer = fs.readFileSync(videoPath);
    sent.length = 0;
    const msg = {
      key: { remoteJid: jid },
      message: { videoMessage: { mimetype: 'video/mp4', seconds: 15 } },
    };

    await handleVideoSoundSticker(sock, msg, msg.message, jid, null, null, 'long15');

    const sticker = sent.find(payload => payload?.sticker && payload?.sound);
    assert.ok(sticker, 'the 15-second mode should send a sound sticker');
    assert.ok(sticker.sticker.length <= 1_000_000, 'the animated WebP must stay below 1 MB');

    const audioDuration = await getDuration(sticker.sound, 'ogg');
    assert.ok(audioDuration >= 14.5 && audioDuration <= 15, 'the audio must retain almost the full 15 seconds');

    const visualStats = getAnimatedWebpStats(sticker.sticker);
    assert.equal(visualStats.frames, 150, 'the 15-second profile should produce 10 FPS × 15 seconds');
    assert.ok(visualStats.durationMs >= 14_600 && visualStats.durationMs <= 15_100, 'the animated WebP must retain approximately 15 seconds without acceleration');
  } finally {
    mediaBuffer = null;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('/sa20 rejeita vídeo maior que 20 segundos sem enviar figurinha', async () => {
  const ffmpeg = require('ffmpeg-static');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tico-sa20-duration-'));
  const videoPath = path.join(dir, 'twenty-one-seconds-with-audio.mp4');

  try {
    execFileSync(ffmpeg, [
      '-y',
      '-f', 'lavfi',
      '-i', 'color=c=blue:s=96x96:r=5:d=21',
      '-f', 'lavfi',
      '-i', 'sine=frequency=440:duration=21',
      '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-shortest',
      videoPath,
    ], { stdio: 'ignore' });

    mediaBuffer = fs.readFileSync(videoPath);
    sent.length = 0;
    const msg = {
      key: { remoteJid: jid },
      message: { videoMessage: { mimetype: 'video/mp4', seconds: 21 } },
    };

    await handleVideoSoundSticker(sock, msg, msg.message, jid, null, null, 'long');

    assert.ok(sent.some(payload => typeof payload?.text === 'string' && /sa20.*20 segundos/i.test(payload.text)));
    assert.equal(sent.some(payload => payload?.sticker && payload?.sound), false);
  } finally {
    mediaBuffer = null;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


test('/sa20 mantém 20 segundos sem acelerar e limita o WebP a 1 MB', async () => {
  const ffmpeg = require('ffmpeg-static');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tico-sa20-preserve-'));
  const videoPath = path.join(dir, 'twenty-seconds-with-audio.mp4');

  try {
    execFileSync(ffmpeg, [
      '-y',
      '-f', 'lavfi',
      '-i', 'testsrc2=size=160x120:rate=10:duration=20',
      '-f', 'lavfi',
      '-i', 'sine=frequency=440:duration=20',
      '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-shortest',
      videoPath,
    ], { stdio: 'ignore' });

    mediaBuffer = fs.readFileSync(videoPath);
    sent.length = 0;
    const msg = {
      key: { remoteJid: jid },
      message: { videoMessage: { mimetype: 'video/mp4', seconds: 20 } },
    };

    await handleVideoSoundSticker(sock, msg, msg.message, jid, null, null, 'long');

    const sticker = sent.find(payload => payload?.sticker && payload?.sound);
    assert.ok(sticker, 'the 20-second mode should send a sound sticker');
    assert.ok(sticker.sticker.length <= 1_000_000, 'the animated WebP must stay below 1 MB');

    const audioDuration = await getDuration(sticker.sound, 'ogg');
    assert.ok(audioDuration >= 19.5 && audioDuration <= 20, 'the audio must retain almost the full 20 seconds');

    const visualStats = getAnimatedWebpStats(sticker.sticker);










    assert.equal(visualStats.frames, 200, 'the 20-second profile should produce 10 FPS × 20 seconds');
    assert.ok(visualStats.durationMs >= 19_600 && visualStats.durationMs <= 20_100, 'the animated WebP must retain approximately 20 seconds without acceleration');
  } finally {
    mediaBuffer = null;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


test('/sa25 mantém 25 segundos sem acelerar e limita o WebP a 1 MB', async () => {
  const ffmpeg = require('ffmpeg-static');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tico-sa25-preserve-'));
  const videoPath = path.join(dir, 'twenty-five-seconds-with-audio.mp4');

  try {
    execFileSync(ffmpeg, [
      '-y',
      '-f', 'lavfi',
      '-i', 'testsrc2=size=160x120:rate=10:duration=25',
      '-f', 'lavfi',
      '-i', 'sine=frequency=440:duration=25',
      '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-shortest',
      videoPath,
    ], { stdio: 'ignore' });

    mediaBuffer = fs.readFileSync(videoPath);
    sent.length = 0;
    const msg = {
      key: { remoteJid: jid },
      message: { videoMessage: { mimetype: 'video/mp4', seconds: 25 } },
    };

    await handleVideoSoundSticker(sock, msg, msg.message, jid, null, null, 'long25');

    const sticker = sent.find(payload => payload?.sticker && payload?.sound);
    assert.ok(sticker, 'the 25-second experimental mode should send a sound sticker');
    assert.ok(sticker.sticker.length <= 1_000_000, 'the animated WebP must stay below 1 MB');

    const audioDuration = await getDuration(sticker.sound, 'ogg');
    assert.ok(audioDuration >= 24.5 && audioDuration <= 25, 'the audio must retain almost the full 25 seconds');

    const visualStats = getAnimatedWebpStats(sticker.sticker);
    assert.ok(visualStats.frames > 0 && visualStats.frames <= 250, 'the 25-second profile must stay within 10 FPS');
    assert.ok(visualStats.durationMs >= 24_600 && visualStats.durationMs <= 25_100, 'the animated WebP must retain approximately 25 seconds without acceleration');
  } finally {
    mediaBuffer = null;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


test('compress?o de seguran?a mant?m WebP animado do !sa e !splay abaixo de 1 MB', async () => {
  const ffmpeg = require('ffmpeg-static');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tico-sound-sticker-size-'));
  const videoPath = path.join(dir, 'short-animation.mp4');

  try {
    execFileSync(ffmpeg, [
      '-y',
      '-f', 'lavfi',
      '-i', 'testsrc2=size=320x320:rate=12:duration=2',
      '-an',
      '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p',
      videoPath,
    ], { stdio: 'ignore' });

    const { videoToStickerBuffer } = require('../../src/handlers/figurinha');
    const base = await videoToStickerBuffer(fs.readFileSync(videoPath), 'mp4', 2, 10);
    // Simula um arquivo recebido acima do limite sem alterar o RIFF/WebP v?lido.
    const oversized = Buffer.concat([base, Buffer.alloc(1_100_000)]);
    assert.ok(oversized.length > 1_000_000, 'fixture must start above the WhatsApp size limit');

    const compressed = await ensureSoundStickerSize(oversized);
    assert.ok(compressed.length <= 1_000_000, 'the outgoing animated WebP must fit under 1 MB');

    const before = getAnimatedWebpStats(base);
    const after = getAnimatedWebpStats(compressed);
    assert.equal(after.frames, before.frames, 'compression must preserve all animation frames');
    assert.equal(after.durationMs, before.durationMs, 'compression must preserve the original animation duration');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('compressão de segurança também reduz WebP estático acima de 1 MB', async () => {
  const sharp = require('sharp');
  const crypto = require('node:crypto');
  const raw = crypto.randomBytes(1024 * 1024 * 3);
  const oversized = await sharp(raw, {
    raw: { width: 1024, height: 1024, channels: 3 },
  }).webp({ lossless: true }).toBuffer();

  assert.ok(oversized.length > 1_000_000, 'fixture must start above the WhatsApp size limit');
  const compressed = await ensureSoundStickerSize(oversized);
  assert.ok(compressed.length <= 1_000_000, 'the outgoing static WebP must fit under 1 MB');
  assert.equal(compressed.toString('ascii', 8, 12), 'WEBP');
});
