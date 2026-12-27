'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  formatarDataAniversario,
  numeroSeguro,
  obterSaldoPerfil,
  obterXpPerfil,
  montarTextoPetPerfil,
  formatarStatusRelacionamento,
  obterSpawnAtivoGrupo,
  textoPerfilSeguro,
  combinarCarteirasPerfil,
  obterAniversarioIdentidades,
  deveExibirTelefone,
  formatarCabecalhoPerfil,
  adicionarSecaoPerfil,
  escaparHtml,
  detectarMimeImagem,
  obterFotoPerfil,
  enviarPerfilComFoto,
  gerarCartaoPerfilHtml,
} = require('../../../src/handlers/utilidade/perfil');
const { envolverSocketTico, enviarMensagemSemCartao } = require('../../../src/handlers/diversao/tico-ui');
const PetSpawn = require('../../../src/models/PetSpawn');

test('perfil utiliza cabeçalho ornamentado compacto, laterais contínuas e divisórias entre secções', () => {
  const secoes = [];
  adicionarSecaoPerfil(secoes, '🪪 IDENTIFICAÇÃO', ['👤 *Nome:* Teste']);
  adicionarSecaoPerfil(secoes, '📊 ATIVIDADE', ['💬 Mensagens: *12*']);

  const linhas = formatarCabecalhoPerfil(secoes).split('\n');
  assert.equal(linhas[0], '┏┉┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┉┓');
  assert.equal(linhas[1], '┋✦ 👤 PERFIL DO USUÁRIO ✦');
  assert.equal(linhas[2], '┗┉┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┉┛');
  assert.match(linhas[3], /^┋✧ 🪪 IDENTIFICAÇÃO ✧$/u);
  assert.match(linhas[4], /^┋• 👤 \*Nome:\* Teste$/u);
  assert.equal(linhas[5], '┋━━━━━━━━━━━━━━━━━━━━━━━━');
  assert.match(linhas[6], /^┋✧ 📊 ATIVIDADE ✧$/u);
  assert.match(linhas[7], /^┋• 💬 Mensagens: \*12\*$/u);
  assert.match(linhas[8], /^┋━+$/u);
  assert.ok(linhas.slice(3).every(linha => linha.startsWith('┋')));
});

