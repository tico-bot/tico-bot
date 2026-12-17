'use strict';

const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const { unwrapMessageContent } = require('../../utils/messaging/message-content');
const { createTicoStickerMessage } = require('../../utils/sticker-metadata');
const { contarSticker: registrarSticker } = require('../../utils/persistence');
const { logError } = require('../../utils/logging');

const logger = { level: 'silent' };
const MAX_DESCRIPTION_LENGTH = 120;

function buildQuotedMessage(jid, contextInfo, quoted) {
  return {
    key: {
      remoteJid: jid,
      id: contextInfo.stanzaId,
      fromMe: false,
      participant: contextInfo.participant,
    },
    message: quoted,
  };
}

/**
 * Aplica uma descrição personalizada a uma figurinha citada.
 * O identificador Tico e o telefone oficial são sempre preservados no EXIF.
 */
async function handleRenomearFig(sock, msg, content, jid, caption, author, stickerCount, dependencies = {}) {
  const description = String(caption || '')
    .trim()
    .replace(/^[!.,/]*(?:renomearfig|renamefig|roubarfig|rename)\b/i, '')
    .trim();

  const creatorOnly = dependencies.creatorOnly === true;
  const renameOnly = dependencies.renameOnly === true;
  if ((!creatorOnly && !description) || (creatorOnly && description.length > 0)) {
    await sock.sendMessage(jid, {
      text: creatorOnly
        ? '🎭 Responda diretamente à figurinha com /roubarfig. A cópia manterá o pacote oficial do Tico e registrará seu nome em *Feito por:*.'
        : renameOnly
          ? '🏷️ Responda a uma figurinha com:\n!rename Seu texto\n\nSeu texto ficará em destaque nos metadados e, abaixo, aparecerá apenas *Tico Bot*.'
          : '✏️ Responda a uma figurinha com:\n/renomearfig Minha descrição\n\nO nome e o número do Tico serão preservados. Também será incluído: Feito por: seu nome.',
    }, { quoted: msg });
    return false;
  }

  if (Array.from(description).length > MAX_DESCRIPTION_LENGTH) {
    await sock.sendMessage(jid, {
      text: '⚠️ A descrição deve ter no máximo *120 caracteres*. Tente novamente.',
    }, { quoted: msg });
    return false;
  }

  const messageContent = unwrapMessageContent(content || {});
  const originalContent = unwrapMessageContent(msg && msg.message ? msg.message : {});
  const contextInfo = (messageContent.extendedTextMessage && messageContent.extendedTextMessage.contextInfo)
    || (originalContent.extendedTextMessage && originalContent.extendedTextMessage.contextInfo);
  const quoted = contextInfo && contextInfo.quotedMessage;
  const quotedContent = quoted ? unwrapMessageContent(quoted) : null;

  if (!quotedContent || !quotedContent.stickerMessage) {
    await sock.sendMessage(jid, {
      text: creatorOnly
        ? '⚠️ Responda diretamente à *figurinha* com /roubarfig. O comando precisa ser enviado como resposta à figurinha.'
        : renameOnly
          ? '⚠️ Responda directamente à *figurinha* com /rename e o texto que deseja destacar.'
          : '⚠️ Responda directamente à *figurinha* com /renomearfig e a descrição desejada.',
    }, { quoted: msg });
    return false;
  }

  try {
    const downloader = dependencies.downloadMediaMessage || downloadMediaMessage;
    const quotedMsg = buildQuotedMessage(jid, contextInfo, quoted);
    const downloaded = await downloader(
      quotedMsg,
      'buffer',
      {},
      { logger, reuploadRequest: sock.updateMediaMessage },
    );
    const sticker = Buffer.isBuffer(downloaded) ? downloaded : Buffer.from(downloaded || []);

    if (
      sticker.length < 100 ||
      sticker.toString('ascii', 0, 4) !== 'RIFF' ||
      sticker.toString('ascii', 8, 12) !== 'WEBP'
    ) {
      throw new Error('A mídia respondida não é uma figurinha WebP válida.');
    }

    const senderJid = msg && msg.key && (msg.key.participant || msg.key.remoteJid);
    const creatorName = String(author || (msg && msg.pushName) || '').trim() || 'Participante';

    // Figurinhas sonoras guardam o áudio dentro do próprio StickerMessage.
    // Baixar apenas o WebP preserva a animação, mas remove a faixa de áudio.
    const embeddedAudio = quotedContent.stickerMessage.audioMessage || null;
    const stickerPayload = createTicoStickerMessage(
      sticker,
      renameOnly
        ? { packName: description, packPublisher: 'Tico Bot' }
        : { description, creatorName },
    );

    if (embeddedAudio) {
      const audioQuotedMsg = buildQuotedMessage(jid, contextInfo, {
        audioMessage: embeddedAudio,
      });
      const downloadedAudio = await downloader(
        audioQuotedMsg,
        'buffer',
        {},
        { logger, reuploadRequest: sock.updateMediaMessage },
      );
      const audioBuffer = Buffer.isBuffer(downloadedAudio)
        ? downloadedAudio
        : Buffer.from(downloadedAudio || []);

      if (audioBuffer.length < 100) {
        throw new Error('O áudio incorporado na figurinha está vazio ou inválido.');
      }

      stickerPayload.stickerAudio = {
        audio: audioBuffer,
        ...(Number.isFinite(Number(embeddedAudio.seconds)) && Number(embeddedAudio.seconds) > 0
          ? { seconds: Number(embeddedAudio.seconds) }
          : {}),
        mimetype: embeddedAudio.mimetype || 'audio/ogg; codecs=opus',
      };
    }

    await sock.sendMessage(jid, stickerPayload);

    if (senderJid) registrarSticker(senderJid, jid, stickerCount);
    await sock.sendMessage(jid, { react: { text: '✅', key: msg.key } });
    return true;
  } catch (error) {
    logError(
      creatorOnly ? 'handleRoubarFig' : renameOnly ? 'handleRenameSticker' : 'handleRenomearFig',
      error,
      creatorOnly ? 'Falha ao copiar a figurinha com o autor do comando' : 'Falha ao actualizar os metadados da figurinha',
    );
    await sock.sendMessage(jid, {
      text: creatorOnly
        ? '❌ Não consegui copiar essa figurinha. Tente responder novamente a uma figurinha válida.'
        : renameOnly
          ? '❌ Não consegui aplicar o novo nome aos metadados da figurinha.'
          : '❌ Não consegui renomear essa figurinha. Tente responder novamente a uma figurinha válida.',
    }, { quoted: msg });
    return false;
  }
}

async function handleRoubarFig(sock, msg, content, jid, caption, author, stickerCount, dependencies = {}) {
  return handleRenomearFig(
    sock,
    msg,
    content,
    jid,
    caption,
    author,
    stickerCount,
    { ...dependencies, creatorOnly: true },
  );
}

async function handleRenameSticker(sock, msg, content, jid, caption, author, stickerCount, dependencies = {}) {
  return handleRenomearFig(
    sock,
    msg,
    content,
    jid,
    caption,
    author,
    stickerCount,
    { ...dependencies, renameOnly: true },
  );
}

module.exports = {
  MAX_DESCRIPTION_LENGTH,
  buildQuotedMessage,
  handleRenomearFig,
  handleRoubarFig,
  handleRenameSticker,
};
