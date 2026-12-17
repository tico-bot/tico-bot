'use strict';

const {
  classifyMessageTypes,
  getMessageContentLayers,
  unwrapMessageContent,
} = require('../../utils/message-content');
const {
  extractMessageTextForLinkDetection,
} = require('./anti-link-message');
const { isGroupStatusMessage, isGroupStatusAddon } = require('@whiskeysockets/baileys');
const {
  normalizeModerationMode,
  applyModerationConsequence,
} = require('./moderation-consequence');

const CONTENT_FILTERS = Object.freeze([
  { command: 'antipalavra', title: 'Anti-Palavrão', icon: '🤬', activeField: 'antiPalavraAtivo', modeField: 'antiPalavraMode', wordsField: 'antiPalavrasProibidas', category: 'word' },
  { command: 'antivideo', title: 'Anti-Vídeo', icon: '🎞️', activeField: 'antiVideoAtivo', modeField: 'antiVideoMode', category: 'video' },
  { command: 'antiimg', title: 'Anti-Imagem', icon: '🖼️', activeField: 'antiImgAtivo', modeField: 'antiImgMode', category: 'image' },
  { command: 'antiaudio', title: 'Anti-Áudio', icon: '🎧', activeField: 'antiAudioAtivo', modeField: 'antiAudioMode', category: 'audio' },
  { command: 'antidoc', title: 'Anti-Documento', icon: '📄', activeField: 'antiDocAtivo', modeField: 'antiDocMode', category: 'document' },
  { command: 'anticontato', title: 'Anti-Contato', icon: '👤', activeField: 'antiContatoAtivo', modeField: 'antiContatoMode', category: 'contact' },
  { command: 'antisticker', title: 'Anti-Figurinha', icon: '🧩', activeField: 'antiStickerAtivo', modeField: 'antiStickerMode', category: 'sticker' },
  { command: 'antiloc', title: 'Anti-Localização', icon: '📍', activeField: 'antiLocAtivo', modeField: 'antiLocMode', category: 'location' },
  { command: 'anticatalogo', title: 'Anti-Catálogo', icon: '🛍️', activeField: 'antiCatalogoAtivo', modeField: 'antiCatalogoMode', category: 'catalog' },
  { command: 'antistatusgrupo', title: 'Anti-Status do Grupo', icon: '📣', activeField: 'antiStatusGrupoAtivo', modeField: 'antiStatusGrupoMode', category: 'status' },
]);

const LEET_MAP = Object.freeze({
  '@': 'a', '4': 'a',
  '8': 'b',
  '3': 'e',
  '6': 'g', '9': 'g',
  '1': 'i', '!': 'i',
  '0': 'o',
  '5': 's', '$': 's',
  '2': 'z',
  '7': 't',
});

const CONFUSABLE_MAP = Object.freeze({
  'а': 'a', 'в': 'b', 'с': 'c', 'ԁ': 'd', 'е': 'e',
  'һ': 'h', 'і': 'i', 'ј': 'j', 'к': 'k', 'м': 'm',
  'ո': 'n', 'о': 'o', 'р': 'p', 'ԛ': 'q', 'ѕ': 's',
  'т': 't', 'υ': 'u', 'х': 'x', 'у': 'y', 'ӏ': 'l',
  'ⅼ': 'l', 'Ԍ': 'g', 'ԍ': 'g',
  'α': 'a', 'β': 'b', 'ε': 'e', 'ι': 'i', 'κ': 'k',
  'μ': 'm', 'ν': 'v', 'ο': 'o', 'ρ': 'p', 'τ': 't',
  'χ': 'x', 'ϲ': 'c', 'ϳ': 'j',
});

