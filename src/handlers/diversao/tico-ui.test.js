'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  CABECALHO_TICO,
  DIVISOR_TICO,
  montarCartaoTico,
  enviarMensagemTico,
  enviarMensagemSemCartao,
  envolverSocketTico,
} = require('./tico-ui');

function assertSemCabecalho(texto) {
  assert.doesNotMatch(texto, /🔥\s*Tico\s*🔥/u);
  assert.doesNotMatch(texto, /MENSAGEM DO TICO/u);
  assert.doesNotMatch(texto, /╔═+╗|╚═+╝/u);
}

test('mantém o título específico e o conteúdo sem acrescentar a marca Tico', () => {
  const texto = montarCartaoTico('🏦 *BANCO*\n\nSaldo disponível: *500*');
  assert.equal(texto, '🏦 *BANCO*\n\nSaldo disponível: *500*');
  assertSemCabecalho(texto);
});

test('remove o título genérico mesmo quando vem com emojis, molduras ou divisórias', () => {
  const variacoes = [
    'MENSAGEM DO TICO',
    'Mensagem do Tico',
    '📋 *MENSAGEM DO TICO*',
    '📋 *MENSAGEM DO TICO* 📋',
    '╭━━━〔 📋 MENSAGEM DO TICO 〕━━━╮',
    '━━━━━━ MENSAGEM DO TICO ━━━━━━',
  ];

  for (const variacao of variacoes) {
    assert.equal(montarCartaoTico(variacao), '', `não deveria exibir: ${variacao}`);
  }

  const mensagem = montarCartaoTico(
    '📋 *MENSAGEM DO TICO* 📋\n\n✅ *PAGAMENTO CONFIRMADO*\nO pagamento foi aprovado.'
  );
  assert.equal(mensagem, '✅ *PAGAMENTO CONFIRMADO*\nO pagamento foi aprovado.');
  assert.doesNotMatch(mensagem, /MENSAGEM DO TICO/u);
});

test('preserva títulos de secção sem inserir divisórias repetitivas', () => {
  const texto = montarCartaoTico(
    '🎰 *APOSTA*\n━━━━━━━━━━━━━━━━\n💰 Saldo: *100*\n\n*RESULTADO*\nVocê ganhou!'
  );
  assert.equal(texto, '🎰 *APOSTA*\n💰 Saldo: *100*\n\n*RESULTADO*\nVocê ganhou!');
  assertSemCabecalho(texto);
  assert.doesNotMatch(texto, new RegExp(DIVISOR_TICO));
});

test('remove o cabeçalho antigo e conserva o título e os dados de pagamento', () => {
  const texto = montarCartaoTico([
    CABECALHO_TICO,
    '',
    '╭━━━〔 💳 PAGAMENTO CONFIRMADO 〕━━━╮',
    '╰━━━━━━━━━━━━━━━━━━━━━━╯',
    '',
    '┏━━〔 INFORMAÇÕES 〕━━┓',
    '┃ ✅ O pagamento foi aprovado.',
    '┃',
    '┗━━━━━━━━━━━━━━━━━━━━━━┛',
    '',
    DIVISOR_TICO,
    '╰━━━━━━━━ ✦ 🔥 TICO BOT 🔥 ✦ ━━━━━━━━╯',
  ].join('\n'));

  assert.ok(texto.startsWith('💳 *PAGAMENTO CONFIRMADO*'));
  assert.ok(texto.includes('*INFORMAÇÕES*'));
  assert.ok(texto.includes('✅ O pagamento foi aprovado.'));
  assertSemCabecalho(texto);
  assert.doesNotMatch(texto, /╭━━━|┏━━〔|┗━━|┃ /u);
});

test('normaliza perfis antigos sem apagar os dados', () => {
  const perfil = montarCartaoTico([
    '╭━━━〔 🔥 TICO BOT 🔥 〕━━━╮',
    '┏━━〔 👤 PERFIL DO USUÁRIO 〕━━┓',
    '┃ Nome: *Jogador*',
    '┃ Mensagens: *120*',
    '┗━━━━━━━━━━━━━━━━━━━━━━━━━━┛',
  ].join('\n'));

  assert.ok(perfil.startsWith('👤 *PERFIL DO USUÁRIO*'));
  assert.ok(perfil.includes('Nome: *Jogador*'));
  assert.ok(perfil.includes('Mensagens: *120*'));
  assertSemCabecalho(perfil);
  assert.doesNotMatch(perfil, /┏━━〔|┗━━|┃ /u);
});

