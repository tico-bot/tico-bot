'use strict';

const { getInteractiveResponse } = require('@whiskeysockets/baileys');
const { unwrapMessageContent } = require('../../utils/message-content');

const INTERACTIVE_COMMANDS = Object.freeze({
  'tico:play:mp4': '/playmp4',
  'tico:play:doc': '/playdoc',
  '/playmp4': '/playmp4',
  '/playdoc': '/playdoc',
  'playmp4': '/playmp4',
  'playdoc': '/playdoc',
});

const MENU_INTERACTION_IDS = Object.freeze({
  categories: 'tico:menu:categories',
  support: 'tico:menu:support',
  home: 'tico:menu:home',
  supportVip: 'tico:menu:support:vip',
  supportPlans: 'tico:menu:support:plans',
});

// A lista de menus é a mesma da navegação principal.
const { CATEGORIAS } = require('../../config/tico-menu-categories');
const MENU_CATEGORY_IDS = new Set(CATEGORIAS.map(category => category.id));
const MENU_COMMANDS = new Set([...CATEGORIAS.flatMap(category => category.menus.map(menu => menu.comando)), 'brincadeiras']);

function buildMenuCategoryInteractionId(categoryId) {
  const slug = String(categoryId || '').trim().toLowerCase();
  if (!MENU_CATEGORY_IDS.has(slug)) {
    throw new TypeError('Categoria de menu interativo desconhecida: ' + slug);
  }
  return 'tico:menu:category:' + slug;
}

function buildMenuOpenInteractionId(command) {
  const name = String(command || '').trim().toLowerCase();
  if (!MENU_COMMANDS.has(name)) {
    throw new TypeError('Comando de menu interativo desconhecido: ' + name);
  }
  return 'tico:menu:open:' + name;
}

