'use strict';

const {
  generateWAMessageFromContent,
  prepareWAMessageMedia,
  proto,
} = require('@whiskeysockets/baileys');
const { unwrapMessageContent } = require('../../utils/message-content');

const INTERACTIVE_COMMANDS = Object.freeze({
  'tico:play:mp4': '/playmp4',
  'tico:play:doc': '/playdoc',
  '/playmp4': '/playmp4',
  '/playdoc': '/playdoc',
  'playmp4': '/playmp4',
  'playdoc': '/playdoc',
});

function commandFromButtonId(value) {
  if (typeof value !== 'string') return '';
  const id = value.trim().toLowerCase();
  if (INTERACTIVE_COMMANDS[id]) return INTERACTIVE_COMMANDS[id];

  if (id === 'tico:menu:categories') return '/menu categorias';
  if (id === 'tico:menu:support') return '/menu suporte';
  if (id === 'tico:menu:home') return '/menu';
  if (id === 'tico:menu:support:vip') return '/menuvip';
  if (id === 'tico:menu:support:plans') return '/planos';

  const activityDecision = id.match(/^tico:atividade:(remover|manter):([1-9][0-9]{0,4})$/);
  if (activityDecision) return '/' + activityDecision[1] + ' ' + activityDecision[2];

  if (id === 'tico:figban:list') return '/figbanidas';
  const figurinhaDesbanir = id.match(/^tico:figban:desbanir:([a-f0-9]{8})$/);
  if (figurinhaDesbanir) return '/permfig ' + figurinhaDesbanir[1];
  const paginaFigurinhasBanidas = id.match(/^tico:figban:pagina:([1-9][0-9]{0,5})$/);
  if (paginaFigurinhasBanidas) return '/figbanidas ' + paginaFigurinhasBanidas[1];

  const menuCategory = id.match(/^tico:menu:category:(stickers|admin|games|economy|pets|relationships|tools|downloads|football)$/);
  if (menuCategory) return '/menu categoria ' + menuCategory[1];

  const menuCommands = new Set([
    'menufig', 'menuefeitos', 'alteradores', 'menuadm',
    'menujogos', 'brincadeiras', 'menuppp', 'menuprata', 'menumarket',
    'menuroubar', 'menusec', 'menupet', 'menumediev', 'menucasal',
    'menuaniversario', 'menufilho', 'menuutil', 'menuwork', 'menuvip',
    'meupainel', 'menubaixar', 'menufutebol',
  ]);
  const menuOpen = id.match(/^tico:menu:open:([a-z0-9]+)$/);
  if (menuOpen && menuCommands.has(menuOpen[1])) return '/' + menuOpen[1];

  if (id === 'tico:menuppp:back') return '/menuppp';
  let match = id.match(/^tico:play:(mp4|doc):([a-f0-9]{16})$/);
  if (match) return '/play' + match[1] + ' ' + match[2];
  match = id.match(/^tico:menuppp:([123])$/);
  if (match) return '/menuppp ' + match[1];

  match = id.match(/^tico:ppp:(pego|penso|passo):([a-f0-9]{8})$/);
  if (match) return '/' + match[1] + ' ' + match[2].toUpperCase();

  match = id.match(/^tico:quiz:answer:([a-d]):([a-f0-9]{16})$/);
  if (match) return '/quizresposta ' + match[1].toUpperCase() + ' ' + match[2];
  match = id.match(/^tico:quiz:answer:([a-d])$/);
  if (match) return '/quizresposta ' + match[1].toUpperCase();

  match = id.match(/^tico:shop:category:(food|pets|couple|tech)$/);
  if (match) return '/ticoloja-categoria ' + match[1] + ' 1';
  match = id.match(/^tico:shop:category:(food|pets|couple|tech):([1-9][0-9]*)$/);
  if (match) return '/ticoloja-categoria ' + match[1] + ' ' + match[2];
  match = id.match(/^tico:shop:item:([a-z0-9_]{1,48})$/);
  if (match) return '/ticoloja-item ' + match[1];
  match = id.match(/^tico:shop:(confirm|cancel):([a-f0-9]{16})$/);
  if (match) return '/ticoloja-' + match[1] + ' ' + match[2];

  match = id.match(/^tico:pet:menu:([1-4])$/);
  if (match) return '/menupet ' + match[1];
  if (id === 'tico:pet:menu:back') return '/menupet';
  match = id.match(/^tico:pet:collection:activate:([a-f0-9]{16}):([1-9][0-9]*)$/);
  if (match) return '/ticopet-collection-activate ' + match[1] + ' ' + match[2];
  match = id.match(/^tico:pet:collection:page:([a-f0-9]{16}):([1-9][0-9]*)$/);
  if (match) return '/ticopet-collection-page ' + match[1] + ' ' + match[2];
  match = id.match(/^tico:pet:activate:([1-9][0-9]*)$/);
  if (match) return '/ticopet-collection-activate legacy ' + match[1];
  match = id.match(/^tico:pet:collection:page:([1-9][0-9]*)$/);
  if (match) return '/colecaopet ' + match[1];
  if (id === 'tico:pet:catch:normal') return '/capturapet padrao';
  if (id === 'tico:pet:catch:pokebola') return '/capturapet pokebola';
  if (id === 'tico:pet:catch:superbola') return '/capturapet superbola';
  if (id === 'tico:pet:catch:ultrabola') return '/capturapet ultrabola';

  match = id.match(/^tico:relationship:(accept|reject):([a-f0-9]{16})$/);
  if (match) return (match[1] === 'accept' ? '/euaceito ' : '/eurecuso ') + match[2];
  if (id === 'tico:relationship:accept') return '/euaceito';
  if (id === 'tico:relationship:reject') return '/eurecuso';

  return '';
}

