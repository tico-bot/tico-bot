'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { WAMessageStubType, generateWAMessage } = require('@whiskeysockets/baileys');
const {
  buildNativeFlowMessage,
  buildWhatsAppListContent,
  buildPlayInteractiveMessage,
  buildPlayInteractiveRelayNodes,
  extractPlayInteractiveCommand,
  shouldProcessPlayInteractiveUpsert,
  shouldProcessMessageUpsert,
  sendNativeFlowList,
  sendWhatsAppList,
  sendPlayInteractiveMenu,
  MENU_INTERACTION_IDS,
  buildMenuCategoryInteractionId,
  buildMenuOpenInteractionId,
} = require('../../../src/handlers/utilidade/play-interactive');
const menusHandler = require('../../../src/handlers/menus');

const CHAT = '5511999999999@s.whatsapp.net';
const GROUP = '120363000000000000@g.us';
const USER = '5511888888888:3@s.whatsapp.net';
const DETAILS = '🎵 Título: Los hermanos - Anna Júlia\n👤 Artista/Canal: Los Hermanos';

function getInteractive(message) {
  return message.message.interactiveMessage;
}

test('monta a ficha e os botões como mensagem interactiveMessage nativa', () => {
  const imageMessage = { url: 'https://mmg.whatsapp.net/example.jpg', mimetype: 'image/jpeg' };
  const generated = buildPlayInteractiveMessage(GROUP, USER, {
    bodyText: DETAILS + '\n\n🎛️ Escolha uma opção nos botões abaixo.',
    imageMessage,
  });
  const interactive = getInteractive(generated);

  assert.ok(interactive);
  assert.equal(generated.message.viewOnceMessage, null);
  assert.equal(interactive.header.title, '🎧 /PLAY');
  assert.equal(interactive.header.subtitle, 'Escolha o formato');
  assert.equal(interactive.header.hasMediaAttachment, true);
  assert.equal(interactive.header.imageMessage.url, imageMessage.url);
  assert.equal(interactive.body.text, DETAILS + '\n\n🎛️ Escolha uma opção nos botões abaixo.');
  assert.match(interactive.footer.text, /10 minutos/);
  assert.equal(interactive.nativeFlowMessage.messageParamsJson, '{}');
  assert.equal(interactive.nativeFlowMessage.messageVersion, 1);
  assert.deepEqual(
    interactive.nativeFlowMessage.buttons.map(button => {
      const params = JSON.parse(button.buttonParamsJson);
      return { name: button.name, label: params.display_text, id: params.id };
    }),
    [
      { name: 'quick_reply', label: '🎬 Vídeo MP4', id: 'tico:play:mp4' },
      { name: 'quick_reply', label: '📄 Áudio MP3', id: 'tico:play:doc' },
    ]
  );
});

test('permite construir o mesmo cartão sem imagem quando não há thumbnail', () => {
  const generated = buildPlayInteractiveMessage(GROUP, USER, { bodyText: DETAILS });
  const interactive = getInteractive(generated);

  assert.equal(interactive.header.hasMediaAttachment, false);
  assert.equal(interactive.header.imageMessage, null);
  assert.equal(interactive.body.text, DETAILS);
});

test('normaliza listas Native Flow para os limites de caracteres do WhatsApp', () => {
  const generated = buildNativeFlowMessage(GROUP, USER, {
    title: 'Título '.repeat(12),
    subtitle: 'Subtítulo '.repeat(12),
    bodyText: 'Corpo '.repeat(200),
    footer: 'Rodapé '.repeat(12),
    list: {
      buttonTitle: 'Escolha uma opção muito extensa',
      sections: [{
        title: 'Secção de opções com um título muito longo',
        rows: [{
          title: '🎯'.repeat(20),
          description: 'Descrição da opção '.repeat(8),
          id: 'opcao-1',
        }],
      }],
    },
  });

  const interactive = getInteractive(generated);
  const params = JSON.parse(interactive.nativeFlowMessage.buttons[0].buttonParamsJson);
  const row = params.sections[0].rows[0];

  assert.ok(interactive.header.title.length <= 60);
  assert.ok(interactive.header.subtitle.length <= 60);
  assert.ok(interactive.body.text.length <= 1024);
  assert.ok(interactive.footer.text.length <= 60);
  assert.ok(params.title.length <= 20);
  assert.ok(params.sections[0].title.length <= 24);
  assert.ok(row.title.length <= 24);
  assert.ok(row.description.length <= 72);
  assert.ok(row.title.startsWith('🎯'));
  assert.ok(row.title.endsWith('…'));
  assert.equal(row.id, 'opcao-1');
});

test('listas Native Flow recusam mais de dez opções e IDs duplicados', () => {
  const rows = Array.from({ length: 11 }, (_, index) => ({
    title: 'Opção ' + (index + 1),
    id: 'opcao-' + (index + 1),
  }));

  assert.throws(() => buildNativeFlowMessage(GROUP, USER, {
    list: { sections: [{ title: 'Opções', rows }] },
  }), /1 a 10 opções/u);

  assert.throws(() => buildNativeFlowMessage(GROUP, USER, {
    list: {
      sections: [{
        title: 'Opções',
        rows: [
          { title: 'Primeira', id: 'duplicado' },
          { title: 'Segunda', id: 'duplicado' },
        ],
      }],
    },
  }), /identificadores.*únicos/u);
});

test('Native Flow aceita até dez respostas rápidas e rejeita a décima primeira', () => {
  const buttons = Array.from({ length: 10 }, (_, index) => ({
    label: 'Opção ' + (index + 1),
    id: 'opcao-' + (index + 1),
  }));

  const generated = buildNativeFlowMessage(GROUP, USER, { buttons });
  assert.equal(generated.message.interactiveMessage.nativeFlowMessage.buttons.length, 10);

  assert.throws(() => buildNativeFlowMessage(GROUP, USER, {
    buttons: [...buttons, { label: 'Extra', id: 'opcao-extra' }],
  }), /até dez botões rápidos/u);
});

test('monta os nós binários biz/interactive/native_flow necessários para o WhatsApp', () => {
  assert.deepEqual(buildPlayInteractiveRelayNodes(GROUP), [{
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
  }]);
});

