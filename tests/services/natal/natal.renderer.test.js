'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  MAX_PARTICIPANTES_VISIVEIS,
  MAX_FOTO_BYTES,
  MAX_TOTAL_FOTOS_BYTES,
  detectarMimeFoto,
  prepararParticipantes,
  gerarArvoreHtml,
  createNatalRenderer,
} = require('../../../src/services/natal/natal.renderer');

const ASSINATURA_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const ASSINATURA_PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(8),
]);
const ASSINATURA_WEBP = Buffer.from('RIFFxxxxWEBP', 'ascii');

test('detecta apenas formatos de fotografia suportados', () => {
  assert.equal(detectarMimeFoto(ASSINATURA_JPEG), 'image/jpeg');
  assert.equal(detectarMimeFoto(ASSINATURA_PNG), 'image/png');
  assert.equal(detectarMimeFoto(ASSINATURA_WEBP), 'image/webp');
  assert.equal(detectarMimeFoto(Buffer.from('<svg></svg>')), null);
  assert.equal(detectarMimeFoto(Buffer.from('texto')), null);
});

test('gera HTML da árvore e escapa nomes de grupos e participantes', () => {
  const html = gerarArvoreHtml({
    grupoNome: '<script>alert("grupo")</script>',
    participantes: [{ nome: '<img src=x onerror=alert(1)>' }],
    totalEnfeites: 1,
  });

  assert.match(html, /Árvore de Natal/u);
  assert.match(html, /&lt;script&gt;alert\(&quot;grupo&quot;\)&lt;\/script&gt;/u);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/u);
  assert.doesNotMatch(html, /<script>/u);
  assert.doesNotMatch(html, /<[^>]*\sonerror=/u);
  assert.match(html, /Fazendo esta árvore crescer/u);
});

