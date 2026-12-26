'use strict';

const { getMessageContentLayers } = require('../../utils/message-content');

// Formatação invisível pode ser inserida no meio de uma URL para escapar
// de filtros textuais. A remoção ocorre somente na cópia usada pela análise.
const INVISIBLE_FORMATTING_CHARS = /[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
const PORTUGUESE_CONNECTORS_AFTER_PONTO = new Set([
  'com', 'de', 'do', 'da', 'dos', 'das', 'em', 'no', 'na', 'nos', 'nas',
  'num', 'numa', 'nuns', 'numas', 'ao', 'aos', 'a', 'o', 'os', 'as',
  'um', 'uma', 'uns', 'umas',
]);

const COMMON_DOMAIN_SUFFIXES = new Set([
  'com', 'net', 'org', 'edu', 'gov', 'mil', 'int', 'br', 'pt', 'uk', 'us',
  'ca', 'au', 'de', 'fr', 'es', 'it', 'nl', 'eu', 'io', 'co', 'me', 'tv',
  'xyz', 'online', 'site', 'app', 'dev', 'ai', 'info', 'biz', 'shop', 'store',
  'tech', 'cloud', 'blog', 'news', 'digital', 'pro',
]);

// Palavras comuns imediatamente antes de "ponto" indicam uma expressão em
// português, não um endereço ("no ponto com calma", "um ponto final").
const PORTUGUESE_WORDS_BEFORE_PONTO = new Set([
  'a', 'ao', 'aos', 'as', 'com', 'da', 'das', 'de', 'do', 'dos', 'em',
  'na', 'nas', 'no', 'nos', 'num', 'numa', 'nuns', 'numas', 'o', 'os',
  'um', 'uma', 'uns', 'umas', 'meu', 'minha', 'meus', 'minhas', 'este',
  'esta', 'estes', 'estas', 'esse', 'essa', 'esses', 'essas', 'aquele',
  'aquela', 'aqueles', 'aquelas', 'algum', 'alguma', 'alguns', 'algumas',
  'cada', 'qualquer', 'outro', 'outra', 'outros', 'outras',
]);

const LINK_TEXT_FIELDS = new Set([
  'conversation',
  'text',
  'caption',
  'title',
  'description',
  'canonicalUrl',
  'matchedText',
  'url',
  'sourceUrl',
  'vcard',
  'fileName',
  'address',
  'name',
  'comment',
  'body',
  'footer',
  'hydratedContentText',
  'hydratedFooterText',
  'displayText',
  'buttonParamsJson',
  'groupName',
  'groupSubject',
  'orderTitle',
  'optionName',
  'question',
  'pollName',
  'originalUrl',
  'unconsentedUsersUrl',
  'consentedUsersUrl',
  'redirectUrl',
  'deepLink',
  'merchantUrl',
  'destinationUrl',
  'paymentNoteMsgBody',
  'clientUrl',
  'qrUrl',
]);

// Alguns formatos de pagamento usam uma nota como string direta, em vez de
// encapsul?-la num objeto Message do protocolo. Limitamos a leitura aos campos
// pr?prios dos payloads de pagamento para n?o varrer metadados arbitr?rios.
const PAYMENT_NOTE_MESSAGE_FIELDS = new Set([
  'requestPaymentMessage',
  'sendPaymentMessage',
]);

const SKIP_FIELDS = new Set([
  'quotedMessage',
  'messageContextInfo',
  'jpegThumbnail',
  'pngThumbnail',
  'thumbnail',
  'mediaKey',
  'fileSha256',
  'fileEncSha256',
  'firstScanSidecar',
  'scansSidecar',
  'streamingSidecar',
]);

const MEDIA_MESSAGE_FIELDS = new Set([
  'imageMessage',
  'videoMessage',
  'audioMessage',
  'documentMessage',
  'stickerMessage',
]);

const PAYMENT_METADATA_JSON_MAX_LENGTH = 16000;
const PAYMENT_METADATA_MAX_DEPTH = 10;
const PAYMENT_METADATA_MAX_NODES = 500;
const PAYMENT_URL_FIELD_PATTERN = /(?:^|_)(?:url|uri|href|link)$/i;

function isPaymentUrlField(key) {
  const normalized = String(key || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/-/g, '_')
    .toLowerCase();
  return PAYMENT_URL_FIELD_PATTERN.test(normalized);
}

function parsePaymentMetadataJson(value) {
  if (typeof value === 'string') {
    const json = value.trim();
    if (!json || json.length > PAYMENT_METADATA_JSON_MAX_LENGTH) {
      return { parsed: false, value: null };
    }

    try {
      const parsed = JSON.parse(json);
      return parsed && typeof parsed === 'object'
        ? { parsed: true, value: parsed }
        : { parsed: false, value: null };
    } catch {
      return { parsed: false, value: null };
    }
  }

  return value && typeof value === 'object'
    ? { parsed: true, value }
    : { parsed: false, value: null };
}

/**
 * Lê apenas os dois payloads JSON documentados pelo protocolo para links de
 * pagamento. Não percorre tokens, IDs, valores ou outros dados financeiros.
 */
function inspectPaymentMetadata(messageContent) {
  const layers = getMessageContentLayers(messageContent);
  const payloads = [];
  const diagnostics = {
    hasPaymentLinkMetadata: false,
    hasPaymentExtendedMetadata: false,
    providerParamsPresent: false,
    providerParamsParsed: false,
    messageParamsPresent: false,
    messageParamsParsed: false,
    urlFieldNames: [],
    urlFieldCount: 0,
  };
  const visited = new WeakSet();
  let visitedNodes = 0;

  function visit(value, depth = 0) {
    if (
      !value ||
      typeof value !== 'object' ||
      depth > PAYMENT_METADATA_MAX_DEPTH ||
      visitedNodes >= PAYMENT_METADATA_MAX_NODES ||
      visited.has(value) ||
      value instanceof Uint8Array
    ) return;

    visited.add(value);
    visitedNodes += 1;

    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1);
      return;
    }

    if (value.paymentLinkMetadata && typeof value.paymentLinkMetadata === 'object') {
      diagnostics.hasPaymentLinkMetadata = true;
      const paramsJson = value.paymentLinkMetadata.provider?.paramsJson;
      if (paramsJson != null) {
        diagnostics.providerParamsPresent = true;
        payloads.push({ kind: 'providerParams', value: paramsJson });
      }
    }

    if (value.paymentExtendedMetadata && typeof value.paymentExtendedMetadata === 'object') {
      diagnostics.hasPaymentExtendedMetadata = true;
      const messageParamsJson = value.paymentExtendedMetadata.messageParamsJson;
      if (messageParamsJson != null) {
        diagnostics.messageParamsPresent = true;
        payloads.push({ kind: 'messageParams', value: messageParamsJson });
      }
    }

    for (const [key, child] of Object.entries(value)) {
      if (SKIP_FIELDS.has(key) || !child || typeof child !== 'object') continue;
      visit(child, depth + 1);
    }
  }

  for (const layer of layers) visit(layer);

  const urlFieldNames = new Set();
  for (const payload of payloads) {
    const parsed = parsePaymentMetadataJson(payload.value);
    if (payload.kind === 'providerParams') diagnostics.providerParamsParsed ||= parsed.parsed;
    if (payload.kind === 'messageParams') diagnostics.messageParamsParsed ||= parsed.parsed;
    if (!parsed.parsed) continue;

    const visitedJson = new WeakSet();
    let jsonNodes = 0;
    function visitJson(value, key = '', depth = 0) {
      if (
        !value ||
        typeof value !== 'object' ||
        depth > PAYMENT_METADATA_MAX_DEPTH ||
        jsonNodes >= PAYMENT_METADATA_MAX_NODES ||
        visitedJson.has(value)
      ) return;

      visitedJson.add(value);
      jsonNodes += 1;
      if (Array.isArray(value)) {
        for (const item of value) visitJson(item, key, depth + 1);
        return;
      }

      for (const [childKey, child] of Object.entries(value)) {
        if (typeof child === 'string' && isPaymentUrlField(childKey) && child.trim()) {
          diagnostics.urlFieldCount += 1;
          urlFieldNames.add(childKey);
        } else if (child && typeof child === 'object') {
          visitJson(child, childKey, depth + 1);
        }
      }
    }
    visitJson(parsed.value);
  }

  diagnostics.urlFieldNames = [...urlFieldNames].sort();
  return { payloads, diagnostics };
}