test('mensagens Native Flow usam apenas biz em conversas privadas PN/LID e grupos', () => {
  for (const jid of [CHAT, '105000000000001@lid']) {
    const nodes = buildPlayInteractiveRelayNodes(jid);
    assert.deepEqual(nodes.map(node => node.tag), ['biz']);
    assert.equal(nodes[0].content[0].attrs.type, 'native_flow');
    assert.equal(nodes[0].content[0].content[0].attrs.name, 'mixed');
  }

  const groupNodes = buildPlayInteractiveRelayNodes('123456789@g.us');
  assert.deepEqual(groupNodes.map(node => node.tag), ['biz']);
});

test('converte apenas as respostas interativas reservadas do /play em comandos existentes', () => {
  const response = id => ({
    interactiveResponseMessage: {
      nativeFlowResponseMessage: { paramsJson: JSON.stringify({ id }) },
    },
  });

  assert.equal(extractPlayInteractiveCommand(response('tico:play:mp4')), '/playmp4');
  assert.equal(extractPlayInteractiveCommand(response('tico:play:doc')), '/playdoc');
  assert.equal(extractPlayInteractiveCommand(response('tico:play:save:0123456789abcdef')), '/playlist-add 0123456789abcdef');
  assert.equal(extractPlayInteractiveCommand(response('tico:playlist:clear:confirm:0123456789abcdef')), '/playlist-clear-confirm 0123456789abcdef');
  assert.equal(extractPlayInteractiveCommand(response('tico:playlist:clear:cancel:0123456789abcdef')), '/playlist-clear-cancel 0123456789abcdef');
  assert.equal(extractPlayInteractiveCommand(response('tico:play:save:invalid')), '');
  assert.equal(extractPlayInteractiveCommand(response('tico:play:other')), '');
  assert.equal(extractPlayInteractiveCommand(response('playmp4')), '/playmp4');
  assert.equal(extractPlayInteractiveCommand({}), '');
  assert.equal(extractPlayInteractiveCommand({
    interactiveResponseMessage: {
      nativeFlowResponseMessage: { paramsJson: '{invalid' },
    },
  }), '');
});

test('envia o cartão pela API interactive do Baileys sem relayMessage manual', async () => {
  let sent = null;
  let relayCalls = 0;
  const sock = {
    user: { id: USER },
    async sendMessage(jid, content) { sent = { jid, content }; },
    async relayMessage() { relayCalls += 1; },
  };

  assert.equal(await sendPlayInteractiveMenu(sock, GROUP, { bodyText: DETAILS }), true);
  assert.equal(sent.jid, GROUP);
  const interactive = sent.content.interactive;
  assert.equal(interactive.header.title, '🎧 /PLAY');
  assert.equal(interactive.header.subtitle, 'Escolha o formato');
  assert.equal(interactive.body, DETAILS);
  assert.deepEqual(interactive.nativeFlow.buttons, [
    { type: 'quick_reply', id: 'tico:play:mp4', text: '🎬 Vídeo MP4' },
    { type: 'quick_reply', id: 'tico:play:doc', text: '📄 Áudio MP3' },
  ]);
  assert.equal(relayCalls, 0);
  assert.equal(await sendPlayInteractiveMenu({}, GROUP), false);
});

test('envia respostas rápidas no privado com relayMessage e apenas o nó biz', async () => {
  let relayed = null;
  const sock = {
    user: { id: USER },
    async sendMessage() { assert.fail('O privado não deve usar o envio sem nó bot.'); },
    async relayMessage(jid, message, relayOptions) {
      relayed = { jid, message, relayOptions };
    },
  };

  assert.equal(await sendPlayInteractiveMenu(sock, CHAT, { bodyText: DETAILS }), true);
  assert.equal(relayed.jid, CHAT);
  assert.deepEqual(
    relayed.message.interactiveMessage.nativeFlowMessage.buttons.map(button => button.name),
    ['quick_reply', 'quick_reply'],
  );
  assert.deepEqual(relayed.relayOptions.additionalNodes.map(node => node.tag), ['biz']);
  assert.equal(relayed.relayOptions.additionalNodes[0].content[0].attrs.type, 'native_flow');
  assert.equal(relayed.relayOptions.awaitServerAck, true);
});

test('envia Native Flow pelo caminho privado também quando o destinatário é @lid', async () => {
  const jidLid = '105000000000001@lid';
  let relayed = null;
  const sock = {
    user: { id: USER },
    async sendMessage() { assert.fail('O privado @lid não deve usar o envio sem relayMessage.'); },
    async relayMessage(jid, message, relayOptions) {
      relayed = { jid, message, relayOptions };
    },
  };

  assert.equal(await sendPlayInteractiveMenu(sock, jidLid, { bodyText: DETAILS }), true);
  assert.equal(relayed.jid, jidLid);
  assert.deepEqual(relayed.relayOptions.additionalNodes.map(node => node.tag), ['biz']);
  assert.equal(relayed.message.interactiveMessage.nativeFlowMessage.buttons.length, 2);
  assert.equal(relayed.relayOptions.awaitServerAck, true);
});

test('mantém a imagem no cabeçalho da mesma mensagem Native Flow privada', async () => {
  let relayed = null;
  let uploadCalls = 0;
  const imageBuffer = fs.readFileSync(path.resolve(__dirname, '../../../TicoNatal2.png'));
  const sock = {
    user: { id: USER },
    waUploadToServer: async () => {
      uploadCalls += 1;
      return {
        mediaUrl: 'https://mmg.whatsapp.net/native-flow-image-test',
        directPath: '/v/t62.7118-24/native-flow-image-test',
      };
    },
    async sendMessage() { assert.fail('O privado deve usar relayMessage.'); },
    async relayMessage(jid, message, relayOptions) {
      relayed = { jid, message, relayOptions };
      return 'SERVER-ACK-IMAGE-01';
    },
  };

  assert.equal(await sendPlayInteractiveMenu(sock, CHAT, {
    bodyText: DETAILS,
    imageBuffer,
  }), true);
  const interactive = relayed.message.interactiveMessage;
  assert.equal(interactive.header.hasMediaAttachment, true);
  assert.equal(interactive.header.imageMessage.url, 'https://mmg.whatsapp.net/native-flow-image-test');
  assert.ok(uploadCalls > 0, 'a mídia precisa ser enviada pelo upload do Baileys');
  assert.equal(relayed.relayOptions.awaitServerAck, true);
});