test('remove a marca repetitiva de cartões do quiz e mantém o título e a pergunta', () => {
  const quiz = [
    CABECALHO_TICO,
    '',
    '🧠 *DESAFIO DO QUIZ*',
    DIVISOR_TICO,
    '',
    'Pergunta de teste?',
    DIVISOR_TICO,
  ].join('\n');

  const resultado = montarCartaoTico(quiz);
  assert.equal(resultado, '🧠 *DESAFIO DO QUIZ*\n\nPergunta de teste?');
  assertSemCabecalho(resultado);
});

test('a formatação é idempotente e não duplica títulos', () => {
  const primeira = montarCartaoTico('✅ *DEPÓSITO REALIZADO*');
  assert.equal(montarCartaoTico(primeira), primeira);
  assertSemCabecalho(primeira);
});

test('mensagens vazias não recebem um título genérico', () => {
  assert.equal(montarCartaoTico('  '), '');
});

test('enviarMensagemTico preserva edit, mentions e quoted sem inserir o cabeçalho global', async () => {
  let chamada;
  const sock = { async sendMessage(...args) { chamada = args; return { key: { id: 'message-1' } }; } };
  const payload = {
    text: '🎰 *RESULTADO*\nVocê ganhou!',
    edit: { id: 'message-original' },
    mentions: ['5511999999999@s.whatsapp.net'],
  };
  const opcoes = { quoted: { key: { id: 'quoted-1' } } };
  const retorno = await enviarMensagemTico(sock, 'grupo@g.us', payload, opcoes);

  assert.equal(chamada[1].text, payload.text);
  assertSemCabecalho(chamada[1].text);
  assert.deepEqual(chamada[1].edit, payload.edit);
  assert.deepEqual(chamada[1].mentions, payload.mentions);
  assert.equal(chamada[2], opcoes);
  assert.deepEqual(retorno, { key: { id: 'message-1' } });
  assert.equal(payload.text, '🎰 *RESULTADO*\nVocê ganhou!');
});

test('enviarMensagemTico limpa o cabeçalho de legendas sem alterar a mídia', async () => {
  let chamada;
  const sock = { async sendMessage(...args) { chamada = args; return true; } };
  const payload = {
    image: { url: 'https://example.invalid/image.png' },
    caption: CABECALHO_TICO + '\n\n🖼️ *FOTO ENVIADA*\nConfira!',
  };
  await enviarMensagemTico(sock, 'grupo@g.us', payload, {});

  assert.equal(chamada[1].caption, '🖼️ *FOTO ENVIADA*\nConfira!');
  assertSemCabecalho(chamada[1].caption);
  assert.deepEqual(chamada[1].image, payload.image);
  assert.equal(payload.caption, CABECALHO_TICO + '\n\n🖼️ *FOTO ENVIADA*\nConfira!');
});

test('envolverSocketTico limpa molduras e mantém os métodos ligados ao socket original', async () => {
  const chamadas = [];
  const sock = {
    marcador: 'socket-original',
    async sendMessage(...args) { chamadas.push(args); return 'enviado'; },
    async groupMetadata() { return this.marcador; },
  };
  const decorado = envolverSocketTico(sock);
  assert.equal(await decorado.sendMessage(
    'grupo@g.us',
    { text: '✅ *AÇÃO CONCLUÍDA*\nTudo certo!' },
    { quoted: 'msg' }
  ), 'enviado');

  assert.equal(chamadas[0][1].text, '✅ *AÇÃO CONCLUÍDA*\nTudo certo!');
  assertSemCabecalho(chamadas[0][1].text);
  assert.equal(chamadas[0][2].quoted, 'msg');
  assert.equal(await decorado.groupMetadata(), 'socket-original');
});

