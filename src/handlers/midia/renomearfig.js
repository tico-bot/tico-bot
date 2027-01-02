'use strict';

const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const { unwrapMessageContent } = require('../../utils/messaging/message-content');
const { createTicoStickerMessage } = require('../../utils/sticker-metadata');
const {
  buildQuotedMessage,
  getCachedSoundStickerForQuote,
  sendStickerWithSound,
} = require('../../services/tico-media/sound-sticker');
const { contarSticker: registrarSticker } = require('../../utils/persistence');
const { logError } = require('../../utils/logging');

const logger = { level: 'silent' };
const MAX_DESCRIPTION_LENGTH = 120;

/**
 * Aplica uma descrição personalizada a uma figurinha citada.
 * O identificador Tico e o telefone oficial são sempre preservados no EXIF.
 */
async function handleRenomearFig(sock, msg, content, jid, caption, author, stickerCount, dependencies = {}) {
  const description = String(caption || '')
    .trim()
    .replace(/^\S+\s*/, '')
    .trim();

  const creatorOnly = dependencies.creatorOnly === true;
  const renameOnly = dependencies.renameOnly === true;
  const saved = renameOnly && !description && dependencies.autoRename?.packName ? dependencies.autoRename : null;
  if ((!creatorOnly && !description && !saved) || (creatorOnly && description.length > 0)) {
    await sock.sendMessage(jid, {
      text: creatorOnly
        ? '🎭 Responda diretamente à figurinha com /roubarfig. A cópia manterá o pacote oficial do Tico e registrará seu nome em *Feito por:*.'
        : renameOnly
          ? '🏷️ Responda a uma figurinha com:\n!rename Seu texto\n\nSeu texto ficará em destaque nos metadados e, abaixo, aparecerá apenas *Tico Bot*.'
          : '✏️ Responda a uma figurinha com:\n/rename Minha descrição\n\nO nome e o número do Tico serão preservados. Também será incluído: Feito por: seu nome.',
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
          : '⚠️ Responda directamente à *figurinha* com /rename e a descrição desejada.',
    }, { quoted: msg });
    return false;
  }

  let stickerSent = false;
  try {
    const downloader = dependencies.downloadMediaMessage || downloadMediaMessage;
    const cachedSoundSticker = getCachedSoundStickerForQuote(jid, contextInfo);
    // Usa também a mensagem original para baixar o WebP: a citação pode ter perdido
    // o áudio e a chave original é necessária quando a figurinha foi enviada pelo Tico.
    const quotedMsg = cachedSoundSticker
      ? { key: cachedSoundSticker.key, message: { stickerMessage: quotedContent.stickerMessage } }
      : buildQuotedMessage(jid, contextInfo, quoted);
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

    // O WhatsApp Web pode remover audioMessage da citação. Nesse caso,
    // recuperamos a referência da mensagem original guardada no evento upsert.
    // A chave e os metadados da mensagem original são preferidos à citação reconstruída.
    const stickerPayload = createTicoStickerMessage(
      sticker,
      renameOnly
        ? (saved || { packName: description, packPublisher: 'Tico Bot' })
        : { description, creatorName },
    );

    const commandLabel = creatorOnly ? '/roubarfig' : '/rename';
    await sendStickerWithSound({
      sock,
      jid,
      contextInfo,
      quotedContent,
      stickerPayload,
      downloader,
      cachedSoundSticker,
      logger,
      commandLabel,
    });
    stickerSent = true;

    // A figurinha já foi enviada. Estatísticas e reacção são etapas auxiliares:
    // uma falha nelas nunca deve ser apresentada como falha ao renomear.
    if (senderJid) {
      try {
        const registerSticker = dependencies.registrarSticker || registrarSticker;
        await registerSticker(senderJid, jid, stickerCount);
      } catch (error) {
        try {
          logError('handleRenameStickerStats', error, 'A figurinha foi enviada, mas o contador não pôde ser actualizado');
        } catch { /* logging must not change the send result */ }
      }
    }

    try {
      await sock.sendMessage(jid, { react: { text: '✅', key: msg.key } });
    } catch (error) {
      try {
        logError('handleRenameStickerReaction', error, 'A figurinha foi enviada, mas a reacção de confirmação falhou');
      } catch { /* logging must not change the send result */ }
    }
    return true;
  } catch (error) {
    if (stickerSent) {
      try {
        logError(
          creatorOnly ? 'handleRoubarFig' : renameOnly ? 'handleRenameSticker' : 'handleRenomearFig',
          error,
          'A figurinha já foi enviada; uma etapa secundária falhou',
        );
      } catch { /* do not report a sent sticker as a failed rename */ }
      return true;
    }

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
