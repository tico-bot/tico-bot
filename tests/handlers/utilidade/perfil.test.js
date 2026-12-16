'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  formatarDataAniversario,
  numeroSeguro,
  textoPerfilSeguro,
  combinarCarteirasPerfil,
  obterAniversarioIdentidades,
  deveExibirTelefone,
  formatarCabecalhoPerfil,
} = require('../../../src/handlers/utilidade/perfil');
const { envolverSocketTico, enviarMensagemSemCartao } = require('../../../src/handlers/diversao/tico-ui');

test('perfil utiliza cabeçalho compacto de uma só linha', () => {
  const cabecalho = formatarCabecalhoPerfil();
  assert.equal(cabecalho, '┏━ 👤 PERFIL DO USUÁRIO ━┓');
  assert.equal(cabecalho.split('\n').length, 1);
});

test('envio do perfil não recebe a moldura automática do socket decorado', async () => {
  const mensagens = [];
  const socketOriginal = {
    async sendMessage(jid, payload, options) {
      mensagens.push({ jid, payload, options });
    },
  };
  const socketDecorado = envolverSocketTico(socketOriginal);
  const texto = [
    '┏━ 👤 PERFIL DO USUÁRIO ━┓',
    '',
    '┏━━〔 🪪 IDENTIFICAÇÃO 〕━━┓',
    '┃ 👤 Nome: Teste',
    '┗━━━━━━━━━━━━━━━━━━━━━━━┛',
  ].join('\n');

  await enviarMensagemSemCartao(socketDecorado, '120363000000000000@g.us', {
    text: texto,
    mentions: [],
  }, { quoted: { key: { id: 'teste' } } });

  assert.equal(mensagens.length, 1);
  assert.equal(mensagens[0].payload.text, texto);
  assert.equal(mensagens[0].payload.text.split('\n')[0], '┏━ 👤 PERFIL DO USUÁRIO ━┓');
  assert.doesNotMatch(mensagens[0].payload.text, /^┏┉|^┋✦ ┏━/mu);
});

test('normaliza valores numéricos sem aceitar negativos ou NaN', () => {
  assert.equal(numeroSeguro('125'), 125);
  assert.equal(numeroSeguro(Number.NaN), 0);
  assert.equal(numeroSeguro(-5, 9), 9);
  assert.equal(numeroSeguro(Infinity), 0);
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