test('Native Flow privado @lid preserva a imagem no mesmo cartão com dois botões', async () => {
  const jidLid = '105000000000001@lid';
  let relayed = null;
  let uploadCalls = 0;
  const imageBuffer = fs.readFileSync(path.resolve(__dirname, '../../../TicoNatal2.png'));
  const sock = {
    user: { id: USER },
    waUploadToServer: async () => {
      uploadCalls += 1;
      return {
        mediaUrl: 'https://mmg.whatsapp.net/native-flow-lid-image-test',
        directPath: '/v/t62.7118-24/native-flow-lid-image-test',
      };
    },
    async sendMessage() { assert.fail('O privado LID deve usar relayMessage.'); },
    async relayMessage(jid, message, relayOptions) {
      relayed = { jid, message, relayOptions };
      return 'SERVER-ACK-LID-IMAGE-01';
    },
  };

  assert.equal(await sendPlayInteractiveMenu(sock, jidLid, {
    bodyText: DETAILS,
    imageBuffer,
  }), true);

  const interactive = relayed.message.interactiveMessage;
  assert.equal(relayed.jid, jidLid);
  assert.equal(interactive.header.hasMediaAttachment, true);
  assert.equal(interactive.header.imageMessage.url, 'https://mmg.whatsapp.net/native-flow-lid-image-test');
  assert.equal(interactive.nativeFlowMessage.buttons.length, 2);
  assert.deepEqual(relayed.relayOptions.additionalNodes.map(node => node.tag), ['biz']);
  assert.equal(relayed.relayOptions.awaitServerAck, true);
  assert.ok(uploadCalls > 0);
});

test('sendNativeFlowList usa o seletor single_select compacto no privado sem imagem', async () => {
  let relayed = null;
  const sock = {
    user: { id: USER },
    async sendMessage() { assert.fail('O privado não deve usar sendMessage.'); },
    async relayMessage(jid, message, relayOptions) {
      relayed = { jid, message, relayOptions };
      return 'SERVER-ACK-CATEGORIES';
    },
  };

  assert.equal(await sendNativeFlowList(sock, CHAT, {
    title: '📋 CATEGORIAS DO TICO',
    bodyText: 'Escolha uma categoria.',
    buttonTitle: 'Ver categorias',
    sections: [{
      title: 'Categorias',
      rows: [
        { title: 'Figurinhas', id: 'tico:menu:category:stickers' },
        { title: 'Administração', id: 'tico:menu:category:admin' },
      ],
    }],
  }), true);

  assert.equal(relayed.jid, CHAT);
  const nativeButtons = relayed.message.interactiveMessage.nativeFlowMessage.buttons;
  assert.equal(nativeButtons.length, 1);
  assert.equal(nativeButtons[0].name, 'single_select');
  const params = JSON.parse(nativeButtons[0].buttonParamsJson);
  assert.equal(params.title, 'Ver categorias');
  assert.deepEqual(params.sections[0].rows.map(row => row.id), [
    'tico:menu:category:stickers',
    'tico:menu:category:admin',
  ]);
  assert.deepEqual(relayed.relayOptions.additionalNodes.map(node => node.tag), ['biz']);
  assert.equal(relayed.relayOptions.additionalNodes[0].content[0].attrs.type, 'native_flow');
  assert.equal(relayed.relayOptions.awaitServerAck, true);
});

test('converte listas clássicas em quick replies privadas com imagem no mesmo payload', async () => {
  let relayed = null;
  let uploadCalls = 0;
  const imageBuffer = fs.readFileSync(path.resolve(__dirname, '../../../TicoNatal2.png'));
  const sock = {
    user: { id: USER },
    waUploadToServer: async () => {
      uploadCalls += 1;
      return {
        mediaUrl: 'https://mmg.whatsapp.net/private-list-image-test',
        directPath: '/v/t62.7118-24/private-list-image-test',
      };
    },
    async sendMessage() { assert.fail('Lista privada não deve usar sendMessage.'); },
    async relayMessage(jid, message, relayOptions) {
      relayed = { jid, message, relayOptions };
      return 'SERVER-ACK-LIST-01';
    },
  };

  assert.equal(await sendWhatsAppList(sock, CHAT, {
    title: '📋 CATEGORIAS DO TICO',
    subtitle: 'Selecione uma categoria',
    bodyText: 'Escolha uma área para consultar os menus disponíveis.',
    footer: 'Tico Bot · Menu principal',
    imageBuffer,
    buttonTitle: 'Ver categorias',
    sections: [{
      title: 'Categorias disponíveis',
      rows: [
        { title: 'Figurinhas', id: 'tico:menu:category:stickers' },
        { title: 'Diversão & Jogos', id: 'tico:menu:category:games' },
      ],
    }],
  }), true);

  assert.equal(relayed.jid, CHAT);
  const interactive = relayed.message.interactiveMessage;
  assert.ok(interactive, 'o privado deve usar interactiveMessage');
  assert.equal(interactive.header.title, '📋 CATEGORIAS DO TICO');
  assert.equal(interactive.header.subtitle, 'Selecione uma categoria');
  assert.equal(interactive.header.hasMediaAttachment, true);
  assert.equal(interactive.header.imageMessage.url, 'https://mmg.whatsapp.net/private-list-image-test');
  assert.match(interactive.body.text, /Escolha uma área para consultar os menus disponíveis/u);
  assert.equal(interactive.footer.text, 'Tico Bot · Menu principal');
  const buttons = interactive.nativeFlowMessage.buttons;
  assert.deepEqual(buttons.map(button => button.name), ['quick_reply', 'quick_reply']);
  assert.deepEqual(buttons.map(button => JSON.parse(button.buttonParamsJson).id), [
    'tico:menu:category:stickers',
    'tico:menu:category:games',
  ]);
  assert.deepEqual(relayed.relayOptions.additionalNodes.map(node => node.tag), ['biz']);
  assert.equal(relayed.relayOptions.additionalNodes[0].content[0].attrs.type, 'native_flow');
  assert.equal(relayed.relayOptions.additionalNodes[0].content[0].content[0].attrs.name, 'mixed');
  assert.equal(relayed.relayOptions.awaitServerAck, true);
  assert.ok(uploadCalls > 0, 'a mídia precisa ser enviada pelo upload do Baileys');
});