test('incorpora fotografias em data URL e não depende de recursos externos', () => {
  const html = gerarArvoreHtml({
    participantes: [{ nome: 'Felipe', foto: ASSINATURA_JPEG }],
  });

  assert.match(html, /data:image\/jpeg;base64,/u);
  assert.doesNotMatch(html, /https?:\/\//u);
  assert.match(html, /<img class="avatar"/u);
});

test('usa iniciais quando a fotografia não existe ou não é uma imagem segura', () => {
  const html = gerarArvoreHtml({
    participantes: [
      { nome: 'Felipe Santos', fotoDataUrl: 'https://example.com/avatar.jpg' },
      { nome: 'Maria', foto: Buffer.from('<svg></svg>') },
    ],
  });

  assert.match(html, />FS<\/span>/u);
  assert.match(html, />MA<\/span>/u);
  assert.doesNotMatch(html, /example\.com/u);
  assert.equal((html.match(/<svg class="garlands"/gu) || []).length, 1);
});

test('desenha até 30 participantes na árvore e informa os restantes', () => {
  const participantes = Array.from({ length: MAX_PARTICIPANTES_VISIVEIS + 5 }, (_, indice) => ({
    nome: 'Membro ' + (indice + 1),
  }));
  const html = gerarArvoreHtml({ participantes, totalEnfeites: participantes.length });

  assert.equal((html.match(/class="participant participant-/gu) || []).length, MAX_PARTICIPANTES_VISIVEIS);
  assert.equal((html.match(/class="tree-row tree-row-/gu) || []).length, 7);
  assert.match(html, /\+5 participantes também fazem parte desta árvore/u);
  assert.match(html, /35 pessoas enfeitando<\/strong>/u);
});

test('ignora fotografias acima dos limites individuais e totais', () => {
  const grande = Buffer.concat([ASSINATURA_JPEG, Buffer.alloc(MAX_FOTO_BYTES)]);
  const participantes = Array.from({ length: MAX_PARTICIPANTES_VISIVEIS }, (_, indice) => ({
    nome: 'Membro ' + indice,
    foto: grande,
  }));
  const preparados = prepararParticipantes(participantes);

  assert.equal(preparados.length, MAX_PARTICIPANTES_VISIVEIS);
  assert.equal(preparados.every(item => item.fotoDataUrl === null), true);

  const pequena = Buffer.concat([ASSINATURA_JPEG, Buffer.alloc(1024)]);
  const listaFotos = Array.from({ length: MAX_PARTICIPANTES_VISIVEIS }, (_, indice) => ({
    nome: 'Pessoa ' + indice,
    foto: pequena,
  }));
  const preparadosComLimite = prepararParticipantes(listaFotos);
  const bytesCodificados = preparadosComLimite
    .filter(item => item.fotoDataUrl)
    .reduce((total, item) => total + Buffer.from(item.fotoDataUrl.split(',')[1], 'base64').length, 0);
  assert.ok(bytesCodificados <= MAX_TOTAL_FOTOS_BYTES);
});

test('renderizarArvore usa o renderizador HTML partilhado com as dimensões padrão', async () => {
  const chamadas = [];
  const render = async (...args) => {
    chamadas.push(args);
    return Buffer.from('png-renderizado');
  };
  const natal = createNatalRenderer({ render, sendImage: async () => null });

  const imagem = await natal.renderizarArvore({ grupoNome: 'Família Tico' });

  assert.deepEqual(imagem, Buffer.from('png-renderizado'));
  assert.equal(chamadas.length, 1);
  assert.match(chamadas[0][0], /Família Tico/u);
  assert.deepEqual(chamadas[0][1], {
    width: 1080,
    viewportHeight: 1500,
    maxHeight: 1800,
    timeoutMs: 15000,
  });
});

test('enviarArvore envia PNG pronto pelo sender central e preserva legenda/menção', async () => {
  const chamadas = [];
  const quoted = { key: { id: 'quoted' } };
  const buffer = Buffer.from('png-natal');
  const natal = createNatalRenderer({
    render: async () => buffer,
    sendBuffer: async (...args) => {
      chamadas.push(args);
      return { key: { id: 'natal-image' } };
    },
  });
  const sock = { sendMessage: async () => {} };

  const resultado = await natal.enviarArvore(sock, '120363012345678901@g.us', {
    grupoNome: 'Grupo Natalino',
    participantes: [{ idWhatsApp: '5511999999999@s.whatsapp.net', nome: 'Felipe' }],
  }, {
    caption: '🎄 Árvore pronta!',
    quoted,
    mentions: ['5511999999999@s.whatsapp.net'],
    renderOptions: { timeoutMs: 20000 },
  });

  assert.deepEqual(resultado, { key: { id: 'natal-image' } });
  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0][0], sock);
  assert.equal(chamadas[0][1], '120363012345678901@g.us');
  assert.deepEqual(chamadas[0][2].image, buffer);
  assert.equal(chamadas[0][2].caption, '🎄 Árvore pronta!');
  assert.deepEqual(chamadas[0][2].mentions, ['5511999999999@s.whatsapp.net']);
  assert.equal(chamadas[0][3].quoted, quoted);
});

test('reutiliza o PNG anterior enquanto a lista de participantes não muda', async () => {
  let renderizacoes = 0;
  let resolucoesFotos = 0;
  const envios = [];
  const natal = createNatalRenderer({
    render: async () => {
      renderizacoes += 1;
      return Buffer.from('png-' + renderizacoes);
    },
    sendBuffer: async (...args) => {
      envios.push(args);
      return { key: { id: 'envio-' + envios.length } };
    },
  });
  const sock = { sendMessage: async () => {} };
  const grupo = '120363012345678901@g.us';
  const primeiro = {
    grupoNome: 'Grupo Natalino',
    participantes: [{ idWhatsApp: '5511999999999@s.whatsapp.net', nome: 'Felipe' }],
    totalEnfeites: 1,
  };

  await natal.enviarArvore(sock, grupo, primeiro, {
    resolverParticipantes: async () => {
      resolucoesFotos += 1;
      return { participantes: [{ ...primeiro.participantes[0], fotoBuffer: Buffer.from('foto') }] };
    },
  });
  await natal.enviarArvore(sock, grupo, primeiro, { caption: 'Árvore novamente' });

  assert.equal(renderizacoes, 1);
  assert.equal(resolucoesFotos, 1);
  assert.equal(envios.length, 2);
  assert.deepEqual(envios[0][2].image, envios[1][2].image);

  const comNovoParticipante = {
    ...primeiro,
    participantes: [
      ...primeiro.participantes,
      { idWhatsApp: '5511888888888@s.whatsapp.net', nome: 'Maria' },
    ],
    totalEnfeites: 2,
  };
  await natal.enviarArvore(sock, grupo, comNovoParticipante, {
    resolverParticipantes: async () => {
      resolucoesFotos += 1;
      return { participantes: comNovoParticipante.participantes };
    },
  });

  assert.equal(renderizacoes, 2);
  assert.equal(resolucoesFotos, 2);
  assert.equal(envios.length, 3);
  assert.notDeepEqual(envios[1][2].image, envios[2][2].image);
});

test('rejeita construtores sem as dependências do renderizador e sender', () => {
  assert.throws(() => createNatalRenderer({ render: null }), TypeError);
  assert.throws(() => createNatalRenderer({ sendBuffer: null }), TypeError);
});


test('sender padrão usa o socket fornecido uma única vez', async () => {
  const envios = [];
  const natal = createNatalRenderer({
    render: async () => Buffer.from('png-pronto'),
  });
  const sock = {
    async sendMessage(jid, payload, opcoes) {
      envios.push({ jid, payload, opcoes });
      return { key: { id: 'socket-send' } };
    },
  };

  const resultado = await natal.enviarArvore(sock, '120363012345678901@g.us', {
    participantes: [],
    totalEnfeites: 0,
  }, {
    caption: 'Árvore do grupo',
  });

  assert.deepEqual(resultado, { key: { id: 'socket-send' } });
  assert.equal(envios.length, 1);
  assert.deepEqual(envios[0].payload.image, Buffer.from('png-pronto'));
  assert.equal(envios[0].payload.caption, 'Árvore do grupo');
});
