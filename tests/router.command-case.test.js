'use strict';

process.env.TICO_TEST_MODE = '1';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const idEventoTeste = (prefixo) => `${prefixo}-${randomUUID()}`;
const router = require('../src/router');
const utilidadeHandler = require('../src/handlers/utilidade');
const downloadsHandler = require('../src/handlers/utilidade/downloads');
const pingHandler = require('../src/handlers/extras/ping');
const menusHandler = require('../src/handlers/menus');
const audioStickerHandler = require('../src/handlers/audio-sticker');
const atividadeSemanalHandler = require('../src/handlers/grupo/atividade-semanal');
const grupoHandler = require('../src/handlers/grupo');
const GrupoConfig = require('../src/models/GrupoConfig');
const { msgCount, groupMsgCount } = require('../src/utils/persistence');
const diversaoHandler = require('../src/handlers/diversao');
const {
  montarMensagemAtividadeAtivada,
  montarPainelPendenciasAtividade,
  montarPainelComandosAtividade,
} = require('../src/handlers/grupo/atividade-semanal.comandos');

test('painéis e comandos derivados da actividade usam a moldura compacta', () => {
  const topo = '┏┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┓';
  const painelComandos = montarPainelComandosAtividade('!');
  const painelPendencias = montarPainelPendenciasAtividade('!', [
    { numero: 1, nome: 'Maria', mensagens: 42, meta: 100 },
  ]);
  assert.equal(painelComandos.split('\n')[0], topo);
  assert.equal(painelPendencias.split('\n')[0], topo);
  assert.match(painelComandos, /!atvverificar/u);
  assert.match(painelPendencias, /!remover NÚMERO/u);
});
test('/atividade on monta a mensagem de activação no formato solicitado', () => {
  assert.equal(montarMensagemAtividadeAtivada(100, 42), [
    '┏┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┓',
    '┋✦ ✅ ACTIVIDADE SEMANAL ACTIVADA ✦',
    '┗┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┛',
    '┋• A fiscalização semanal foi activada neste grupo.',
    '┋• Meta: 100 mensagens válidas',
    '┋• Participantes reconhecidos: 42',
    '┋• Tolerância inicial: um ciclo semanal completo.',
    '┋• Fiscalização: domingo, às 20h.',
    '┋',
    '┋• No encerramento semanal, os administradores serão mencionados e decidirão individualmente quem deve ser removido por não atingir a meta.',
    '┋',
    '┋• Anti-Flood rígido activo: seis mensagens em cinco segundos, três repetições exactas em trinta segundos ou mais de quinze figurinhas em dez minutos provocam remoção imediata.',
    '┋• Não há advertência prévia. Administradores são isentos.',
    '┋━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
  ].join('\n'));
});
test('/ping encaminha para o novo cartão de diagnóstico', async () => {
  const original = pingHandler.handleBotPing;
  const calls = [];
  const sock = { sendMessage: async () => ({}) };
  const sender = '5511999999999@s.whatsapp.net';
  pingHandler.handleBotPing = async (...args) => { calls.push(args); };

  try {
    const msg = {
      key: { remoteJid: sender, fromMe: false, id: idEventoTeste('ping-route-test') },
      message: { conversation: '/ping' },
      pushName: 'Teste',
    };
    await router.handleMessage(sock, msg);
    assert.equal(calls.length, 1);
    assert.equal(calls[0][1], msg);
    assert.equal(calls[0][2], sender);
    assert.equal(calls[0].length, 3, 'o /ping não deve receber o contador de utilizações');
  } finally {
    pingHandler.handleBotPing = original;
  }
});

test('/charada e /charadas encaminham para o mesmo handler', async () => {
  const original = diversaoHandler.handleCharada;
  const calls = [];
  const sock = { sendMessage: async () => ({}) };
  const sender = '5511999999999@s.whatsapp.net';
  diversaoHandler.handleCharada = async (...args) => { calls.push(args); };

  try {
    for (const command of ['/charada', '/charadas']) {
      const msg = {
        key: { remoteJid: sender, fromMe: false, id: idEventoTeste('charada-route-test') },
        message: { conversation: command },
        pushName: 'Teste',
      };
      await router.handleMessage(sock, msg);
    }

    assert.equal(calls.length, 2);
    assert.equal(calls[0][1].message.conversation, '/charada');
    assert.equal(calls[1][1].message.conversation, '/charadas');
    assert.equal(calls[0][2], sender);
    assert.equal(calls[1][2], sender);
  } finally {
    diversaoHandler.handleCharada = original;
  }
});