test('listas clássicas em JID LID também viram quick replies Native Flow', async () => {
  const jidLid = '105000000000001@lid';
  let relayed = null;
  const sock = {
    user: { id: USER },
    async sendMessage() { assert.fail('O LID privado não deve usar sendMessage.'); },
    async relayMessage(jid, message, relayOptions) {
      relayed = { jid, message, relayOptions };
      return 'SERVER-ACK-LID-01';
    },
  };

  assert.equal(await sendWhatsAppList(sock, jidLid, {
    title: 'Menu privado LID',
    buttonTitle: 'Abrir',
    sections: [{ title: 'Opções', rows: [{ title: 'Jogos', id: 'tico:menu:category:games' }] }],
  }), true);

  assert.equal(relayed.jid, jidLid);
  const buttons = relayed.message.interactiveMessage.nativeFlowMessage.buttons;
  assert.equal(buttons[0].name, 'quick_reply');
  assert.equal(JSON.parse(buttons[0].buttonParamsJson).id, 'tico:menu:category:games');
  assert.deepEqual(relayed.relayOptions.additionalNodes, buildPlayInteractiveRelayNodes(jidLid));
  assert.deepEqual(relayed.relayOptions.additionalNodes.map(node => node.tag), ['biz']);
  assert.equal(relayed.relayOptions.awaitServerAck, true);
});

test('lista privada não cai silenciosamente em sendMessage quando relayMessage não existe', async () => {
  let sendCalls = 0;
  const sock = {
    async sendMessage() { sendCalls += 1; },
  };

  await assert.rejects(
    () => sendWhatsAppList(sock, CHAT, {
      title: 'Lista',
      buttonTitle: 'Abrir',
      sections: [{ title: 'Opções', rows: [{ title: 'Uma opção', id: 'one' }] }],
    }),
    /relayMessage/u,
  );
  assert.equal(sendCalls, 0);
});

test('listas de grupo também usam Native Flow quick_reply em vez de listMessage clássico', async () => {
  let sent = null;
  const sock = {
    async sendMessage(jid, content) { sent = { jid, content }; return {}; },
    async relayMessage() { assert.fail('Grupos usam sendMessage com Native Flow do Baileys.'); },
  };

  assert.equal(await sendWhatsAppList(sock, GROUP, {
    title: '📋 CATEGORIAS DO TICO',
    subtitle: 'Selecione uma categoria',
    bodyText: 'Escolha uma categoria.',
    footer: 'Tico Bot · Menu principal',
    buttonTitle: 'Abrir',
    sections: [{ title: 'Opções', rows: [
      { title: 'Figurinhas', id: 'tico:menu:category:stickers' },
      { title: 'Diversão & Jogos', id: 'tico:menu:category:games' },
    ] }],
  }), true);

  assert.equal(sent.jid, GROUP);
  assert.deepEqual(Object.keys(sent.content), ['interactive']);
  assert.equal(sent.content.interactive.header.title, '📋 CATEGORIAS DO TICO');
  assert.equal(sent.content.interactive.header.subtitle, 'Selecione uma categoria');
  assert.equal(sent.content.interactive.body, 'Escolha uma categoria.');
  const buttons = sent.content.interactive.nativeFlow.buttons;
  assert.deepEqual(buttons.map(button => button.type), ['quick_reply', 'quick_reply']);
  assert.deepEqual(buttons.map(button => button.id), [
    'tico:menu:category:stickers',
    'tico:menu:category:games',
  ]);
  assert.equal(extractPlayInteractiveCommand({
    templateButtonReplyMessage: {
      selectedId: buttons[1].id,
      selectedDisplayText: buttons[1].text,
    },
  }), '/menu categoria games');
});

test('fluxo completo do /menu em grupo mantém cartão e categorias em Native Flow', async () => {
  const sent = [];
  const sock = {
    user: { id: USER },
    async sendMessage(jid, content, options) {
      sent.push({ jid, content, options });
      return { key: { id: 'MENU-GROUP-' + sent.length } };
    },
  };
  const msg = { key: { remoteJid: GROUP } };

  await menusHandler.handleMenu(sock, msg, GROUP, '/menu', () => '/');
  assert.equal(sent.length, 1);
  assert.ok(sent[0].content.interactive.header.image, 'o cartão principal deve manter a imagem');
  const mainButtons = sent[0].content.interactive.nativeFlow.buttons;
  assert.deepEqual(mainButtons.map(button => button.id), [
    'tico:menu:categories',
    'tico:menu:support',
  ]);

  const categoryCommand = extractPlayInteractiveCommand({
    templateButtonReplyMessage: {
      selectedId: mainButtons[0].id,
      selectedDisplayText: mainButtons[0].text,
    },
  });
  assert.equal(categoryCommand, '/menu categorias');

  await menusHandler.handleMenu(sock, msg, GROUP, categoryCommand, () => '/');
  assert.equal(sent.length, 2);
  assert.equal(sent[1].content.interactive.header.title, '📋 CATEGORIAS DO TICO');
  const categoryButtons = sent[1].content.interactive.nativeFlow.buttons;
  assert.equal(categoryButtons.length, 1, 'as categorias devem aparecer dentro de um seletor compacto');
  assert.equal(categoryButtons[0].type, 'single_select');
  assert.equal(categoryButtons[0].title, 'Ver categorias');

  const gamesRow = categoryButtons[0].sections.flatMap(section => section.rows)
    .find(row => row.id === 'tico:menu:category:games');
  assert.ok(gamesRow, 'a categoria Jogos deve estar disponível');
  const gamesCommand = extractPlayInteractiveCommand({
    listResponseMessage: {
      singleSelectReply: { selectedRowId: gamesRow.id },
    },
  });
  assert.equal(gamesCommand, '/menu categoria games');

  await menusHandler.handleMenu(sock, msg, GROUP, gamesCommand, () => '/');
  assert.equal(sent.length, 3);
  assert.equal(sent[2].content.interactive.header.title, '🎮 Diversão & Jogos');
  const submenuButtons = sent[2].content.interactive.nativeFlow.buttons;
  assert.equal(submenuButtons.length, 1);
  assert.equal(submenuButtons[0].type, 'single_select');
  assert.deepEqual(submenuButtons[0].sections[0].rows.map(row => row.id), [
    'tico:menu:open:menujogos',
    'tico:menu:open:menuppp',
    'tico:menu:categories',
  ]);
});