test('escapa conteúdo dinâmico antes de inserir valores no HTML do perfil', () => {
  assert.equal(escaparHtml('<tag attr="x">Ana & João</tag>'), '&lt;tag attr=&quot;x&quot;&gt;Ana &amp; João&lt;/tag&gt;');

  const html = gerarCartaoPerfilHtml({
    nome: 'Ana <script>alert(1)</script>',
    telefone: '@5511999999999',
    bio: '</strong><script>alert(2)</script>',
    fotoDataUrl: 'data:image/jpeg;base64,AA==',
    mensagens: 120,
    comandos: 8,
    figurinhas: 4,
    total: 132,
    level: 3,
    xp: 75,
    xpNext: 100,
    xpPct: 75,
    atividade: '😊 Participativo',
    missoes: '2/3 concluídas',
  });

  assert.match(html, /Ana &lt;script&gt;alert\(1\)&lt;\/script&gt;/u);
  assert.match(html, /&lt;\/strong&gt;&lt;script&gt;alert\(2\)&lt;\/script&gt;/u);
  assert.match(html, /data:image\/jpeg;base64,AA==/u);
  assert.match(html, /width:75%/u);
  assert.match(html, /Noto Color Emoji/u);
  assert.match(html, /Segoe UI Emoji/u);
  assert.doesNotMatch(html, /<script>alert\(/u);
  assert.doesNotMatch(html, /https?:\/\//u);
  assert.doesNotMatch(html, /Participativo|Hiperativo|Calmo|Ativo/u);
  assert.doesNotMatch(html, /<span>Missões<\/span>/u);
});

test('identifica os formatos de imagem aceites para incorporar a fotografia do perfil', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const webp = Buffer.from('RIFF0000WEBP');
  const gif = Buffer.from('GIF89a000000');

  assert.equal(detectarMimeImagem(png), 'image/png');
  assert.equal(detectarMimeImagem(jpeg), 'image/jpeg');
  assert.equal(detectarMimeImagem(webp), 'image/webp');
  assert.equal(detectarMimeImagem(gif), 'image/gif');
  assert.equal(detectarMimeImagem(Buffer.from('texto')), null);
  assert.equal(detectarMimeImagem(null), null);
});

test('obtém foto do perfil usando os aliases PN/LID e devolve Buffer de imagem validado', async () => {
  const chamadas = [];
  const imagem = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const sock = {
    async profilePictureUrl(jid, tipo) {
      chamadas.push([jid, tipo]);
      if (jid === 'user@s.whatsapp.net') throw new Error('Foto indisponível para PN');
      return 'https://pps.whatsapp.net/profile-picture';
    },
  };
  const fetchFake = async url => ({
    ok: true,
    headers: { get: () => String(imagem.length) },
    arrayBuffer: async () => imagem.buffer.slice(imagem.byteOffset, imagem.byteOffset + imagem.byteLength),
  });

  const foto = await obterFotoPerfil(sock, {
    resolvedJid: 'user@s.whatsapp.net',
    lidJid: 'user@lid',
  }, 'user@lid', fetchFake);

  assert.deepEqual(chamadas, [
    ['user@s.whatsapp.net', 'image'],
    ['user@lid', 'image'],
  ]);
  assert.ok(Buffer.isBuffer(foto.buffer));
  assert.equal(foto.mimetype, 'image/png');
  assert.deepEqual(foto.buffer, imagem);
});

test('não incorpora imagem de perfil com URL insegura ou conteúdo que não seja imagem', async () => {
  const imagemInvalida = Buffer.from('conteúdo não é imagem');
  const sock = { profilePictureUrl: async () => 'http://example.com/avatar.jpg' };
  const fetchFake = async () => ({
    ok: true,
    headers: { get: () => String(imagemInvalida.length) },
    arrayBuffer: async () => imagemInvalida.buffer.slice(imagemInvalida.byteOffset, imagemInvalida.byteOffset + imagemInvalida.byteLength),
  });
  assert.equal(await obterFotoPerfil(sock, { resolvedJid: 'user@s.whatsapp.net' }, null, fetchFake), null);
});

test('envia a foto e o texto do perfil juntos na mesma mensagem, usando legenda', async () => {
  const mensagens = [];
  const socketOriginal = {
    async sendMessage(jid, payload, options) {
      mensagens.push({ jid, payload, options });
    },
  };
  const socketDecorado = envolverSocketTico(socketOriginal);
  const imagem = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const texto = formatarCabecalhoPerfil(['🪪 IDENTIFICAÇÃO', '👤 *Nome:* Teste']);
  const mentions = ['5511999999999@s.whatsapp.net'];
  const quoted = { key: { id: 'perfil-teste' } };

  const usouFoto = await enviarPerfilComFoto(
    socketDecorado,
    '120363000000000000@g.us',
    texto,
    mentions,
    quoted,
    { buffer: imagem, mimetype: 'image/png' },
  );

  assert.equal(usouFoto, true);
  assert.equal(mensagens.length, 1);
  assert.deepEqual(mensagens[0].payload, {
    image: imagem,
    mimetype: 'image/png',
    caption: texto,
    mentions,
  });
  assert.deepEqual(mensagens[0].options, { quoted });
});

test('envia o perfil somente em texto quando o usuário não tem foto', async () => {
  const mensagens = [];
  const socketOriginal = {
    async sendMessage(jid, payload, options) {
      mensagens.push({ jid, payload, options });
    },
  };
  const socketDecorado = envolverSocketTico(socketOriginal);
  const texto = formatarCabecalhoPerfil(['🪪 IDENTIFICAÇÃO', '👤 *Nome:* Teste']);

  const usouFoto = await enviarPerfilComFoto(
    socketDecorado,
    '120363000000000000@g.us',
    texto,
    [],
    { key: { id: 'perfil-sem-foto' } },
    null,
  );

  assert.equal(usouFoto, false);
  assert.equal(mensagens.length, 1);
  assert.deepEqual(mensagens[0].payload, { text: texto, mentions: [] });
});

test('envio do perfil não recebe a moldura automática do socket decorado', async () => {
  const mensagens = [];
  const socketOriginal = {
    async sendMessage(jid, payload, options) {
      mensagens.push({ jid, payload, options });
    },
  };
  const socketDecorado = envolverSocketTico(socketOriginal);
  const texto = formatarCabecalhoPerfil(['🪪 IDENTIFICAÇÃO', '👤 *Nome:* Teste']);

  await enviarMensagemSemCartao(socketDecorado, '120363000000000000@g.us', {
    text: texto,
    mentions: [],
  }, { quoted: { key: { id: 'teste' } } });

  assert.equal(mensagens.length, 1);
  assert.equal(mensagens[0].payload.text, texto);
  const linhas = mensagens[0].payload.text.split('\n');
  assert.equal(linhas[0], '┏┉┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┉┓');
  assert.equal(linhas[1], '┋✦ 👤 PERFIL DO USUÁRIO ✦');
  assert.equal(linhas[2], '┗┉┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┉┛');
  assert.ok(linhas.slice(3).every(linha => linha.startsWith('┋')));
});
test('normaliza valores numéricos sem aceitar negativos ou NaN', () => {
  assert.equal(numeroSeguro('125'), 125);
  assert.equal(numeroSeguro(Number.NaN), 0);
  assert.equal(numeroSeguro(-5, 9), 9);
  assert.equal(numeroSeguro(Infinity), 0);
});

test('perfil privado usa o saldo e o XP globais sem somar documentos PN/LID duplicados', () => {
  const usuariosEquivalentes = [
    { idWhatsApp: 'pn@s.whatsapp.net', gold: 80, xp: 1450 },
    { idWhatsApp: 'lid@lid', gold: 70, xp: 1300 },
  ];

  assert.equal(obterSaldoPerfil({ usuariosEquivalentes }), 80);
  assert.equal(obterXpPerfil({ usuariosEquivalentes }), 1450);
});

test('perfil de grupo usa apenas a carteira do grupo, sem herdar saldo ou XP globais', () => {
  const usuariosEquivalentes = [
    { idWhatsApp: 'pn@s.whatsapp.net', gold: 800, xp: 14500 },
  ];
  const walletInfo = { gold: 25, xp: 60 };

  assert.equal(obterSaldoPerfil({ perfilPorGrupo: true, walletInfo, usuariosEquivalentes }), 25);
  assert.equal(obterXpPerfil({ perfilPorGrupo: true, walletInfo, usuariosEquivalentes }), 60);
});

test('perfil privado sem registro global mantém saldo e XP em zero', () => {
  assert.equal(obterSaldoPerfil({ usuariosEquivalentes: [] }), 0);
  assert.equal(obterXpPerfil({ usuariosEquivalentes: [] }), 0);
});

test('oculta a indicação sem pet quando o spawn do grupo está desligado', () => {
  assert.equal(montarTextoPetPerfil(null, false), '');
  assert.equal(montarTextoPetPerfil({}, false), '');
});

test('mostra sem pet apenas quando o spawn do grupo está ligado', () => {
  assert.equal(montarTextoPetPerfil(null, true), '❌ Sem pet');
});

test('mantém o pet existente visível independentemente do estado do spawn', () => {
  const pet = { name: 'Falcão', type: 'falcao', level: 4, happiness: 90 };
  const esperado = '🦅 *Falcão*  Lvl 4  😄 90%';
  assert.equal(montarTextoPetPerfil(pet, false), esperado);
  assert.equal(montarTextoPetPerfil(pet, true), esperado);
});

test('consulta spawnAtivo somente para um grupo e não cria configurações', async t => {
  const originalFindOne = PetSpawn.findOne;
  const chamadas = [];
  PetSpawn.findOne = query => {
    chamadas.push(query);
    return {
      select(campo) {
        assert.equal(campo, 'spawnAtivo');
        return this;
      },
      async lean() {
        return { spawnAtivo: true };
      },
    };
  };
  t.after(() => { PetSpawn.findOne = originalFindOne; });

  assert.equal(await obterSpawnAtivoGrupo('120363000000000000@g.us'), true);
  assert.deepEqual(chamadas, [{ idGrupo: '120363000000000000@g.us' }]);
  assert.equal(await obterSpawnAtivoGrupo('5511999999999@s.whatsapp.net'), false);
  assert.equal(chamadas.length, 1, 'conversa privada não consulta a configuração de grupo');
});

test('só considera spawn ativo quando o campo persistido é boolean true', async t => {
  const originalFindOne = PetSpawn.findOne;
  PetSpawn.findOne = () => ({
    select() { return this; },
    async lean() { return { spawnAtivo: 'true' }; },
  });
  t.after(() => { PetSpawn.findOne = originalFindOne; });

  assert.equal(await obterSpawnAtivoGrupo('120363000000000000@g.us'), false);
});

test('relacionamento mostra o nome do parceiro sem criar uma menção', () => {
  const namoro = formatarStatusRelacionamento('namoro', 'Maria Silva');
  const casamento = formatarStatusRelacionamento('casamento', 'João Costa');

  assert.equal(namoro, '❤️ Namorando com *Maria Silva*');
  assert.equal(casamento, '💍 Casado(a) com *João Costa*');
  assert.doesNotMatch(namoro, /@\d+/u);
  assert.doesNotMatch(casamento, /@\d+/u);
});

test('limpa quebras de linha e neutraliza formatação inserida em campos do perfil', () => {
  assert.equal(textoPerfilSeguro('Ana\n*texto*'), 'Ana \\*texto\\*');
  assert.equal(textoPerfilSeguro('  Nome   de   teste  ', 10), 'Nome de te');
  assert.equal(textoPerfilSeguro(null), '');
});

test('combina carteiras PN/LID em memória sem alterar ou apagar os documentos de origem', () => {
  const carteiras = [
    {
      idWhatsApp: 'pn@s.whatsapp.net',
      gold: 100,
      xp: 120,
      banco: { amount: 0 },
      pet: null,
    },
    {
      idWhatsApp: 'lid@lid',
      gold: 80,
      xp: 240,
      banco: { amount: 300, interest: 5, startDate: '2026-12-01T10:00:00.000Z' },
      pet: { name: 'Falcão', type: 'falcao', level: 4 },
    },
  ];
  const original = structuredClone(carteiras);

  const combined = combinarCarteirasPerfil(carteiras);

  assert.equal(combined.gold, 100);
  assert.equal(combined.xp, 240);
  assert.equal(combined.banco.amount, 300);
  assert.equal(combined.pet.name, 'Falcão');
  assert.deepEqual(carteiras, original);
  assert.equal(combinarCarteirasPerfil([]), null);
});

test('esconde o telefone de terceiros quando o titular desactiva a exibição pública', () => {
  const hiddenUser = { mostrarTelefonePublico: false };
  const identities = new Set(['target@s.whatsapp.net', 'target@lid']);

  assert.equal(deveExibirTelefone({
    userData: hiddenUser,
    alvoJid: 'target@lid',
    senderJid: 'other@s.whatsapp.net',
    identities,
  }), false);

  assert.equal(deveExibirTelefone({
    userData: hiddenUser,
    alvoJid: 'target@lid',
    senderJid: 'target@s.whatsapp.net',
    identities,
  }), true);
});

test('mantém o telefone público como padrão para registos antigos sem preferência definida', () => {
  assert.equal(deveExibirTelefone({
    userData: {},
    usuariosEquivalentes: [{}],
    alvoJid: 'target@s.whatsapp.net',
    senderJid: 'other@s.whatsapp.net',
    identities: new Set(['target@s.whatsapp.net']),
  }), true);

  assert.equal(deveExibirTelefone({
    usuariosEquivalentes: [{ mostrarTelefonePublico: false }],
    alvoJid: 'target@s.whatsapp.net',
    senderJid: 'other@s.whatsapp.net',
    identities: new Set(['target@s.whatsapp.net']),
  }), false);
});

test('lê aniversários por alias e memoriza o conteúdo carregado', t => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tico-perfil-'));
  const dataPath = path.join(tempDir, 'data.json');
  t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));

  fs.writeFileSync(dataPath, JSON.stringify({
    birthdays: {
      'target@lid': { date: '12/05/2000' },
    },
  }));

  assert.equal(obterAniversarioIdentidades(
    ['target@s.whatsapp.net', 'target@lid'],
    dataPath
  ), '12/05/2000');
});