test('/matar encaminha para o handler de brincadeira', async () => {
  const original = diversaoHandler.handleMatar;
  const calls = [];
  const sock = { sendMessage: async () => ({}) };
  const sender = '5511999999999@s.whatsapp.net';
  diversaoHandler.handleMatar = async (...args) => { calls.push(args); };

  try {
    const msg = {
      key: { remoteJid: sender, fromMe: false, id: idEventoTeste('matar-route-test') },
      message: { conversation: '/matar' },
      pushName: 'Teste',
    };
    await router.handleMessage(sock, msg);

    assert.equal(calls.length, 1);
    assert.equal(calls[0][1], msg);
    assert.equal(calls[0][3], sender);
  } finally {
    diversaoHandler.handleMatar = original;
  }
});


test('/brincadeiras tornou-se atalho para o /menujogos consolidado', async () => {
  const original = utilidadeHandler.handleMenuJogos;
  const calls = [];
  const sock = { sendMessage: async () => ({}) };
  const sender = '5511999999999@s.whatsapp.net';
  utilidadeHandler.handleMenuJogos = async (...args) => { calls.push(args); };

  try {
    const msg = {
      key: { remoteJid: sender, fromMe: false, id: idEventoTeste('brincadeiras-alias-test') },
      message: { conversation: '/brincadeiras' },
      pushName: 'Teste',
    };
    await router.handleMessage(sock, msg);

    assert.equal(calls.length, 1);
    assert.equal(calls[0][1], msg);
    assert.equal(calls[0][2], sender);
  } finally {
    utilidadeHandler.handleMenuJogos = original;
  }
});

test('normaliza maiúsculas e minúsculas no nome de qualquer comando', () => {
  const examples = [
    ['/Play Daft Punk - Get Lucky', '/play Daft Punk - Get Lucky'],
    ['/BAN 5511999999999', '/ban 5511999999999'],
    ['!STICKER Texto Original', '!sticker Texto Original'],
    ['.MeUpAiNeL', '.meupainel'],
    ['#CLIMA Cuiabá', '#clima Cuiabá'],
    ['/PLAY', '/play'],
  ];

  for (const [input, expected] of examples) {
    assert.equal(router.normalizeCommandCaption(input), expected);
  }
});

test('preserva a capitalização dos argumentos e de mensagens comuns', () => {
  assert.equal(
    router.normalizeCommandCaption('/Play Taylor Swift - Love Story'),
    '/play Taylor Swift - Love Story'
  );
  assert.equal(
    router.normalizeCommandCaption('Taylor Swift - Love Story'),
    'Taylor Swift - Love Story'
  );
});

test('todos os comandos do /menubaixar são encaminhados sem diferenciar maiúsculas e minúsculas', async () => {
  const cases = [
    ['SoM', 'handleSom', 'Daft Punk - Get Lucky'],
    ['PlAy', 'handleSom', 'Taylor Swift - Love Story'],
    ['AuDiO', 'handleAudioDownload', 'https://example.com/audio.mp3'],
    ['PLAYMP4', 'handlePlayMp4', ''],
    ['PlayDoc', 'handlePlayDoc', ''],
    ['LETRAMÚSICA', 'handleLetraMusica', 'Radiohead - Creep'],
    ['LeTraMuSiCa', 'handleLetraMusica', 'Adele - Hello'],
    ['leTrAmSc', 'handleLetraMusica', 'Coldplay - Yellow'],
    ['TikTok', 'handleTiktok', 'https://www.tiktok.com/@example/video/123'],
    ['SaVe', 'handleSave', 'https://example.com/video'],
    ['SaveRec', 'handleSaveRec', 'https://example.com/video'],
    ['PINterest', 'handlePinterest', 'https://pinterest.com/pin/123'],
    ['Pinterest2', 'handlePinterest', 'https://pinterest.com/pin/456'],
  ];

  const calls = [];
  const originals = new Map();
  const sock = { sendMessage: async () => ({}) };
  const sender = '5511999999999@s.whatsapp.net';

  const stub = (target, name) => {
    const key = (target === downloadsHandler ? 'downloads:' : 'utilidade:') + name;
    if (!originals.has(key)) originals.set(key, { target, name, value: target[name] });
    target[name] = async (...args) => {
      calls.push({ name, args });
      return undefined;
    };
  };

  for (const [, method] of cases) {
    stub(method === 'handlePinterest' ? downloadsHandler : utilidadeHandler, method);
  }

  try {
    for (const [command, method, args] of cases) {
      const before = calls.length;
      const body = '/' + command + (args ? ' ' + args : '');
      const msg = {
        key: { remoteJid: sender, fromMe: false },
        message: { conversation: body },
        pushName: 'Teste',
      };

      await router.handleMessage(sock, msg);

      assert.equal(calls.length, before + 1, '/' + command + ' deve chamar um único handler');
      assert.equal(calls.at(-1).name, method, '/' + command + ' deve chamar ' + method);
      if (args) {
        const forwardedCaption = calls.at(-1).args.find(value =>
          typeof value === 'string' && value.startsWith('/')
        );
        assert.equal(
          forwardedCaption,
          '/' + command.toLowerCase() + ' ' + args,
          '/' + command + ' deve normalizar somente o nome e preservar os argumentos'
        );
      }
    }
  } finally {
    for (const { target, name, value } of originals.values()) {
      target[name] = value;
    }
  }
});