const INVISIBLE_WORD_CHARS = /[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
const STATUS_ADDON_TYPES = new Set([
  'reactionMessage',
  'encReactionMessage',
  'protocolMessage',
  'pollUpdateMessage',
  'encCommentMessage',
  'commentMessage',
  'encEventResponseMessage',
  'secretEncryptedMessage',
  'keepInChatMessage',
  'pinInChatMessage',
  'senderKeyDistributionMessage',
]);

function normalizarTextoPalavra(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(INVISIBLE_WORD_CHARS, '')
    .toLowerCase()
    .replace(/[\u0400-\u04ff\u0370-\u03ff]/g, char => CONFUSABLE_MAP[char] || char)
    .replace(/(?<=[a-z0-9])!(?=[a-z0-9])/g, 'i')
    .replace(/[@43105$72689]/g, char => LEET_MAP[char] || char)
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/([a-z0-9])\1+/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizarPalavraProibida(value) {
  const normalized = normalizarTextoPalavra(value);
  return normalized.length >= 2 ? normalized : '';
}

/** Detecta palavras inteiras mesmo quando há espaços, pontuação, leetspeak ou homoglifos. */
function correspondePalavraProibida(texto, palavras = []) {
  const normalizedText = normalizarTextoPalavra(texto);
  if (!normalizedText) return null;

  for (const rawWord of Array.isArray(palavras) ? palavras : []) {
    const word = normalizarPalavraProibida(rawWord);
    if (!word) continue;

    const compactWord = word.replace(/\s+/g, '');
    if (!compactWord) continue;

    const expression = compactWord
      .split('')
      .map(char => char.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&'))
      .join('\\s*');
    const pattern = new RegExp('(?:^|\\s)' + expression + '(?=$|\\s)', 'u');

    if (pattern.test(normalizedText)) return rawWord;
  }

  return null;
}

function isGroupStatusPost(message) {
  if (!message || typeof message !== 'object') return false;

  const payload = message.message && typeof message.message === 'object'
    ? message.message
    : message;
  const layers = getMessageContentLayers(payload);
  const hasStatusWrapper = layers.some(layer =>
    Object.prototype.hasOwnProperty.call(layer, 'groupStatusMessageV2') ||
    Object.prototype.hasOwnProperty.call(layer, 'groupStatusMessage')
  );
  if (hasStatusWrapper) return true;

  const markedAsGroupStatus = message.statusKind === 'group' ||
    (typeof isGroupStatusMessage === 'function' && isGroupStatusMessage(message));
  if (!markedAsGroupStatus) return false;

  const effectiveContent = unwrapMessageContent(payload);
  const isAddon = Object.keys(effectiveContent || {}).some(type => STATUS_ADDON_TYPES.has(type));
  return !isAddon && !(typeof isGroupStatusAddon === 'function' && isGroupStatusAddon(effectiveContent));
}

function obterViolacoesConteudo(cfgGrupo, content, originalMessage = null, options = {}) {
  const sourceMessage = originalMessage || content;
  const sourceContent = sourceMessage?.message && typeof sourceMessage.message === 'object'
    ? sourceMessage.message
    : sourceMessage || content;
  const categories = classifyMessageTypes(sourceMessage || sourceContent);

  if (isGroupStatusPost(sourceMessage)) categories.add('status');

  const violations = [];
  const isCommand = options?.isCommand === true;

  for (const filter of CONTENT_FILTERS) {
    if (cfgGrupo?.[filter.activeField] !== true) continue;

    if (filter.category === 'word') {
      if (isCommand) continue;
      const words = Array.isArray(cfgGrupo?.[filter.wordsField]) ? cfgGrupo[filter.wordsField] : [];
      if (!words.length) continue;
      const texto = extractMessageTextForLinkDetection(sourceContent);
      const found = correspondePalavraProibida(texto, words);
      if (found) violations.push({ ...filter, mode: cfgGrupo?.[filter.modeField], matchedWord: found });
      continue;
    }

    if (categories.has(filter.category)) {
      violations.push({ ...filter, mode: cfgGrupo?.[filter.modeField] });
    }
  }

  return violations;
}

function combinarConsequencias(violations = []) {
  const actions = { delete: false, warn: false, ban: false };
  for (const violation of violations) {
    const mode = normalizeModerationMode(violation?.mode, 'adv_del');
    if (mode === 'ban') actions.ban = true;
    else if (mode === 'del') actions.delete = true;
    else if (mode === 'adv') actions.warn = true;
    else if (mode === 'adv_del') {
      actions.delete = true;
      actions.warn = true;
    }
  }

  if (actions.ban) return 'ban';
  if (actions.delete && actions.warn) return 'adv_del';
  if (actions.warn) return 'adv';
  return actions.delete ? 'del' : null;
}

async function processContentModerationMessage({
  sock,
  msg,
  content,
  jid,
  senderJid,
  senderAlternateJids = [],
  cfgGrupo = null,
  isCommand = false,
  isAdmin,
  getVerifiedGroupParticipant,
  resolveDisplayName,
  contactNames = {},
}) {
  if (!jid?.endsWith('@g.us') || !senderJid) return false;

  const violations = obterViolacoesConteudo(cfgGrupo, content, msg, { isCommand });
  if (!violations.length) return false;

  let ehAdmin = true;
  if (typeof isAdmin === 'function') {
    try {
      ehAdmin = await isAdmin(sock, jid, senderJid, senderAlternateJids);
    } catch {
      return false;
    }
  }
  if (ehAdmin) return false;

  let participant = null;
  if (typeof getVerifiedGroupParticipant === 'function') {
    try {
      participant = await getVerifiedGroupParticipant(sock, jid, senderJid);
    } catch {
      return false;
    }
  }
  if (!participant?.id) return false;

  const mode = combinarConsequencias(violations);
  if (!mode) return false;

  const participantJid = participant.id;
  const participantTag = '@' + participantJid.split('@')[0].split(':')[0];
  const titles = [...new Set(violations.map(item => item.title))];
  const reason = titles.join(', ');

  let nome = participantTag;
  if (typeof resolveDisplayName === 'function') {
    try {
      nome = await resolveDisplayName(participantJid, sock, contactNames, {
        candidateJids: senderAlternateJids,
        preferredName: participant.notify || participant.name,
        fallback: participantTag,
      }) || participantTag;
    } catch {
      nome = participantTag;
    }
  }

  const warningText = mode === 'adv_del'
    ? '🚫 *REGRA VIOLADA:* ' + reason + '. A mensagem de ' + participantTag + ' foi apagada. Advertência automática.'
    : '⚠️ *ADVERTÊNCIA:* ' + participantTag + '. Conteúdo proibido: *' + reason + '*.' ;

  const result = await applyModerationConsequence({
    sock,
    msg,
    jid,
    mode,
    participantJid,
    warningText,
    mentions: [participantJid],
    failureLabel: reason,
  });

  if (mode === 'ban') {
    const text = result.removed
      ? (result.deleted
          ? '🚫 ' + nome + ' foi removido(a) por violar: *' + reason + '*. Mensagem apagada.'
          : '🚫 ' + nome + ' foi removido(a) por violar: *' + reason + '*. A mensagem não pôde ser apagada.')
      : '⚠️ Violação de *' + reason + '* por ' + participantTag + '. O WhatsApp não confirmou a remoção. ' +
        (result.deleted ? 'Mensagem apagada.' : 'Não foi possível apagar a mensagem.');
    await sock.sendMessage(jid, {
      text,
      mentions: [participantJid],
    }, { quoted: msg }).catch(error => {
      console.warn('[ContentModeration] Não consegui enviar o resultado da moderação:', error?.message || error);
    });
  }

  return true;
}

module.exports = {
  CONTENT_FILTERS,
  normalizarTextoPalavra,
  normalizarPalavraProibida,
  correspondePalavraProibida,
  isGroupStatusPost,
  obterViolacoesConteudo,
  combinarConsequencias,
  processContentModerationMessage,
};