function commandFromParamsJson(paramsJson) {
  if (typeof paramsJson !== 'string') return '';
  try {
    const params = JSON.parse(paramsJson);
    const possibleIds = [
      params?.id,
      params?.selectedId,
      params?.selected_id,
      params?.buttonId,
      params?.button_id,
      params?.rowId,
      params?.row_id,
      params?.selectedRowId,
      params?.selected_row_id,
      params?.selectedOptionId,
      params?.selected_option_id,
      params?.command,
    ];
    for (const id of possibleIds) {
      const command = commandFromButtonId(id);
      if (command) return command;
    }
  } catch {
    return '';
  }
  return '';
}

function commandFromButtonLabel(value) {
  if (typeof value !== 'string') return '';
  const normalized = value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/gi, ' ')
    .trim()
    .toLowerCase();

  if (/receber video mp4/.test(normalized)) return '/playmp4';
  if (/receber arquivo mp3/.test(normalized)) return '/playdoc';
  if (/cadastro e perfil/.test(normalized)) return '/menuppp 1';
  if (/descobrir e matches/.test(normalized)) return '/menuppp 2';
  if (/rankings e seguranca/.test(normalized)) return '/menuppp 3';
  if (/voltar ao menu ppp/.test(normalized)) return '/menuppp';
  return '';
}

/**
 * Extracts commands only from button IDs owned by Tico.
 * Supports Native Flow and WhatsApp's legacy button/list reply wrappers.
 */
function extractInteractiveCommand(rawContent) {
  const content = unwrapMessageContent(rawContent) || {};

  const nativeResponse = content?.interactiveResponseMessage?.nativeFlowResponseMessage;
  const nativeCommand = commandFromParamsJson(nativeResponse?.paramsJson);
  if (nativeCommand) return nativeCommand;

  const legacyButton = content?.buttonsResponseMessage;
  const legacyCommand = commandFromButtonId(legacyButton?.selectedButtonId)
    || commandFromButtonLabel(legacyButton?.selectedDisplayText);
  if (legacyCommand) return legacyCommand;

  const templateButton = content?.templateButtonReplyMessage;
  const templateCommand = commandFromButtonId(templateButton?.selectedId)
    || commandFromButtonLabel(templateButton?.selectedDisplayText);
  if (templateCommand) return templateCommand;

  const listRow = content?.listResponseMessage?.singleSelectReply?.selectedRowId;
  const listCommand = commandFromButtonId(listRow);
  if (listCommand) return listCommand;

  return commandFromButtonLabel(content?.interactiveResponseMessage?.body?.text);
}

const APPEND_COMMAND_MAX_AGE_SECONDS = 10 * 60;
const APPEND_COMMAND_PREFIXES = ['!', '.', '/', ',', '#'];

function isRecentAppendMessage(message, nowSeconds = Date.now() / 1000) {
  const timestamp = Number(
    message?.messageTimestamp?.toNumber?.() ?? message?.messageTimestamp
  );
  if (!Number.isFinite(timestamp) || timestamp <= 0) return false;

  const age = nowSeconds - timestamp;
  return age >= -60 && age <= APPEND_COMMAND_MAX_AGE_SECONDS;
}