test('sendNativeFlowList restaura o seletor single_select compacto nos grupos', async () => {
  let sent = null;
  const sock = {
    async sendMessage(jid, content) {
      sent = { jid, content };
      return { key: { id: 'GROUP-NATIVE-LIST' } };
    },
  };

  assert.equal(await sendNativeFlowList(sock, GROUP, {
    title: '📋 CATEGORIAS DO TICO',
    subtitle: 'Selecione uma categoria',
    bodyText: 'Escolha uma área para consultar os menus disponíveis.',
    footer: 'Tico Bot · Menu principal',
    buttonTitle: 'Ver categorias',
    sections: [{
      title: 'Categorias disponíveis',
      rows: [
        { title: 'Figurinhas & Efeitos', id: 'tico:menu:category:stickers' },
        { title: 'Diversão & Jogos', id: 'tico:menu:category:games' },
        { title: 'Economia & Mercado', id: 'tico:menu:category:economy' },
        { title: '🏠 Menu principal', id: 'tico:menu:home' },
      ],
    }],
  }), true);

  assert.equal(sent.jid, GROUP);
  const buttons = sent.content.interactive.nativeFlow.buttons;
  assert.equal(buttons.length, 1, 'o visual antigo usa um único botão seletor');
  assert.equal(buttons[0].type, 'single_select');
  assert.equal(buttons[0].title, 'Ver categorias');
  assert.equal(buttons[0].sections[0].title, 'Categorias disponíveis');
  assert.deepEqual(buttons[0].sections[0].rows.map(row => row.id), [
    'tico:menu:category:stickers',
    'tico:menu:category:games',
    'tico:menu:category:economy',
    'tico:menu:home',
  ]);
  assert.equal(extractPlayInteractiveCommand({
    listResponseMessage: {
      singleSelectReply: { selectedRowId: buttons[0].sections[0].rows[1].id },
    },
  }), '/menu categoria games');
});

test('sendNativeFlowList mantém o seletor compacto single_select em privados PN e LID', async () => {
  for (const jid of [CHAT, '105000000000001@lid']) {
    let relayed = null;
    const sock = {
      user: { id: USER },
      async sendMessage() { assert.fail('Lista privada não deve usar sendMessage.'); },
      async relayMessage(destino, message, relayOptions) {
        relayed = { destino, message, relayOptions };
        return 'SERVER-ACK-SELECT-' + jid;
      },
    };

    assert.equal(await sendNativeFlowList(sock, jid, {
      title: '📋 CATEGORIAS DO TICO',
      subtitle: 'Selecione uma categoria',
      bodyText: 'Escolha uma área para consultar os menus disponíveis.',
      footer: 'Tico Bot · Menu principal',
      buttonTitle: 'Ver categorias',
      sections: [{
        title: 'Categorias disponíveis',
        rows: [
          { title: 'Figurinhas & Efeitos', id: 'tico:menu:category:stickers' },
          { title: 'Diversão & Jogos', id: 'tico:menu:category:games' },
          { title: 'Economia & Mercado', id: 'tico:menu:category:economy' },
          { title: '🏠 Menu principal', id: 'tico:menu:home' },
        ],
      }],
    }), true);

    assert.equal(relayed.destino, jid);
    const interactive = relayed.message.interactiveMessage;
    assert.ok(interactive);
    const buttons = interactive.nativeFlowMessage.buttons;
    assert.equal(buttons.length, 1, 'o privado deve receber apenas um botão seletor');
    assert.equal(buttons[0].name, 'single_select');
    const params = JSON.parse(buttons[0].buttonParamsJson);
    assert.equal(params.title, 'Ver categorias');
    assert.equal(params.sections[0].title, 'Categorias disponíveis');
    assert.deepEqual(params.sections[0].rows.map(row => row.id), [
      'tico:menu:category:stickers',
      'tico:menu:category:games',
      'tico:menu:category:economy',
      'tico:menu:home',
    ]);
    assert.equal(extractPlayInteractiveCommand({
      listResponseMessage: {
        singleSelectReply: { selectedRowId: 'tico:menu:category:games' },
      },
    }), '/menu categoria games');
    assert.deepEqual(relayed.relayOptions.additionalNodes.map(node => node.tag), ['biz']);
    assert.equal(relayed.relayOptions.awaitServerAck, true);
  }
});

test('Baileys serializa a lista clássica como listMessage e preserva os IDs de resposta', async () => {
  const content = buildWhatsAppListContent({
    title: '📋 CATEGORIAS DO TICO',
    subtitle: 'Selecione uma categoria',
    bodyText: 'Escolha uma área.',
    footer: 'Tico Bot',
    buttonTitle: 'Ver categorias',
    sections: [{
      title: 'Categorias',
      rows: [{ title: 'Diversão & Jogos', id: 'tico:menu:category:games' }],
    }],
  });
  const generated = await generateWAMessage(CHAT, content, { userJid: USER });
  const list = generated.message.listMessage;

  assert.ok(list, 'o Baileys não gerou listMessage');
  assert.equal(list.listType, 1);
  assert.equal(list.sections[0].rows[0].rowId, 'tico:menu:category:games');
  assert.equal(extractPlayInteractiveCommand({
    listResponseMessage: { singleSelectReply: { selectedRowId: list.sections[0].rows[0].rowId } },
  }), '/menu categoria games');
});

