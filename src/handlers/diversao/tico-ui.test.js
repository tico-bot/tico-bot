'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  CABECALHO_TICO,
  DIVISOR_TICO,
  montarCartaoTico,
  enviarMensagemTico,
  envolverSocketTico,
} = require('./tico-ui');
function assertSemRodape(texto) {
  assert.doesNotMatch(texto, /╰━━━━━━━━.*TICO BOT.*╯/u);
  assert.notEqual(texto.trimEnd().split(/\r?\n/u).at(-1), DIVISOR_TICO);
}

test('monta respostas no padrão do /quiz, sem caixas laterais', () => {
  const texto = montarCartaoTico('🏦 *BANCO*\n\nSaldo disponível: *500*');
  assert.ok(texto.startsWith(CABECALHO_TICO));
  assert.match(texto, /\n🏦 \*BANCO\*\n━━━━━━━━━━━━━━━━━━━━━━━━\n/u);
  assert.ok(texto.includes('Saldo disponível: *500*'));
  assertSemRodape(texto);
  assert.doesNotMatch(texto, /┏━━〔|┃ /u);
});

test('converte divisores e subtítulos antigos em secções simples', () => {
  const texto = montarCartaoTico('🎰 *APOSTA*\n━━━━━━━━━━━━━━━━\n💰 Saldo: *100*\n\n*RESULTADO*\nVocê ganhou!');
  assert.ok(texto.includes('💰 Saldo: *100*'));
  assert.ok(texto.includes(DIVISOR_TICO + '\n*RESULTADO*\nVocê ganhou!'));
  assertSemRodape(texto);
  assert.doesNotMatch(texto, /┏━━〔|┠──〔|┃ /u);
});