function extractPaymentMetadataUrls(messageContent) {
  const { payloads } = inspectPaymentMetadata(messageContent);
  const urls = [];
  const unique = new Set();

  for (const payload of payloads) {
    const parsed = parsePaymentMetadataJson(payload.value);
    if (!parsed.parsed) continue;

    const visited = new WeakSet();
    let visitedNodes = 0;
    function visit(value, key = '', depth = 0) {
      if (
        !value ||
        typeof value !== 'object' ||
        depth > PAYMENT_METADATA_MAX_DEPTH ||
        visitedNodes >= PAYMENT_METADATA_MAX_NODES ||
        visited.has(value)
      ) return;

      visited.add(value);
      visitedNodes += 1;
      if (Array.isArray(value)) {
        for (const item of value) visit(item, key, depth + 1);
        return;
      }

      for (const [childKey, child] of Object.entries(value)) {
        if (typeof child === 'string' && isPaymentUrlField(childKey) && child.trim()) {
          const candidate = child.trim();
          if (!unique.has(candidate)) {
            unique.add(candidate);
            urls.push(candidate);
          }
        } else if (child && typeof child === 'object') {
          visit(child, childKey, depth + 1);
        }
      }
    }
    visit(parsed.value);
  }

  return urls;
}

/** Retorna apenas um resumo estrutural; nunca inclui URLs ou valores do pagamento. */
function getPaymentLinkMetadataDiagnostics(messageContent) {
  return inspectPaymentMetadata(messageContent).diagnostics;
}