test('valida datas de aniversário e calcula idade no aniversário correcto', () => {
  const hoje = new Date(2025, 4, 12, 12, 0, 0);
  const texto = formatarDataAniversario('12/05/2000', hoje);

  assert.match(texto, /12\/05\/2000/);
  assert.match(texto, /25 anos/);
  assert.match(texto, /Hoje/);
  assert.equal(formatarDataAniversario('31/02/2000', hoje), '');
  assert.equal(formatarDataAniversario('12/13/2000', hoje), '');
});


test('usa preview como fallback depois de esgotar as fotografias image dos aliases', async () => {
  const chamadas = [];
  const imagem = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/rZcAAAAASUVORK5CYII=',
    'base64',
  );
  const sock = {
    async profilePictureUrl(jid, tipo) {
      chamadas.push([jid, tipo]);
      if (tipo === 'image') throw new Error('Imagem HD indisponível');
      return 'https://pps.whatsapp.net/profile-preview';
    },
  };
  const fetchFake = async () => ({
    ok: true,
    headers: { get: () => String(imagem.length) },
    arrayBuffer: async () => imagem.buffer.slice(imagem.byteOffset, imagem.byteOffset + imagem.byteLength),
  });

  const foto = await obterFotoPerfil(
    sock,
    { resolvedJid: 'user@s.whatsapp.net', lidJid: 'user@lid' },
    null,
    fetchFake,
    ['image', 'preview'],
  );

  assert.deepEqual(chamadas, [
    ['user@s.whatsapp.net', 'image'],
    ['user@lid', 'image'],
    ['user@s.whatsapp.net', 'preview'],
  ]);
  assert.ok(Buffer.isBuffer(foto.buffer));
  assert.equal(foto.mimetype, 'image/png');
});