test('inclui o terceiro botão de salvar somente quando a playlist está habilitada e há token', async () => {
  let sent = null;
  const sock = {
    async sendMessage(jid, content) { sent = { jid, content }; },
  };

  await sendPlayInteractiveMenu(sock, GROUP, {
    bodyText: DETAILS,
    interactiveToken: '0123456789abcdef',
    playlistEnabled: true,
  });

  const buttons = sent.content.interactive.nativeFlow.buttons;
  assert.equal(buttons.length, 3);
  assert.deepEqual(buttons.map(button => button.id), [
    'tico:play:mp4:0123456789abcdef',
    'tico:play:doc:0123456789abcdef',
    'tico:play:save:0123456789abcdef',
  ]);
  assert.equal(buttons[2].text, '💾 Salvar playlist');
});

test('não oferece o botão de playlist sem token seguro', async () => {
  let sent = null;
  const sock = {
    async sendMessage(jid, content) { sent = content; },
  };

  await sendPlayInteractiveMenu(sock, GROUP, {
    bodyText: DETAILS,
    playlistEnabled: true,
  });

  assert.equal(sent.interactive.nativeFlow.buttons.length, 2);
});

test('entrega a thumbnail ao envio interactive para o Baileys preparar a mídia', async () => {
  let sent = null;
  const imageBuffer = Buffer.from('img');
  const sock = {
    async sendMessage(jid, content) { sent = { jid, content }; },
  };

  await sendPlayInteractiveMenu(sock, GROUP, {
    bodyText: DETAILS,
    imageBuffer,
  });

  assert.equal(sent.jid, GROUP);
  assert.equal(sent.content.interactive.header.image, imageBuffer);
  assert.equal(sent.content.interactive.nativeFlow.buttons.length, 2);
});

test('propaga falha real do envio interactive para o handler tratar', async () => {
  const sock = {
    async sendMessage() { throw new Error('falha simulada no envio interactive'); },
  };

  await assert.rejects(
    () => sendPlayInteractiveMenu(sock, GROUP, {
      bodyText: DETAILS,
      imageBuffer: Buffer.from('img'),
    }),
    /falha simulada no envio interactive/u,
  );
});

test('reconhece Native Flow, botão legado e resposta de lista dos clientes WhatsApp', () => {
  assert.equal(extractPlayInteractiveCommand({
    interactiveResponseMessage: {
      body: { text: 'Receber vídeo MP4' },
      nativeFlowResponseMessage: {
        name: 'quick_reply',
        paramsJson: JSON.stringify({ id: 'tico:play:mp4' }),
      },
    },
  }), '/playmp4');

  assert.equal(extractPlayInteractiveCommand({
    buttonsResponseMessage: {
      selectedButtonId: 'tico:play:doc',
      selectedDisplayText: 'Receber arquivo MP3',
    },
  }), '/playdoc');

  assert.equal(extractPlayInteractiveCommand({
    templateButtonReplyMessage: {
      selectedId: 'tico:play:mp4',
      selectedDisplayText: 'Receber vídeo MP4',
    },
  }), '/playmp4');

  assert.equal(extractPlayInteractiveCommand({
    listResponseMessage: {
      singleSelectReply: { selectedRowId: 'tico:play:doc' },
    },
  }), '/playdoc');
});

test('gera e interpreta IDs de menu pela camada central de comandos interativos', () => {
  assert.equal(MENU_INTERACTION_IDS.categories, 'tico:menu:categories');
  assert.equal(MENU_INTERACTION_IDS.support, 'tico:menu:support');
  assert.equal(MENU_INTERACTION_IDS.home, 'tico:menu:home');
  assert.equal(MENU_INTERACTION_IDS.supportVip, 'tico:menu:support:vip');
  assert.equal(MENU_INTERACTION_IDS.supportPlans, 'tico:menu:support:plans');

  const categoryId = buildMenuCategoryInteractionId('games');
  const openId = buildMenuOpenInteractionId('menujogos');

  assert.equal(categoryId, 'tico:menu:category:games');
  assert.equal(openId, 'tico:menu:open:menujogos');
  assert.equal(extractPlayInteractiveCommand({
    listResponseMessage: { singleSelectReply: { selectedRowId: categoryId } },
  }), '/menu categoria games');
  assert.equal(extractPlayInteractiveCommand({
    listResponseMessage: { singleSelectReply: { selectedRowId: openId } },
  }), '/menujogos');

  assert.throws(() => buildMenuCategoryInteractionId('not-a-category'), /Categoria/u);
  assert.throws(() => buildMenuOpenInteractionId('rm -rf'), /Comando/u);
});

test('aceita cliques quick_reply do Baileys 7.2.4 como templateButtonReplyMessage', () => {
  const response = {
    key: { remoteJid: GROUP, participant: USER, fromMe: false },
    messageTimestamp: Math.floor(Date.now() / 1000),
    message: {
      templateButtonReplyMessage: {
        selectedId: 'tico:menu:categories',
        selectedDisplayText: '📋 Categorias',
      },
    },
  };

  assert.equal(extractPlayInteractiveCommand(response.message), '/menu categorias');
  assert.equal(extractPlayInteractiveCommand(response), '/menu categorias');
  assert.equal(shouldProcessMessageUpsert('notify', response), true);
  assert.equal(shouldProcessMessageUpsert('append', response), true);
});

test('reconhece rótulos dos botões Categorias e Suporte quando o cliente não devolve o ID', () => {
  const timestamp = Math.floor(Date.now() / 1000);
  const responses = [
    {
      key: { remoteJid: GROUP, participant: USER, fromMe: false },
      messageTimestamp: timestamp,
      message: {
        templateButtonReplyMessage: {
          selectedDisplayText: '📋 Categorias',
        },
      },
      expected: '/menu categorias',
    },
    {
      key: { remoteJid: GROUP, participant: USER, fromMe: false },
      messageTimestamp: timestamp,
      message: {
        templateButtonReplyMessage: {
          selectedDisplayText: '💬 Falar com o Suporte',
        },
      },
      expected: '/menu suporte',
    },
    {
      key: { remoteJid: GROUP, participant: USER, fromMe: false },
      messageTimestamp: timestamp,
      message: {
        interactiveResponseMessage: {
          body: { text: 'Categorias' },
          nativeFlowResponseMessage: {
            name: 'quick_reply',
            paramsJson: JSON.stringify({ display_text: 'Categorias' }),
          },
        },
      },
      expected: '/menu categorias',
    },
    {
      key: { remoteJid: GROUP, participant: USER, fromMe: false },
      messageTimestamp: timestamp,
      message: {
        interactiveResponseMessage: {
          nativeFlowResponseMessage: {
            name: 'quick_reply',
            paramsJson: JSON.stringify({ display_text: 'Falar com o Suporte' }),
          },
        },
      },
      expected: '/menu suporte',
    },
  ];

  for (const response of responses) {
    assert.equal(extractPlayInteractiveCommand(response), response.expected);
    assert.equal(shouldProcessMessageUpsert('notify', response), true);
    assert.equal(shouldProcessMessageUpsert('append', response), true);
  }
});