function isRecentPrefixedCommand(message, nowSeconds = Date.now() / 1000) {
  const content = unwrapMessageContent(message?.message) || {};
  const text = [
    content.conversation,
    content.extendedTextMessage?.text,
    content.imageMessage?.caption,
    content.videoMessage?.caption,
    content.documentMessage?.caption,
  ].find(value => typeof value === 'string' && value.trim());

  return Boolean(
    text &&
    APPEND_COMMAND_PREFIXES.some(prefix => text.trimStart().startsWith(prefix)) &&
    isRecentAppendMessage(message, nowSeconds)
  );
}

/**
 * Notify upserts are live. Append upserts can contain offline delivery/history,
 * so only recent prefixed commands and recognised Tico interactive replies pass.
 * The predicate is per-message: a single valid command must never authorise the
 * other historical messages in the same append batch.
 */
function shouldProcessMessageUpsert(type, message, nowSeconds = Date.now() / 1000) {
  if (type === 'notify') return true;

  const isInteractive = Boolean(extractInteractiveCommand(message?.message));
  if (type === 'replace') return isInteractive;
  if (type !== 'append' || !isRecentAppendMessage(message, nowSeconds)) return false;

  // Respostas interactivas históricas também expiram: não executar botões
  // antigos apenas porque o WhatsApp voltou a sincronizar a conversa.
  return isInteractive || isRecentPrefixedCommand(message, nowSeconds);
}

function shouldProcessInteractiveUpsert(type, messages, nowSeconds = Date.now() / 1000) {
  if (type === 'notify') return true;
  if (!Array.isArray(messages)) return false;
  return messages.some(message => shouldProcessMessageUpsert(type, message, nowSeconds));
}

function buildPlayInteractiveMessage(jid, userJid, { bodyText, imageMessage = null } = {}) {
  return buildNativeFlowMessage(jid, userJid, {
    title: '🎧 /PLAY',
    subtitle: 'Escolha o formato',
    bodyText: bodyText || 'O que deseja fazer com esta música?',
    footer: 'Tico · Opções disponíveis por 10 minutos',
    imageMessage,
    buttons: [
      { label: '\u{1F3AC} Receber vídeo MP4', id: 'tico:play:mp4' },
      { label: '\u{1F4C4} Receber arquivo MP3', id: 'tico:play:doc' },
    ],
  });
}

function buildInteractiveRelayNodes(jid) {
  const nodes = [{
    tag: 'biz',
    attrs: {},
    content: [{
      tag: 'interactive',
      attrs: { type: 'native_flow', v: '1' },
      content: [{
        tag: 'native_flow',
        attrs: { v: '9', name: 'mixed' },
      }],
    }],
  }];

  if (!String(jid || '').endsWith('@g.us')) {
    nodes.push({ tag: 'bot', attrs: { biz_bot: '1' } });
  }
  return nodes;
}