function commandFromButtonId(value) {
  if (typeof value !== 'string') return '';
  const id = value.trim().toLowerCase();
  if (INTERACTIVE_COMMANDS[id]) return INTERACTIVE_COMMANDS[id];

  if (id === 'tico:menu:free:sa') return '/sa';
  if (id === 'tico:menu:free:s') return '/s';

  if (id === MENU_INTERACTION_IDS.categories) return '/menu categorias';
  if (id === MENU_INTERACTION_IDS.support) return '/menu suporte';
  if (id === MENU_INTERACTION_IDS.home) return '/menu';
  if (id === MENU_INTERACTION_IDS.supportVip) return '/menuvip';
  if (id === MENU_INTERACTION_IDS.supportPlans) return '/planos';

  const activityDecision = id.match(/^tico:atividade:(remover|manter):([1-9][0-9]{0,4})$/);
  if (activityDecision) return '/' + activityDecision[1] + ' ' + activityDecision[2];

  if (id === 'tico:figban:list') return '/figbanidas';
  const figurinhaDesbanir = id.match(/^tico:figban:desbanir:([a-f0-9]{8})$/);
  if (figurinhaDesbanir) return '/permfig ' + figurinhaDesbanir[1];
  const paginaFigurinhasBanidas = id.match(/^tico:figban:pagina:([1-9][0-9]{0,5})$/);
  if (paginaFigurinhasBanidas) return '/figbanidas ' + paginaFigurinhasBanidas[1];

  const menuCategory = id.match(/^tico:menu:category:([a-z0-9]+)$/);
  if (menuCategory && MENU_CATEGORY_IDS.has(menuCategory[1])) {
    return '/menu categoria ' + menuCategory[1];
  }

  const menuOpen = id.match(/^tico:menu:open:([a-z0-9]+)$/);
  if (menuOpen && MENU_COMMANDS.has(menuOpen[1])) return '/' + menuOpen[1];

  const fazendaPage = id.match(/^tico:fazenda:page:([12])$/);
  if (fazendaPage) return '/lojasementes pagina ' + fazendaPage[1];
  const fazendaCompra = id.match(/^tico:fazenda:comprar:([a-z0-9]+):([1-9][0-9]{0,1}):([12])$/);
  if (fazendaCompra) return '/lojasementes comprar ' + fazendaCompra[1] + ' ' + fazendaCompra[2] + ' ' + fazendaCompra[3];
  const fazendaCultura = id.match(/^tico:fazenda:cultura:([a-z0-9]+):([12])$/);
  if (fazendaCultura) return '/lojasementes cultura ' + fazendaCultura[1] + ' ' + fazendaCultura[2];

  const communityOpen=id.match(/^tico:community:open:(stop|caca|sudoku|historia|tq)$/u);
  if(communityOpen)return '/'+communityOpen[1];
  const communityControl=id.match(/^tico:community:(entrar|iniciar|placar|sair|cancelar|confirmar|status):([a-f0-9]{8})$/u);
  if(communityControl)return '/jogo '+(communityControl[1]==='confirmar'?'cancelar':communityControl[1])+' '+communityControl[2]+(communityControl[1]==='confirmar'?' confirmar':'');
  const communityAdvance=id.match(/^tico:community:avancar:([a-f0-9]{8}):([1-5])$/u);
  if(communityAdvance)return '/jogo avancar '+communityAdvance[1]+' '+communityAdvance[2];
  const communityVote=id.match(/^tico:community:(historia|tq):([a-f0-9]{8}):([1-5]):([1-3a-d])$/u);
  if(communityVote&&((communityVote[1]==='historia'&&/^[1-3]$/u.test(communityVote[4]))||(communityVote[1]==='tq'&&/^[a-d]$/u.test(communityVote[4]))))return '/'+communityVote[1]+' responder '+communityVote[2]+' '+communityVote[3]+' '+communityVote[4].toUpperCase();

  const creaturesMenu = id.match(/^tico:criaturas:menu:(inicio|colecao|exploracao|cuidados|treino|economia|combate|comercio|liga)$/u);
  if (creaturesMenu) return '/menucriaturas' + (creaturesMenu[1] === 'inicio' ? '' : ' ' + creaturesMenu[1]);

  if (id === 'tico:menuppp:back') return '/menuppp';
  let match = id.match(/^tico:play:(mp4|doc):([a-f0-9]{16})$/);
  if (match) return '/play' + match[1] + ' ' + match[2];
  match = id.match(/^tico:play:save:([a-f0-9]{16})$/);
  if (match) return '/playlist-add ' + match[1];
  match = id.match(/^tico:playlist:clear:(confirm|cancel):([a-f0-9]{16})$/);
  if (match) return '/playlist-clear-' + match[1] + ' ' + match[2];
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

    const possibleLabels = [
      params?.display_text,
      params?.displayText,
      params?.selectedDisplayText,
      params?.selected_display_text,
      params?.text,
    ];
    for (const label of possibleLabels) {
      const command = commandFromButtonLabel(label);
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
  if (normalized === 'categorias' || normalized === 'categoria') return '/menu categorias';
  if (normalized === 'suporte' || normalized.startsWith('falar com o supo')) return '/menu suporte';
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
  // O Baileys 7.2.4 normaliza quick replies, listas e native flow no mesmo formato.
  // Aceita tanto um WAMessage completo como o conteúdo isolado, mantendo compatibilidade.
  const message = rawContent?.message
    ? rawContent
    : { message: rawContent };
  try {
    const response = getInteractiveResponse(message);
    if (response) {
      const responseCommand = commandFromButtonId(response.id)
        || commandFromButtonLabel(response.text);
      if (responseCommand) return responseCommand;
    }
  } catch {
    // Conteúdo malformado continua a passar pelo parser defensivo legado abaixo.
  }

  const rawMessageContent = rawContent?.message || rawContent;
  const content = unwrapMessageContent(rawMessageContent) || {};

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

module.exports = {
  MENU_INTERACTION_IDS,
  buildMenuCategoryInteractionId,
  buildMenuOpenInteractionId,
  commandFromParamsJson,
  extractInteractiveCommand,
};