test('aceita resposta conhecida do menu /play mesmo se o upsert vier como append', () => {
  const response = {
    key: { remoteJid: GROUP, participant: USER, fromMe: false },
    messageTimestamp: Math.floor(Date.now() / 1000),
    message: {
      interactiveResponseMessage: {
        nativeFlowResponseMessage: {
          paramsJson: JSON.stringify({ id: 'tico:play:mp4' }),
        },
      },
    },
  };

  assert.equal(shouldProcessPlayInteractiveUpsert('notify', []), true);
  assert.equal(shouldProcessPlayInteractiveUpsert('append', [response]), true);
  assert.equal(shouldProcessPlayInteractiveUpsert('append', [{
    message: { conversation: 'texto normal' },
  }]), false);
  assert.equal(shouldProcessPlayInteractiveUpsert('append', []), false);
  assert.equal(shouldProcessPlayInteractiveUpsert('replace', [response]), true);
});

test('ignora stubs sintéticos de Comunidades sem payload de mensagem', () => {
  const stub = {
    key: { remoteJid: GROUP, participant: USER, id: 'COMMUNITY-ADD', fromMe: false },
    messageStubType: WAMessageStubType.GROUP_PARTICIPANT_ADD,
    messageTimestamp: Math.floor(Date.now() / 1000),
  };

  assert.equal(shouldProcessMessageUpsert('notify', stub), false);
  assert.equal(shouldProcessMessageUpsert('append', stub), false);
  assert.equal(shouldProcessMessageUpsert('replace', stub), false);
  assert.equal(shouldProcessMessageUpsert('notify', {
    key: stub.key,
    message: { conversation: 'mensagem real' },
  }), true);
});

test('append processa apenas comandos recentes e respostas interactivas mensagem a mensagem', () => {
  const now = 1_800_000_000;
  const recente = {
    key: { remoteJid: GROUP, participant: USER, id: 'RECENT', fromMe: false },
    messageTimestamp: now,
    message: { conversation: '/ping' },
  };
  const antigo = {
    key: { remoteJid: GROUP, participant: USER, id: 'OLD', fromMe: false },
    messageTimestamp: now - 11 * 60,
    message: { conversation: '/menu' },
  };
  const normal = {
    key: { remoteJid: GROUP, participant: USER, id: 'CHAT', fromMe: false },
    messageTimestamp: now,
    message: { conversation: 'conversa antiga' },
  };

  assert.equal(shouldProcessMessageUpsert('append', recente, now), true);
  assert.equal(shouldProcessMessageUpsert('append', antigo, now), false);
  assert.equal(shouldProcessMessageUpsert('append', normal, now), false);
  const interativa = {
    message: {
      interactiveResponseMessage: {
        nativeFlowResponseMessage: { paramsJson: JSON.stringify({ id: 'tico:play:mp4' }) },
      },
    },
  };

  const interativaRecente = { ...interativa, messageTimestamp: now };
  const interativaAntiga = { ...interativa, messageTimestamp: now - 11 * 60 };

  assert.equal(shouldProcessMessageUpsert('notify', normal, now), true);
  assert.equal(shouldProcessMessageUpsert('replace', interativa, now), true);
  assert.equal(shouldProcessMessageUpsert('append', interativaRecente, now), true);
  assert.equal(shouldProcessMessageUpsert('append', interativaAntiga, now), false);
});

test('mapeia as escolhas do PPP para acoes seguras ligadas ao codigo do perfil', () => {
  const resposta = id => ({
    interactiveResponseMessage: {
      nativeFlowResponseMessage: { paramsJson: JSON.stringify({ id }) },
    },
  });

  assert.equal(extractPlayInteractiveCommand(resposta('tico:menuppp:1')), '/menuppp 1');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:menuppp:2')), '/menuppp 2');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:menuppp:3')), '/menuppp 3');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:menuppp:back')), '/menuppp');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:menu:categories')), '/menu categorias');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:menu:support')), '/menu suporte');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:menu:home')), '/menu');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:menu:category:stickers')), '/menu categoria stickers');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:menu:category:football')), '/menu categoria football');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:menu:category:unknown')), '');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:menu:open:menuadm')), '/menuadm');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:menu:open:menufutebol')), '/menufutebol');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:menu:open:not-a-menu')), '');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:menu:support:vip')), '/menuvip');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:menu:support:plans')), '/planos');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:ppp:pego:A1B2C3D4')), '/pego A1B2C3D4');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:ppp:penso:A1B2C3D4')), '/penso A1B2C3D4');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:ppp:passo:A1B2C3D4')), '/passo A1B2C3D4');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:ppp:pego:INVALIDO')), '');
});

test('aceita respostas interativas PPP reconhecidas em eventos append', () => {
  const response = {
    messageTimestamp: Math.floor(Date.now() / 1000),
    message: {
      interactiveResponseMessage: {
        nativeFlowResponseMessage: {
          paramsJson: JSON.stringify({ id: 'tico:ppp:pego:A1B2C3D4' }),
        },
      },
    },
  };

  assert.equal(shouldProcessPlayInteractiveUpsert('append', [response]), true);
});