test('play interactive button replies dispatch to the existing handlers', async () => {
  const cases = [
    ['tico:play:mp4', 'handlePlayMp4'],
    ['tico:play:doc', 'handlePlayDoc'],
  ];
  const calls = [];
  const originals = new Map();
  const sock = { sendMessage: async () => ({}) };
  const sender = '5511999999999@s.whatsapp.net';

  try {
    for (const [, method] of cases) {
      originals.set(method, utilidadeHandler[method]);
      utilidadeHandler[method] = async (...args) => { calls.push({ method, args }); };
    }

    for (const [id, method] of cases) {
      const before = calls.length;
      const msg = {
        key: { remoteJid: sender, fromMe: false, id: idEventoTeste('play-click-' + id) },
        message: {
          interactiveResponseMessage: {
            nativeFlowResponseMessage: { paramsJson: JSON.stringify({ id }) },
          },
        },
        pushName: 'Test',
      };

      await router.handleMessage(sock, msg);
      assert.equal(calls.length, before + 1);
      assert.equal(calls.at(-1).method, method);
    }
  } finally {
    for (const [method, originalHandler] of originals) utilidadeHandler[method] = originalHandler;
  }
});


test('/remover N e /manter N encaminham a decisão numérica, inclusive pelo menu interativo', async () => {
  const original = atividadeSemanalHandler.handleAtividade;
  const chamadas = [];
  const sock = { sendMessage: async () => ({}) };
  const sender = '5511999999999@s.whatsapp.net';
  atividadeSemanalHandler.handleAtividade = async (...args) => { chamadas.push(args); };

  try {
    const comandos = [
      {
        key: { remoteJid: sender, fromMe: false, id: idEventoTeste('atividade-remover-1') },
        message: { conversation: '/remover 1' },
        pushName: 'Admin de teste',
      },
      {
        key: { remoteJid: sender, fromMe: false, id: idEventoTeste('atividade-manter-2') },
        message: {
          interactiveResponseMessage: {
            nativeFlowResponseMessage: {
              paramsJson: JSON.stringify({ id: 'tico:atividade:manter:2' }),
            },
          },
        },
        pushName: 'Admin de teste',
      },
      {
        key: { remoteJid: sender, fromMe: false, id: idEventoTeste('atividade-pendente-3') },
        message: { conversation: '/atvpendente' },
        pushName: 'Admin de teste',
      },
      {
        key: { remoteJid: sender, fromMe: false, id: idEventoTeste('atividade-verificar-4') },
        message: { conversation: '/atvverificar' },
        pushName: 'Admin de teste',
      },
      {
        key: { remoteJid: sender, fromMe: false, id: idEventoTeste('atividade-verificar-alias-curto-5') },
        message: { conversation: '/atverificar' },
        pushName: 'Admin de teste',
      },
      {
        key: { remoteJid: sender, fromMe: false, id: idEventoTeste('atividade-meta-6') },
        message: { conversation: '/atvmeta 100' },
        pushName: 'Admin de teste',
      },
      {
        key: { remoteJid: sender, fromMe: false, id: idEventoTeste('atividade-verificar-alias-6') },
        message: { conversation: '/atividade verificar' },
        pushName: 'Admin de teste',
      },
      {
        key: { remoteJid: sender, fromMe: false, id: idEventoTeste('atividade-meta-alias-7') },
        message: { conversation: '/atividade meta 100' },
        pushName: 'Admin de teste',
      },
    ];

    for (const msg of comandos) await router.handleMessage(sock, msg);

    assert.equal(chamadas.length, 8);
    assert.equal(chamadas[0][4], 'remover 1');
    assert.equal(chamadas[1][4], 'manter 2');
    assert.equal(chamadas[2][4], 'pendente');
    assert.equal(chamadas[3][4], 'verificar');
    assert.equal(chamadas[4][4], 'verificar');
    assert.equal(chamadas[5][4], 'meta 100');
    assert.equal(chamadas[6][4], 'verificar');
    assert.equal(chamadas[7][4], 'meta 100');
    assert.equal(chamadas.every(chamada => chamada[7] === 'interativo'), true);
  } finally {
    atividadeSemanalHandler.handleAtividade = original;
  }
});

