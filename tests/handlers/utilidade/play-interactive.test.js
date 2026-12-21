'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { WAMessageStubType } = require('@whiskeysockets/baileys');
const {
  buildNativeFlowMessage,
  buildPlayInteractiveMessage,
  buildPlayInteractiveRelayNodes,
  extractPlayInteractiveCommand,
  shouldProcessPlayInteractiveUpsert,
  shouldProcessMessageUpsert,
  sendNativeFlowList,
  sendPlayInteractiveMenu,
} = require('../../../src/handlers/utilidade/play-interactive');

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

test('acrescenta bot/biz_bot às mensagens interativas privadas, sem mudar grupos', () => {
  const nodes = buildPlayInteractiveRelayNodes(CHAT);
  assert.equal(nodes[0].tag, 'biz');
  assert.deepEqual(nodes[1], { tag: 'bot', attrs: { biz_bot: '1' } });
  assert.equal(buildPlayInteractiveRelayNodes('123456789@g.us').length, 1);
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

test('envia respostas rápidas no privado com relayMessage e o nó bot/biz_bot', async () => {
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
  assert.deepEqual(relayed.relayOptions.additionalNodes, [
    { tag: 'bot', attrs: { biz_bot: '1' } },
  ]);
});

test('envia listas single_select no privado com o nó bot/biz_bot', async () => {
  let relayed = null;
  const sock = {
    user: { id: USER },
    async sendMessage() { assert.fail('O privado não deve usar o envio sem nó bot.'); },
    async relayMessage(jid, message, relayOptions) {
      relayed = { jid, message, relayOptions };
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
  const nativeButton = relayed.message.interactiveMessage.nativeFlowMessage.buttons[0];
  assert.equal(nativeButton.name, 'single_select');
  const params = JSON.parse(nativeButton.buttonParamsJson);
  assert.equal(params.title, 'Ver categorias');
  assert.deepEqual(relayed.relayOptions.additionalNodes, [
    { tag: 'bot', attrs: { biz_bot: '1' } },
  ]);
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

test('aceita cliques quick_reply do Baileys 7.2.4 como templateButtonReplyMessage', () => {
  const response = {
    key: { remoteJid: CHAT, participant: USER, fromMe: false },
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