test('normaliza cartões de pagamento antigos sem molduras duplicadas', () => {
  const texto = montarCartaoTico([
    '╔══════════════════════╗',
    '       🔥 Tico 🔥',
    '╚══════════════════════╝',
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

  assert.ok(texto.startsWith(CABECALHO_TICO));
  assert.ok(texto.includes('💳 *PAGAMENTO CONFIRMADO*'));
  assert.ok(texto.includes('✅ O pagamento foi aprovado.'));
  assertSemRodape(texto);
  assert.equal(texto.split(CABECALHO_TICO).length - 1, 1);
  assert.doesNotMatch(texto, /╭━━━|┏━━〔|┗━━|┃ /u);
});

test('normaliza perfis com moldura própria sem apagar os dados', () => {
  const perfil = montarCartaoTico([
    '╭━━━〔 🔥 TICO BOT 🔥 〕━━━╮',
    '┏━━〔 👤 PERFIL DO USUÁRIO 〕━━┓',
    '┃ Nome: *Jogador*',
    '┃ Mensagens: *120*',
    '┗━━━━━━━━━━━━━━━━━━━━━━━━━━┛',
  ].join('\n'));

  assert.ok(perfil.startsWith(CABECALHO_TICO));
  assert.ok(perfil.includes('👤 *PERFIL DO USUÁRIO*'));
  assert.ok(perfil.includes('Nome: *Jogador*'));
  assert.ok(perfil.includes('Mensagens: *120*'));
  assertSemRodape(perfil);
  assert.doesNotMatch(perfil, /┏━━〔|┗━━|┃ /u);
});

test('preserva o cartão canônico do /quiz sem acrescentar uma segunda moldura', () => {
  const quiz = [
    CABECALHO_TICO,
    '',
    '🧠 *DESAFIO DO QUIZ*',
    DIVISOR_TICO,
    '',
    'Pergunta de teste?',
    DIVISOR_TICO,
  ].join('\n');

  const quizSemDivisorFinal = quiz.slice(0, -DIVISOR_TICO.length - 1);
  const quizComRodapeAntigo = quiz + '\n╰━━━━━━━━ ✦ 🔥 TICO BOT 🔥 ✦ ━━━━━━━━╯';
  assert.equal(montarCartaoTico(quiz), quizSemDivisorFinal);
  assert.equal(montarCartaoTico(quizComRodapeAntigo), quizSemDivisorFinal);
  assert.equal(montarCartaoTico(quizSemDivisorFinal), quizSemDivisorFinal);
});

test('a formatação é idempotente e não duplica o cabeçalho', () => {
  const primeira = montarCartaoTico('✅ *DEPÓSITO REALIZADO*');
  assert.equal(montarCartaoTico(primeira), primeira);
  assert.equal(primeira.split(CABECALHO_TICO).length - 1, 1);
});

test('mensagens vazias recebem um cartão válido', () => {
  const texto = montarCartaoTico('  ');
  assert.match(texto, /MENSAGEM DO TICO/u);
  assertSemRodape(texto);
});

test('enviarMensagemTico preserva edit, mentions e quoted ao formatar texto', async () => {
  let chamada;
  const sock = { async sendMessage(...args) { chamada = args; return { key: { id: 'message-1' } }; } };
  const payload = {
    text: '🎰 *RESULTADO*\nVocê ganhou!',
    edit: { id: 'message-original' },
    mentions: ['5511999999999@s.whatsapp.net'],
  };
  const opcoes = { quoted: { key: { id: 'quoted-1' } } };
  const retorno = await enviarMensagemTico(sock, 'grupo@g.us', payload, opcoes);
  assert.ok(chamada[1].text.startsWith(CABECALHO_TICO));
  assertSemRodape(chamada[1].text);
  assert.doesNotMatch(chamada[1].text, /┏━━〔|┃ /u);
  assert.deepEqual(chamada[1].edit, payload.edit);
  assert.deepEqual(chamada[1].mentions, payload.mentions);
  assert.equal(chamada[2], opcoes);
  assert.deepEqual(retorno, { key: { id: 'message-1' } });
  assert.equal(payload.text, '🎰 *RESULTADO*\nVocê ganhou!');
});

test('enviarMensagemTico também decora legendas sem alterar a mídia', async () => {
  let chamada;
  const sock = { async sendMessage(...args) { chamada = args; return true; } };
  const payload = { image: { url: 'https://example.invalid/image.png' }, caption: '🖼️ *FOTO ENVIADA*\nConfira!' };
  await enviarMensagemTico(sock, 'grupo@g.us', payload, {});
  assert.ok(chamada[1].caption.startsWith(CABECALHO_TICO));
  assertSemRodape(chamada[1].caption);
  assert.deepEqual(chamada[1].image, payload.image);
  assert.equal(payload.caption, '🖼️ *FOTO ENVIADA*\nConfira!');
});

test('envolverSocketTico formata respostas e mantém outros métodos ligados ao socket original', async () => {
  const chamadas = [];
  const sock = {
    marcador: 'socket-original',
    async sendMessage(...args) { chamadas.push(args); return 'enviado'; },
    async groupMetadata() { return this.marcador; },
  };
  const decorado = envolverSocketTico(sock);
  assert.equal(await decorado.sendMessage('grupo@g.us', { text: '✅ *AÇÃO CONCLUÍDA*\nTudo certo!' }, { quoted: 'msg' }), 'enviado');
  assert.ok(chamadas[0][1].text.startsWith(CABECALHO_TICO));
  assertSemRodape(chamadas[0][1].text);
  assert.doesNotMatch(chamadas[0][1].text, /┏━━〔|┃ /u);
  assert.equal(chamadas[0][2].quoted, 'msg');
  assert.equal(await decorado.groupMetadata(), 'socket-original');
});

test('conteúdos sem texto ou legenda são encaminhados sem alteração', async () => {
  let chamada;
  const sock = { async sendMessage(...args) { chamada = args; return true; } };
  const payload = { sticker: Buffer.from('sticker') };
  await enviarMensagemTico(sock, 'grupo@g.us', payload, {});
  assert.deepEqual(chamada[1], payload);
});


test('converte títulos antigos decorados e remove emojis duplicados das extremidades', () => {
  const banco = montarCartaoTico(
    '💼 ═══ BANCO Tico ═══ 💼\n\nSaldo: *500 Pratas*'
  );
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

test('remove as bordas de mini-cartões antigos sem apagar o conteúdo do jogo', () => {
  const cassino = montarCartaoTico(
    '🎰 *GIRO DA SORTE*\n' +
    '┌────────────────────────┐\n' +
    '│ 🍒     │ 🍋     │ 💎 │\n' +
    '└────────────────────────┘\n' +
    'Você ganhou *250 Pratas*!'
  );

  assert.ok(cassino.includes('🍒     │ 🍋     │ 💎'));
  assert.ok(cassino.includes('Você ganhou *250 Pratas*!'));
  assert.doesNotMatch(cassino, /┌──|└──|│ 🍒/u);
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

test('envolverSocketTico é idempotente e aplica o cartão a mensagens de qualquer origem', async () => {
  const chamadas = [];
  const sock = { async sendMessage(...args) { chamadas.push(args); return true; } };
  const primeiro = envolverSocketTico(sock);
  const segundo = envolverSocketTico(primeiro);

  assert.equal(segundo, primeiro);
  await segundo.sendMessage('privado@s.whatsapp.net', {
    text: '📅 ═══ LEMBRETE ═══ 📅\nHora de conferir sua tarefa.',
  });

  assert.ok(chamadas[0][1].text.startsWith(CABECALHO_TICO));
  assert.ok(chamadas[0][1].text.includes('📅 *LEMBRETE*'));
  assertSemRodape(chamadas[0][1].text);
  assert.doesNotMatch(chamadas[0][1].text, /📅 ═══|═══ 📅/u);
});


test('reconhece títulos entre cantos duplos e limpa barras laterais pesadas', () => {
  const texto = montarCartaoTico(
    '╔════ EXTRATO DO BANCO ════╗\n' +
    '║ Saldo: *1.200 Pratas* ║\n' +
    '║ Movimentos: *8* ║'
  );

  assert.ok(texto.includes('*EXTRATO DO BANCO*'));
  assert.ok(texto.includes('Saldo: *1.200 Pratas*'));
  assert.ok(texto.includes('Movimentos: *8*'));
  assert.doesNotMatch(texto, /╔════ EXTRATO|║/u);
});


test('reconhece títulos em caixa alta com pontuação final e molduras ASCII', () => {
  const alerta = montarCartaoTico(
    '❌ SALDO INSUFICIENTE!\nVocê precisa de mais Pratas para concluir.'
  );
  assert.ok(alerta.includes('❌ *SALDO INSUFICIENTE!*'));
  assert.ok(alerta.includes('Você precisa de mais Pratas para concluir.'));

  const moldura = montarCartaoTico(
    '+------------------------------+\n' +
    '+--- RESUMO DA OPERAÇÃO ---+\n' +
    '| Item: *Poção*              |\n' +
    '| Quantidade: *2*            |\n' +
    '+------------------------------+'
  );
  assert.ok(moldura.includes('*RESUMO DA OPERAÇÃO*'));
  assert.ok(moldura.includes('Item: *Poção*'));
  assert.ok(moldura.includes('Quantidade: *2*'));
  assert.doesNotMatch(moldura, /\\+--- RESUMO|\\| Item:|\\| Quantidade:/u);
});