function normalizarTextoParaDeteccaoLinks(value, diagnostics = null) {
  if (typeof value !== 'string') return '';

  const original = value;
  let normalized = original.normalize('NFKC');
  const nfkcAlterouTexto = normalized !== original;
  const invisiblePattern = new RegExp(INVISIBLE_FORMATTING_CHARS.source, 'g');
  const esquemasObfuscados = (normalized.match(/\bhxxps?:\/\//gi) || []).length;
  const caracteresFormatacaoInvisivel = (normalized.match(invisiblePattern) || []).length;
  const separadoresEntreColchetes =
    (normalized.match(/[\[(]\s*(?:\.|dot|ponto)\s*[\])]/gi) || []).length;
  const separadoresEntreChaves =
    (normalized.match(/\{\s*(?:\.|dot|ponto)\s*\}/gi) || []).length;
  let separadoresDominioObfuscados = separadoresEntreColchetes + separadoresEntreChaves;

  normalized = normalized
    .replace(INVISIBLE_FORMATTING_CHARS, '')
    .replace(/\bhxxps?:\/\//gi, esquema => esquema.toLowerCase().startsWith('hxxps') ? 'https://' : 'http://')
    .replace(/[\[(]\s*(?:\.|dot|ponto)\s*[\])]/gi, '.')
    .replace(/\{\s*(?:\.|dot|ponto)\s*\}/gi, '.');

  // "site dot subdomínio dot com" pode exigir mais de uma passagem.
  // Em português, "ponto de ônibus", "ponto da rua" e expressões semelhantes
  // são texto comum. Só contamos os separadores que esta rotina efectivamente converte.
  for (let tentativa = 0; tentativa < 4; tentativa += 1) {
    let substituicoesNestaPassagem = 0;
    const next = normalized.replace(
      /([a-z0-9-])\s+(dot|ponto)\s+([a-z]{2,})(?=[\s/:?#]|$)/gi,
      (match, leftChar, separator, rightLabel, offset, source) => {
        if (separator.toLowerCase() === 'ponto') {
          const before = source.slice(0, offset + leftChar.length);
          const previousWord = before.match(/[\p{L}][\p{L}\p{M}-]*\s*$/u)?.[0]
            ?.trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
          if (previousWord && PORTUGUESE_WORDS_BEFORE_PONTO.has(previousWord)) return match;

          // Só converte "ponto" em separador quando a cadeia termina num
          // sufixo de domínio conhecido; "assunto ponto final" continua texto.
          const tail = source.slice(offset + match.length);
          const suffixes = [rightLabel.toLowerCase()];
          let remaining = tail;
          let nextSuffix;
          while ((nextSuffix = remaining.match(/^\s+(?:dot|ponto)\s+([a-z]{2,})(?=[\s/:?#]|$)/i))) {
            suffixes.push(nextSuffix[1].toLowerCase());
            remaining = remaining.slice(nextSuffix[0].length);
          }
          if (!COMMON_DOMAIN_SUFFIXES.has(suffixes[suffixes.length - 1])) return match;
          if (PORTUGUESE_CONNECTORS_AFTER_PONTO.has(rightLabel.toLowerCase()) &&
              /^\s+[\p{L}][\p{L}\p{M}-]*/u.test(tail)) return match;
        }
        substituicoesNestaPassagem += 1;
        return leftChar + '.' + rightLabel;
      },
    );
    separadoresDominioObfuscados += substituicoesNestaPassagem;
    if (next === normalized) break;
    normalized = next;
  }

  if (diagnostics && typeof diagnostics === 'object') {
    diagnostics.nfkcAlterouTexto = nfkcAlterouTexto;
    diagnostics.caracteresFormatacaoInvisivel = caracteresFormatacaoInvisivel;
    diagnostics.esquemasObfuscados = esquemasObfuscados;
    diagnostics.separadoresDominioObfuscados = separadoresDominioObfuscados;
  }
  return normalized;
}

function getLinkTextNormalizationDiagnostics(originalValue, normalizedValue = null, measuredDiagnostics = null) {
  const original = typeof originalValue === 'string' ? originalValue : '';
  const measured = measuredDiagnostics && typeof measuredDiagnostics === 'object'
    ? measuredDiagnostics
    : {};
  const normalized = typeof normalizedValue === 'string'
    ? normalizedValue
    : normalizarTextoParaDeteccaoLinks(original, measured);

  if (!measuredDiagnostics && typeof normalizedValue === 'string') {
    normalizarTextoParaDeteccaoLinks(original, measured);
  }

  return {
    textoAlterado: original !== normalized,
    nfkcAlterouTexto: Boolean(measured.nfkcAlterouTexto),
    caracteresFormatacaoInvisivel: Number(measured.caracteresFormatacaoInvisivel || 0),
    esquemasObfuscados: Number(measured.esquemasObfuscados || 0),
    separadoresDominioObfuscados: Number(measured.separadoresDominioObfuscados || 0),
    caracteresOriginais: original.length,
    caracteresNormalizados: normalized.length,
  };
}

function isGroupJid(value) {
  return typeof value === 'string' && /^[^@\s]+@g\.us$/i.test(value.trim());
}

function groupJidFromMention(mention) {
  if (isGroupJid(mention)) return mention.trim();
  if (!mention || typeof mention !== 'object') return null;
  const candidates = [mention.groupJid, mention.group_jid, mention.groupId, mention.jid, mention.id];
  return candidates.find(isGroupJid)?.trim() || null;
}

/**
 * Extrai somente campos textuais que podem ser exibidos/clicados no WhatsApp.
 * Isso inclui noteMessage dentro de RequestPaymentMessage/SendPaymentMessage,
 * mas ignora mídia binária, metadados de protocolo e mensagens citadas.
 */
function extractMessageTextForLinkDetection(messageContent, maxLength = 12000, diagnostics = null) {
  const layers = getMessageContentLayers(messageContent);
  const chunks = [];
  const visited = new WeakSet();
  const extractedFieldNames = new Set();
  let extractedFieldCount = 0;
  let totalLength = 0;
  let visitedNodes = 0;

  function visit(value, key = '', parentKey = '', depth = 0) {
    if (!value || depth > 14 || visitedNodes > 1200 || totalLength >= maxLength) return;

    if (typeof value === 'string') {
      const isMediaUrl = key === 'url' && MEDIA_MESSAGE_FIELDS.has(parentKey);
      const isPaymentNoteText =
        (key === 'noteMessage' && PAYMENT_NOTE_MESSAGE_FIELDS.has(parentKey)) ||
        ((key === 'note' || key === 'invoiceNote') && parentKey === 'invoiceMessage');
      const isTextField = LINK_TEXT_FIELDS.has(key) || isPaymentNoteText;
      if (!isMediaUrl && isTextField && value.trim()) {
        const remaining = maxLength - totalLength;
        const text = value.trim().slice(0, remaining);
        if (text) {
          chunks.push(text);
          extractedFieldNames.add(key);
          extractedFieldCount += 1;
          totalLength += text.length + 1;
        }
      }
      return;
    }

    if (typeof value !== 'object') return;
    if (visited.has(value)) return;
    visited.add(value);
    visitedNodes += 1;

    if (Array.isArray(value)) {
      for (const item of value) visit(item, key, parentKey, depth + 1);
      return;
    }

    for (const [childKey, child] of Object.entries(value)) {
      if (SKIP_FIELDS.has(childKey)) continue;
      visit(child, childKey, key, depth + 1);
    }
  }

  for (const layer of layers) visit(layer);

  // ExtendedTextMessage pode transportar URLs dentro de paramsJson ou
  // messageParamsJson, sem repeti-las no texto visível da mensagem.
  const paymentUrls = extractPaymentMetadataUrls(messageContent);
  for (const url of paymentUrls) {
    if (totalLength >= maxLength) break;
    const remaining = maxLength - totalLength;
    const text = url.slice(0, remaining);
    if (text) {
      chunks.push(text);
      extractedFieldNames.add('url-metadata-pagamento');
      extractedFieldCount += 1;
      totalLength += text.length + 1;
    }
  }

  const extractedText = chunks.join(' ');
  if (diagnostics && typeof diagnostics === 'object') {
    diagnostics.camposTextoExtraidos = [...extractedFieldNames].slice(0, 40);
    diagnostics.quantidadeCamposTexto = extractedFieldCount;
    diagnostics.caracteresExtraidos = extractedText.length;
    diagnostics.urlsExtraidasMetadadosPagamento = paymentUrls.length;
  }
  return extractedText;
}

/**
 * Retorna apenas referências estruturadas a OUTROS grupos.
 * mentionedJid e nonJidMentions são deliberadamente ignorados: marcar
 * pessoas ou usar @all, por si só, não é violação do Anti-Link.
 * Mensagens citadas também são ignoradas para não punir quem apenas responde
 * a uma mensagem antiga que continha uma referência externa.
 */
function extrairGruposMencionadosExternos(messageContent, currentGroupJid) {
  const layers = getMessageContentLayers(messageContent);
  const current = typeof currentGroupJid === 'string' ? currentGroupJid.trim().toLowerCase() : '';
  const found = new Set();
  const visited = new WeakSet();

  function visit(value, depth = 0) {
    if (!value || typeof value !== 'object' || depth > 12 || visited.has(value)) return;
    visited.add(value);

    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1);
      return;
    }

    if (value.groupMentions != null) {
      const mentions = Array.isArray(value.groupMentions) ? value.groupMentions : [value.groupMentions];
      for (const mention of mentions) {
        const groupJid = groupJidFromMention(mention);
        if (groupJid && groupJid.toLowerCase() !== current) found.add(groupJid);
      }
    }

    for (const [key, child] of Object.entries(value)) {
      if (SKIP_FIELDS.has(key) || key === 'groupMentions') continue;
      if (child && typeof child === 'object') visit(child, depth + 1);
    }
  }

  for (const layer of layers) visit(layer);
  return [...found];
}

/** Cartão nativo de convite é um link mesmo quando não há URL no texto. */
function hasNativeGroupInviteMessage(messageContent, currentGroupJid = null) {
  const layers = getMessageContentLayers(messageContent);
  const visited = new WeakSet();

  function visit(value, depth = 0) {
    if (!value || typeof value !== 'object' || depth > 14 || visited.has(value)) return false;
    visited.add(value);

    if (Array.isArray(value)) return value.some(item => visit(item, depth + 1));

    const invite = value.groupInviteMessage;
    const code = String(invite?.inviteCode || '').trim();
    const targetGroupJid = typeof invite?.groupJid === 'string'
      ? invite.groupJid.trim().toLowerCase()
      : '';
    const currentGroup = typeof currentGroupJid === 'string'
      ? currentGroupJid.trim().toLowerCase()
      : '';
    if (/^[A-Za-z0-9_-]{8,}$/.test(code) && (!targetGroupJid || targetGroupJid !== currentGroup)) {
      return true;
    }
    return Object.entries(value).some(([key, child]) =>
      !SKIP_FIELDS.has(key) && child && typeof child === 'object' && visit(child, depth + 1)
    );
  }

  return layers.some(layer => visit(layer));
}

module.exports = {
  normalizarTextoParaDeteccaoLinks,
  getLinkTextNormalizationDiagnostics,
  extractMessageTextForLinkDetection,
  getPaymentLinkMetadataDiagnostics,
  extrairGruposMencionadosExternos,
  hasNativeGroupInviteMessage,
};