test('os menus principais também aceitam variações de maiúsculas e minúsculas', async () => {
  const cases = [
    ['MENUBAIXAR', 'handleMenuBaixar'],
    ['MenuUtil', 'handleMenuUtil'],
    ['MENUJOGOS', 'handleMenuJogos'],
    ['mEnU', 'handleMenu'],
  ];
  const calls = [];
  const originals = new Map();
  const sock = { sendMessage: async () => ({}) };
  const sender = '5511999999999@s.whatsapp.net';

  try {
    for (const [, method] of cases) {
      originals.set(method, utilidadeHandler[method]);
      utilidadeHandler[method] = async () => { calls.push(method); };
    }

    for (const [command, method] of cases) {
      const before = calls.length;
      await router.handleMessage(sock, {
        key: { remoteJid: sender, fromMe: false },
        message: { conversation: '/' + command },
        pushName: 'Teste',
      });
      assert.equal(calls.length, before + 1, '/' + command + ' deve ser reconhecido');
      assert.equal(calls.at(-1), method);
    }
  } finally {
    for (const [method, original] of originals) {
      utilidadeHandler[method] = original;
    }
  }
});


test('/menuvip encaminha para o menu dedicado do Tico VIP', async () => {
  const original = menusHandler.handleMenuVip;
  const calls = [];
  const sock = { sendMessage: async () => ({}) };
  const sender = '5511999999999@s.whatsapp.net';

  menusHandler.handleMenuVip = async (...args) => { calls.push(args); };
  try {
    await router.handleMessage(sock, {
      key: { remoteJid: sender, fromMe: false },
      message: { conversation: '!menuvip' },
      pushName: 'Teste',
    });
  } finally {
    menusHandler.handleMenuVip = original;
  }

  assert.equal(calls.length, 1);
  assert.equal(calls[0][2], sender);
  assert.equal(typeof calls[0][3], 'function');
});

test('roteador aplica a identidade visual geral sem repetir a marca do Tico', async () => {
  const original = menusHandler.handleMenuVip;
  let enviada = null;
  const sock = { async sendMessage(...args) { enviada = args; return true; } };
  const sender = '5511999999999@s.whatsapp.net';

  menusHandler.handleMenuVip = async (socket, _msg, jid) => {
    await socket.sendMessage(jid, { text: '✅ *AÇÃO CONCLUÍDA*\nTudo certo!' });
  };
  try {
    await router.handleMessage(sock, {
      key: { remoteJid: sender, fromMe: false },
      message: { conversation: '!menuvip' },
      pushName: 'Teste',
    });
  } finally {
    menusHandler.handleMenuVip = original;
  }

  assert.equal(enviada[1].text, '┋✓ ✅ *AÇÃO CONCLUÍDA*\n┋• Tudo certo!');
  assert.doesNotMatch(enviada[1].text, /🔥\s*Tico\s*🔥|MENSAGEM DO TICO/u);
  assert.doesNotMatch(enviada[1].text, /┏━━〔|┃ /u);
  assert.doesNotMatch(enviada[1].text, /╰━━━━━━━━.*TICO BOT.*╯/u);
  assert.notEqual(enviada[1].text.trimEnd().split(/\r?\n/u).at(-1), '━━━━━━━━━━━━━━━━━━━━━━━━');
});