test('monta uma lista Native Flow com selecção única e IDs das opções', () => {
  const { buildNativeFlowMessage } = require('../../../src/handlers/utilidade/play-interactive');
  const generated = buildNativeFlowMessage(GROUP, USER, {
    title: 'Tico Quiz',
    bodyText: 'Escolhe uma alternativa.',
    list: {
      buttonTitle: 'Seleccionar',
      sections: [{
        title: 'Respostas',
        rows: [
          { title: 'A) 1943', id: 'tico:quiz:answer:a' },
          { title: 'B) 1944', description: 'Alternativa B', id: 'tico:quiz:answer:b' },
          { title: 'C) 1945', id: 'tico:quiz:answer:c' },
          { title: 'D) 1946', id: 'tico:quiz:answer:d' },
        ],
      }],
    },
  });
  const nativeButton = generated.message.interactiveMessage.nativeFlowMessage.buttons[0];
  const params = JSON.parse(nativeButton.buttonParamsJson);

  assert.equal(nativeButton.name, 'single_select');
  assert.equal(params.title, 'Seleccionar');
  assert.equal(params.sections[0].rows.length, 4);
  assert.equal(params.sections[0].rows[2].id, 'tico:quiz:answer:c');
  assert.equal(params.sections[0].rows[1].description, 'Alternativa B');
});

test('limita listas Native Flow a dez opções e exige IDs válidos', () => {
  const { buildNativeFlowMessage } = require('../../../src/handlers/utilidade/play-interactive');
  const rows = Array.from({ length: 11 }, (_, index) => ({
    title: 'Opção ' + (index + 1),
    id: 'tico:test:' + (index + 1),
  }));
  assert.throws(() => buildNativeFlowMessage(GROUP, USER, {
    list: { sections: [{ title: 'Opções', rows }] },
  }), /1 a 10 opções/);
  assert.throws(() => buildNativeFlowMessage(GROUP, USER, {
    list: { sections: [{ title: 'Opções', rows: [{ title: 'Sem ID' }] }] },
  }), /título e id/);
});

test('mapeia as novas listas e confirmações para comandos internos limitados', () => {
  const resposta = id => ({
    interactiveResponseMessage: {
      nativeFlowResponseMessage: { paramsJson: JSON.stringify({ id }) },
    },
  });
  assert.equal(extractPlayInteractiveCommand(resposta('tico:atividade:remover:1')), '/remover 1');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:atividade:manter:12')), '/manter 12');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:atividade:remover:0')), '');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:atividade:manter:100000')), '');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:quiz:answer:c')), '/quizresposta C');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:shop:category:pets')), '/ticoloja-categoria pets 1');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:shop:category:tech:2')), '/ticoloja-categoria tech 2');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:shop:item:racaopremium')), '/ticoloja-item racaopremium');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:shop:confirm:0123456789abcdef')), '/ticoloja-confirm 0123456789abcdef');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:shop:cancel:0123456789abcdef')), '/ticoloja-cancel 0123456789abcdef');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:pet:menu:4')), '/menupet 4');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:pet:menu:back')), '/menupet');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:pet:activate:12')), '/ticopet-collection-activate legacy 12');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:pet:collection:page:3')), '/colecaopet 3');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:pet:catch:normal')), '/capturapet padrao');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:pet:catch:ultrabola')), '/capturapet ultrabola');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:relationship:accept')), '/euaceito');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:relationship:reject')), '/eurecuso');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:relationship:accept:0123456789abcdef')), '/euaceito 0123456789abcdef');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:relationship:reject:0123456789abcdef')), '/eurecuso 0123456789abcdef');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:quiz:answer:b:0123456789abcdef')), '/quizresposta B 0123456789abcdef');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:play:mp4:0123456789abcdef')), '/playmp4 0123456789abcdef');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:play:doc:0123456789abcdef')), '/playdoc 0123456789abcdef');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:pet:collection:activate:0123456789abcdef:4')), '/ticopet-collection-activate 0123456789abcdef 4');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:pet:collection:page:0123456789abcdef:2')), '/ticopet-collection-page 0123456789abcdef 2');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:shop:confirm:not-a-token')), '');
  assert.equal(extractPlayInteractiveCommand(resposta('tico:shop:item:unknown!')), '');
});

test('as respostas Native Flow de Quiz e compras também passam pelo filtro de upsert', () => {
  const makeResponse = id => ({
    key: { remoteJid: GROUP, participant: USER, fromMe: false },
    messageTimestamp: Math.floor(Date.now() / 1000),
    message: {
      interactiveResponseMessage: {
        nativeFlowResponseMessage: { paramsJson: JSON.stringify({ id }) },
      },
    },
  });
  assert.equal(shouldProcessPlayInteractiveUpsert('append', [
    makeResponse('tico:quiz:answer:a'),
  ]), true);
  assert.equal(shouldProcessPlayInteractiveUpsert('append', [
    makeResponse('tico:shop:confirm:0123456789abcdef'),
  ]), true);
  assert.equal(shouldProcessPlayInteractiveUpsert('append', [
    makeResponse('tico:shop:confirm:bad-token'),
  ]), false);
});

test('aceita comandos prefixados recentes recebidos como append (entrega offline)', () => {
  const now = 1_800_000_000;
  const message = {
    message: { conversation: '/menu' },
    messageTimestamp: now - 30,
  };
  assert.equal(shouldProcessPlayInteractiveUpsert('append', [message], now), true);
  assert.equal(shouldProcessPlayInteractiveUpsert('append', [{
    message: { extendedTextMessage: { text: '  !status' } },
    messageTimestamp: now - 60,
  }], now), true);
});

test('não reproduz comandos antigos nem texto comum no histórico append', () => {
  const now = 1_800_000_000;
  assert.equal(shouldProcessPlayInteractiveUpsert('append', [{
    message: { conversation: '/menu' },
    messageTimestamp: now - 601,
  }], now), false);
  assert.equal(shouldProcessPlayInteractiveUpsert('append', [{
    message: { conversation: 'olá, tudo bem?' },
    messageTimestamp: now - 10,
  }], now), false);
});

test('não aceita comando append sem timestamp válido ou com data muito futura', () => {
  const now = 1_800_000_000;
  assert.equal(shouldProcessPlayInteractiveUpsert('append', [{
    message: { conversation: '/menu' },
  }], now), false);
  assert.equal(shouldProcessPlayInteractiveUpsert('append', [{
    message: { conversation: '/menu' },
    messageTimestamp: now + 61,
  }], now), false);
});

test('notify permanece aceito independentemente do timestamp', () => {
  assert.equal(shouldProcessPlayInteractiveUpsert('notify', [{
    message: { conversation: '/menu' },
  }], 1_800_000_000), true);
});