function buildNativeFlowMessage(jid, userJid, {
  title = 'Tico',
  subtitle = '',
  bodyText = '',
  footer = 'Tico',
  buttons = [],
  list = null,
  imageMessage = null,
} = {}) {
  const hasList = Boolean(list);
  if (hasList && buttons.length) {
    throw new TypeError('Escolha botões rápidos ou uma lista Native Flow, não ambos.');
  }
  if (!hasList && (!Array.isArray(buttons) || buttons.length === 0)) {
    throw new TypeError('Um menu interativo precisa de pelo menos um botão ou lista.');
  }
  if (!hasList && buttons.length > 3) {
    throw new RangeError('Menus Native Flow do Tico aceitam até três botões rápidos.');
  }

  let nativeButtons;
  if (hasList) {
    const sections = Array.isArray(list.sections) ? list.sections : [];
    const rows = sections.flatMap(section => Array.isArray(section.rows) ? section.rows : []);
    if (!rows.length || rows.length > 10) {
      throw new RangeError('Uma lista Native Flow do Tico precisa de 1 a 10 opções.');
    }
    for (const row of rows) {
      if (!row?.id || !row?.title) {
        throw new TypeError('Cada opção da lista precisa de título e id.');
      }
    }
    nativeButtons = [{
      name: 'single_select',
      buttonParamsJson: JSON.stringify({
        title: list.buttonTitle || 'Escolher uma opção',
        sections: sections.map(section => ({
          title: section.title || 'Opções',
          rows: (section.rows || []).map(row => ({
            title: row.title,
            ...(row.description ? { description: row.description } : {}),
            id: row.id,
          })),
        })),
      }),
    }];
  } else {
    nativeButtons = buttons.map(button => {
      if (!button?.id || !button?.label) {
        throw new TypeError('Cada botão precisa de label e id.');
      }
      return {
        name: 'quick_reply',
        buttonParamsJson: JSON.stringify({
          display_text: button.label,
          id: button.id,
        }),
      };
    });
  }

  const InteractiveMessage = proto.Message.InteractiveMessage;
  const hasImage = Boolean(imageMessage);
  const interactiveMessage = InteractiveMessage.create({
    header: InteractiveMessage.Header.create({
      title,
      subtitle,
      hasMediaAttachment: hasImage,
      ...(hasImage ? { imageMessage } : {}),
    }),
    body: InteractiveMessage.Body.create({ text: bodyText }),
    footer: InteractiveMessage.Footer.create({ text: footer }),
    nativeFlowMessage: InteractiveMessage.NativeFlowMessage.create({
      buttons: nativeButtons,
      messageParamsJson: '{}',
      messageVersion: 1,
    }),
  });

  return generateWAMessageFromContent(jid, {
    messageContextInfo: {
      deviceListMetadata: {},
      deviceListMetadataVersion: 2,
    },
    interactiveMessage,
  }, userJid ? { userJid } : {});
}

async function sendNativeFlowMenu(sock, jid, {
  title,
  subtitle,
  bodyText,
  footer,
  buttons,
  list = null,
  image = null,
  imageBuffer = null,
} = {}) {
  if (typeof sock?.relayMessage !== 'function') return false;

  const sourceImage = imageBuffer || image;
  let imageMessage = null;
  if (sourceImage && typeof sock.waUploadToServer === 'function') {
    try {
      const media = await prepareWAMessageMedia(
        { image: sourceImage },
        { upload: sock.waUploadToServer }
      );
      imageMessage = media?.imageMessage || null;
    } catch (error) {
      console.warn('[interactive] Não foi possível anexar a imagem ao cartão:', error.message);
    }
  }

  const message = buildNativeFlowMessage(jid, sock.user?.id, {
    title,
    subtitle,
    bodyText,
    footer,
    buttons,
    list,
    imageMessage,
  });

  await sock.relayMessage(jid, message.message, {
    messageId: message.key.id,
    additionalNodes: buildInteractiveRelayNodes(jid),
  });
  return true;
}

async function sendNativeFlowList(sock, jid, {
  title,
  subtitle,
  bodyText,
  footer,
  buttonTitle,
  sections,
  image = null,
  imageBuffer = null,
} = {}) {
  return sendNativeFlowMenu(sock, jid, {
    title,
    subtitle,
    bodyText,
    footer,
    image,
    imageBuffer,
    list: { buttonTitle, sections },
  });
}

async function sendPlayInteractiveMenu(sock, jid, {
  bodyText,
  imageBuffer = null,
  interactiveToken = null,
} = {}) {
  return sendNativeFlowMenu(sock, jid, {
    title: '🎧 /PLAY',
    subtitle: 'Escolha o formato',
    bodyText,
    footer: 'Tico · Opções disponíveis por 10 minutos',
    imageBuffer,
    buttons: [
      { label: '\u{1F3AC} Receber vídeo MP4', id: interactiveToken ? 'tico:play:mp4:' + interactiveToken : 'tico:play:mp4' },
      { label: '\u{1F4C4} Receber arquivo MP3', id: interactiveToken ? 'tico:play:doc:' + interactiveToken : 'tico:play:doc' },
    ],
  });
}

module.exports = {
  buildNativeFlowMessage,
  buildInteractiveRelayNodes,
  buildPlayInteractiveMessage,
  buildPlayInteractiveRelayNodes: buildInteractiveRelayNodes,
  commandFromParamsJson,
  extractInteractiveCommand,
  extractPlayInteractiveCommand: extractInteractiveCommand,
  shouldProcessInteractiveUpsert,
  shouldProcessMessageUpsert,
  shouldProcessPlayInteractiveUpsert: shouldProcessInteractiveUpsert,
  sendNativeFlowMenu,
  sendNativeFlowList,
  sendPlayInteractiveMenu,
};
