'use strict';

const {
  classifyMessageTypes,
  getMessageContentLayers,
  unwrapMessageContent,
} = require('../../utils/message-content');
const {
  extractMessageTextForLinkDetection,
} = require('./anti-link-message');
const { isGroupStatusMessage, isGroupStatusAddon, getStatusMention } = require('@whiskeysockets/baileys');
const {
  combineModerationModes,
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
  { command: 'antistatus', title: 'Anti-Status do Grupo', icon: '📣', activeField: 'antiStatusGrupoAtivo', modeField: 'antiStatusGrupoMode', category: 'status' },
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

const STATUS_NON_POST_TYPES = new Set([
  'groupStatusMentionMessage',
  'statusMentionMessage',
  'statusNotificationMessage',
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
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizarPalavraProibida(value) {
  const normalized = normalizarTextoPalavra(value);
  return normalized.length >= 2 ? normalized : '';
}

/**
 * Gera apenas plurais portugueses previsiveis. A correspondencia continua
 * limitada a palavras inteiras, sem aplicar stemming ou aproximacao fonetica.
 */
function gerarVariantesPalavraProibida(word) {
  const compactWord = word.replace(/\s+/g, '');
  if (!compactWord) return [];

  const variants = new Set([compactWord]);
  let plurals = [];

  if (compactWord.endsWith('ao')) {
    const stem = compactWord.slice(0, -2);
    plurals = [stem + 'oes', stem + 'aos', stem + 'aes'];
  } else if (compactWord.endsWith('m')) {
    plurals = [compactWord.slice(0, -1) + 'ns'];
  } else if (/[rz]$/.test(compactWord)) {
    plurals = [compactWord + 'es'];
  } else if (!/[sx]$/.test(compactWord)) {
    plurals = [compactWord + 's'];
  }

  for (const plural of plurals) {
    if (plural.length >= 2) variants.add(plural);
  }

  return [...variants];
}

/**
 * Aceita letras repetidas como disfarce sem eliminar letras obrigatorias
 * da palavra configurada (ex.: "carrrro" pode ser "carro", mas "caro" nao).
 */
function criarPadraoPalavraProibida(word) {
  const runs = word.match(/(.)\1*/g) || [];
  const expression = runs.map(run => {
    const char = run[0].replace(/[.*+?^$()|[\]\\{}]/g, '\\$&');
    if (run.length > 1) return char + '{' + run.length + ',}';
    if ('aeiou'.includes(char)) return char + '+';

    // Uma consoante duplicada pode mudar a palavra ("caro" vs "carro").
    // Só aceitamos alongamento excepcional de consoantes em 3+ ocorrências.
    return char + '(?:' + char + '{2,})?';
  }).join('\\s*');

  return new RegExp('(?:^|\\s)' + expression + '(?=$|\\s)', 'u');
}
/** Detecta palavras inteiras com acentos, leetspeak, homoglifos e fragmentacao. */
function correspondePalavraProibida(texto, palavras = []) {
  const normalizedText = normalizarTextoPalavra(texto);
  if (!normalizedText) return null;

  for (const rawWord of Array.isArray(palavras) ? palavras : []) {
    const word = normalizarPalavraProibida(rawWord);
    if (!word) continue;

    for (const variant of gerarVariantesPalavraProibida(word)) {
      if (criarPadraoPalavraProibida(variant).test(normalizedText)) {
        return rawWord;
      }
    }
  }

  return null;
}
function isGroupStatusPost(message) {
  if (!message || typeof message !== 'object') return false;

  // Uma publicação pessoal ou de canal nunca vira Status de grupo apenas
  // porque foi citada, encaminhada ou recebida dentro de uma conversa.
  if (message.statusKind && message.statusKind !== 'group') return false;
  const remoteJid = message.key?.remoteJid;
  if (typeof remoteJid === 'string' && !remoteJid.endsWith('@g.us')) return false;

  const payload = message.message && typeof message.message === 'object'
    ? message.message
    : message;
  const layers = getMessageContentLayers(payload);
  const hasNonPostEvent = layers.some(layer =>
    Object.keys(layer).some(type => STATUS_NON_POST_TYPES.has(type) || STATUS_ADDON_TYPES.has(type))
  );
  if (hasNonPostEvent) return false;

  const effectiveContent = unwrapMessageContent(payload);
  const isAddon = Object.keys(effectiveContent || {}).some(type => STATUS_ADDON_TYPES.has(type)) ||
    (typeof isGroupStatusAddon === 'function' && isGroupStatusAddon(effectiveContent));
  if (isAddon) return false;

  const hasStatusWrapper = layers.some(layer =>
    Object.prototype.hasOwnProperty.call(layer, 'groupStatusMessageV2') ||
    Object.prototype.hasOwnProperty.call(layer, 'groupStatusMessage')
  );
  if (hasStatusWrapper) return true;

  return message.statusKind === 'group' ||
    (typeof isGroupStatusMessage === 'function' && isGroupStatusMessage(message));
}

function getGroupStatusMention(message) {
  if (typeof getStatusMention !== 'function') return null;

  for (const layer of getMessageContentLayers(message)) {
    const mention = getStatusMention(layer);
    if (mention?.isGroupMention === true) return mention;
  }

  return null;
}

function isGroupStatusMention(message) {
  return getGroupStatusMention(message) !== null;
}

function obterViolacoesConteudo(cfgGrupo, content, originalMessage = null, options = {}) {
  const sourceMessage = originalMessage || content;
  const sourceContent = sourceMessage?.message && typeof sourceMessage.message === 'object'
    ? sourceMessage.message
    : sourceMessage || content;
  const categories = classifyMessageTypes(sourceMessage || sourceContent);
  // Anti-Status só reconhece uma publicação cujo JID de origem corresponde ao grupo configurado.
  const sourceGroupJid = sourceMessage?.key?.remoteJid;
  const belongsToExpectedGroup = typeof sourceGroupJid === 'string' &&
    sourceGroupJid.endsWith('@g.us') &&
    (!options?.groupJid || options.groupJid === sourceGroupJid);
  const isStatusFromThisGroup = belongsToExpectedGroup && isGroupStatusPost(sourceMessage);
  const isStatusMentionFromThisGroup = belongsToExpectedGroup && isGroupStatusMention(sourceMessage);

  if (isStatusFromThisGroup || isStatusMentionFromThisGroup) categories.add('status');
  else categories.delete('status');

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
  return combineModerationModes(violations.map(violation => violation?.mode));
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
  deferConsequences = false,
}) {
  const statusMentionEvent = isGroupStatusMention(msg);
  if (!jid?.endsWith('@g.us') || (!senderJid && !statusMentionEvent) || msg?.key?.remoteJid !== jid) return false;

  const violations = obterViolacoesConteudo(cfgGrupo, content, msg, { isCommand, groupJid: jid });
  if (!violations.length) return false;

  let ehAdmin = false;
  if (senderJid) {
    if (typeof isAdmin !== 'function') return false;
    try {
      ehAdmin = await isAdmin(sock, jid, senderJid, senderAlternateJids);
    } catch {
      return false;
    }
  }
  if (ehAdmin) return false;

  let participant = null;
  if (senderJid && typeof getVerifiedGroupParticipant === 'function') {
    try {
      participant = await getVerifiedGroupParticipant(sock, jid, senderJid);
    } catch {
      return false;
    }
  }

  const mode = combinarConsequencias(violations);
  if (!mode) return false;

  // A notificação de menção pode chegar sem um participante local verificável
  // (o autor do status pode nem fazer parte do grupo). Nesse caso, apagamos
  // somente a notificação quando o modo configurado inclui exclusão; nunca
  // tentamos advertir ou remover uma identidade não confirmada.
  if (!participant?.id) {
    if (!statusMentionEvent || !['del', 'adv_del', 'ban'].includes(mode)) return false;
    const result = await applyModerationConsequence({
      sock,
      msg,
      jid,
      mode: 'del',
      failureLabel: 'Anti-Status — menção de status',
    });
    return result.deleted;
  }

  const participantJid = participant.id;
  const titles = [...new Set(violations.map(item => item.title))];
  const reason = titles.join(', ');
  if (deferConsequences) {
    return {
      handled: true,
      source: 'content-filters',
      mode,
      filterTitle: reason,
      titles,
      reason,
      participant,
      participantJid,
      groupStatus: isGroupStatusPost(msg) && msg?.key?.remoteJid === jid,
    };
  }
  const participantTag = '@' + participantJid.split('@')[0].split(':')[0];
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
    groupStatus: isGroupStatusPost(msg) && msg?.key?.remoteJid === jid,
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
  isGroupStatusMention,
  normalizarTextoPalavra,
  normalizarPalavraProibida,
  correspondePalavraProibida,
  isGroupStatusPost,
  obterViolacoesConteudo,
  combinarConsequencias,
  processContentModerationMessage,
};