test('/cortaraudio encaminha o pedido e a duração ao handler de áudio', async () => {
  const original = audioStickerHandler.handleCutAudio;
  const calls = [];
  const sock = { sendMessage: async () => ({}) };
  const sender = '5511999999999@s.whatsapp.net';
  audioStickerHandler.handleCutAudio = async (...args) => { calls.push(args); };

  try {
    const msg = {
      key: { remoteJid: sender, fromMe: false, id: idEventoTeste('cut-audio-route-test') },
      message: {
        extendedTextMessage: {
          text: '/cortaraudio 30',
          contextInfo: {
            stanzaId: 'audio-to-cut',
            quotedMessage: {
              audioMessage: { mimetype: 'audio/ogg', seconds: 34 },
            },
          },
        },
      },
      pushName: 'Teste',
    };
    await router.handleMessage(sock, msg);
  } finally {
    audioStickerHandler.handleCutAudio = original;
  }

  assert.equal(calls.length, 1);
  assert.equal(calls[0][2].extendedTextMessage.contextInfo.stanzaId, 'audio-to-cut');
  assert.equal(calls[0][4], '/cortaraudio 30');
});


test('/splay encaminha a pesquisa e a figurinha citada ao handler de figurinhas sonoras', async () => {
  const original = audioStickerHandler.handleYoutubeSoundSticker;
  const calls = [];
  const sock = { sendMessage: async () => ({}) };
  const sender = '5511999999999@s.whatsapp.net';
  audioStickerHandler.handleYoutubeSoundSticker = async (...args) => { calls.push(args); };

  try {
    const msg = {
      key: { remoteJid: sender, fromMe: false, id: idEventoTeste('splay-route-test') },
      message: {
        extendedTextMessage: {
          text: '/splay áudio de gemidão',
          contextInfo: {
            stanzaId: 'sticker-to-sound',
            quotedMessage: { stickerMessage: { mimetype: 'image/webp' } },
          },
        },
      },
      pushName: 'Teste',
    };
    await router.handleMessage(sock, msg);
  } finally {
    audioStickerHandler.handleYoutubeSoundSticker = original;
  }

  assert.equal(calls.length, 1);
  assert.equal(calls[0][2].extendedTextMessage.contextInfo.stanzaId, 'sticker-to-sound');
  assert.equal(calls[0][6], '/splay áudio de gemidão');
});


test('/rankmsg encaminha para o ranking de mensagens', async () => {
  const originalRanking = grupoHandler.handleRanking;
  const originalFindOne = GrupoConfig.findOne;
  const calls = [];
  const sock = { sendMessage: async () => ({}) };
  const jid = '120363000000000001@g.us';
  const sender = '5511990000001@s.whatsapp.net';
  const groupCounterKey = jid + '|' + sender;
  const previousGlobalCount = msgCount.get(sender);
  const previousGroupCount = groupMsgCount.get(groupCounterKey);
  let countAfterRankmsg = null;

  GrupoConfig.findOne = () => ({ select() { return this; }, lean: async () => null });
  grupoHandler.handleRanking = async (...args) => { calls.push(args); };

  try {
    await router.handleMessage(sock, {
      key: { remoteJid: jid, participant: sender, fromMe: false, id: idEventoTeste('rankmsg-route-test') },
      message: { conversation: '/rankmsg' },
      pushName: 'Teste',
    });
    countAfterRankmsg = groupMsgCount.get(groupCounterKey);
  } finally {
    grupoHandler.handleRanking = originalRanking;
    GrupoConfig.findOne = originalFindOne;
    if (previousGlobalCount === undefined) msgCount.delete(sender);
    else msgCount.set(sender, previousGlobalCount);
    if (previousGroupCount === undefined) groupMsgCount.delete(groupCounterKey);
    else groupMsgCount.set(groupCounterKey, previousGroupCount);
  }

  assert.equal(calls.length, 1, '/rankmsg não chegou ao handler de ranking');
  assert.equal(calls[0][2], jid);
  assert.equal(calls[0][3], groupMsgCount, '/rankmsg precisa receber o contador separado por grupo');
  assert.equal(countAfterRankmsg, (previousGroupCount || 0) + 1, 'a mensagem deve ser contabilizada somente no grupo de origem');
  assert.equal(calls[0][4], router.contactNames);
});