test('enviarMensagemSemCartao restaura o envio original mesmo com o socket decorado', async () => {
  const chamadas = [];
  const sock = {
    async sendMessage(...args) { chamadas.push(args); return 'original'; },
  };
  const decorado = envolverSocketTico(sock);
  const textoAntigo = '🎧 *MÚSICA ENCONTRADA*\n\nTítulo: *Faixa de teste*';

  const retorno = await enviarMensagemSemCartao(decorado, 'grupo@g.us', { text: textoAntigo }, { quoted: 'msg' });

  assert.equal(retorno, 'original');
  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0][1].text, textoAntigo);
  assert.equal(chamadas[0][2].quoted, 'msg');
});

test('conteúdos sem texto ou legenda são encaminhados sem alteração', async () => {
  let chamada;
  const sock = { async sendMessage(...args) { chamada = args; return true; } };
  const payload = { sticker: Buffer.from('sticker') };
  await enviarMensagemTico(sock, 'grupo@g.us', payload, {});
  assert.deepEqual(chamada[1], payload);
});

test('enviarMensagemTico preserva metadados não enumeráveis das figurinhas', async () => {
  let chamada;
  const sock = { async sendMessage(...args) { chamada = args; return true; } };
  const chaveMetadados = Symbol.for('tico.stickerMetadata.options');
  const payload = { sticker: Buffer.from('sticker') };
  Object.defineProperty(payload, chaveMetadados, {
    enumerable: false,
    value: { creatorName: 'Criador do teste' },
  });

  await enviarMensagemTico(sock, 'grupo@g.us', payload, {});

  assert.deepEqual(chamada[1][chaveMetadados], { creatorName: 'Criador do teste' });
  assert.equal(Object.prototype.propertyIsEnumerable.call(chamada[1], chaveMetadados), false);
});

test('converte títulos antigos decorados e remove emojis duplicados das extremidades', () => {
  const banco = montarCartaoTico('💼 ═══ BANCO Tico ═══ 💼\n\nSaldo: *500 Pratas*');
  assert.ok(banco.includes('💼 *BANCO Tico*'));
  assert.ok(banco.includes('Saldo: *500 Pratas*'));
  assert.doesNotMatch(banco, /💼 ═══|═══ 💼/u);

  const perfil = montarCartaoTico(
    '╭────────〔 👤 PERFIL DO USUÁRIO 〕────────╮\n' +
    '┃ Nome: *Jogador* ┃\n' +
    '┃ Mensagens: *120* ┃\n' +
    '╰──────────────────────────────────────╯'
  );
  assert.ok(perfil.includes('👤 *PERFIL DO USUÁRIO*'));
  assert.ok(perfil.includes('Nome: *Jogador*'));
  assert.ok(perfil.includes('Mensagens: *120*'));
  assert.doesNotMatch(perfil, /╭────────|┃|╰────/u);
});

test('remove molduras de mini-cartões sem apagar o conteúdo do jogo', () => {
  const cassino = montarCartaoTico(
    '🎰 *GIRO DA SORTE*\n' +
    '┌────────────────────────┐\n' +
    '│ 🍒     │ 🍋     │ 💎 │\n' +
    '└────────────────────────┘\n' +
    'Você ganhou *250 Pratas*!'
  );

  assert.ok(cassino.includes('🍒     │ 🍋     │ 💎'));
  assert.ok(cassino.includes('Você ganhou *250 Pratas*!'));
  assert.doesNotMatch(cassino, /┌──|└──/u);
});

test('não interpreta detalhes de preço como título ou secção', () => {
  const planos = montarCartaoTico(
    '💳 *PLANOS E VALORES*\n\n' +
    '*R$ 4,99 por mês* — Plano Básico\n' +
    '*R$ 6,99 por mês* — Tico VIP'
  );

  assert.ok(planos.includes('*R$ 4,99 por mês* — Plano Básico'));
  assert.ok(planos.includes('*R$ 6,99 por mês* — Tico VIP'));
});

test('envolverSocketTico é idempotente', () => {
  const sock = { async sendMessage() { return true; } };
  const primeiro = envolverSocketTico(sock);
  const segundo = envolverSocketTico(primeiro);
  assert.equal(segundo, primeiro);
});
