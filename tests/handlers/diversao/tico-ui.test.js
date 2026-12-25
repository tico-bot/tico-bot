'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const stringWidth = require('string-width');
const {
  CABECALHO_TICO,
  DIVISOR_TICO,
  montarCartaoTico,
  formatarSaidaTico,
  enviarMensagemTico,
  enviarMensagemSemCartao,
  envolverSocketTico,
} = require('../../../src/handlers/diversao/tico-ui');
const { decorarMenuComandos } = require('../../../src/handlers/menus/helpers');

function assertSemCabecalho(texto) {
  assert.doesNotMatch(texto, /🔥\s*Tico\s*🔥/u);
  assert.doesNotMatch(texto, /MENSAGEM DO TICO/u);
  assert.doesNotMatch(texto, /╔═+╗|╚═+╝/u);
}

test('compacta o cabeçalho do resultado da seleção sem alterar o conteúdo', () => {
  const mensagem = [
    '📋 *RESULTADO DA SELEÇÃO*',
    '',
    'Sua candidatura para *Gerente* na *Havan* não foi aprovada desta vez.',
    'Consulte /empregos para tentar outra oportunidade.',
  ].join('\n');

  const esperado = [
    '┏┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┓',
    '┋✦ 📋 RESULTADO DA SELEÇÃO ✦',
    '┗┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┛',
    '┋• Sua candidatura para',
    '┋  *Gerente* na *Havan* não foi',
    '┋  aprovada desta vez.',
    '┋• Consulte /empregos para',
    '┋  tentar outra oportunidade.',
    '┋━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
  ].join('\n');

  assert.equal(formatarSaidaTico(mensagem), esperado);
});

test('menus de comandos preservam o cabeçalho e não recebem um cartão vazio adicional', async () => {
  const textoMenu = decorarMenuComandos([
    '👶 *MENU FILHOS*',
    '',
    '👨‍👩‍👧 *FAMÍLIA*',
    '  ▸ !tentarfilho — tentar ter um filho',
    '  ▸ !adotarfilho [nome] — adotar uma criança fictícia',
    '',
    '💊 *SAÚDE E CUIDADOS*',
    '  ▸ !remediofil — tratar um filho doente',
  ].join('\n'));

  let textoEnviado;
  const sock = envolverSocketTico({
    async sendMessage(_jid, payload) {
      textoEnviado = payload.text;
      return true;
    },
  });

  await sock.sendMessage('grupo@g.us', { text: textoMenu });

  assert.equal(textoEnviado, textoMenu);
  const linhasMenu = textoEnviado.split('\n');
  assert.match(linhasMenu[0], /^╭─+ ⋆｡°✧°｡⋆ ─+╮$/u);
  assert.ok(stringWidth(linhasMenu[0]) >= stringWidth(linhasMenu[1]) + 2);
  assert.equal(stringWidth(linhasMenu[0]), stringWidth(linhasMenu[2]));
  assert.ok(textoEnviado.includes('┋✦﹝👶 MENU FILHOS﹞'));
  assert.ok(textoEnviado.includes('┋⟡ !tentarfilho'));
  assert.doesNotMatch(textoEnviado, /┋✦ ⋆｡°✧°｡⋆ ✦/u);
});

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

test('cabeçalhos legados são convertidos com margem visual e não deixam título fora da moldura', () => {
  const textoLegado = [
    '╔══════════════════════╗',
    '       🔥 Tico 🔥',
    '╚══════════════════════╝',
    '',
    '⚠️ *ANTI-FLOOD: REMOÇÃO NÃO CONFIRMADA*',
    '━━━━━━━━━━━━━━━━━━━━━━━━',
    '',
    'Detectei excesso de mensagens, mas o WhatsApp não confirmou a remoção.',
    'Confira as permissões administrativas do Tico neste grupo.',
    'A operação não deve ser repetida sem verificar o estado do participante.',
  ].join('\n');
  const texto = formatarSaidaTico(textoLegado);
  const linhas = texto.split('\n');

  assert.match(linhas[0], /^┏/u);
  assert.equal(linhas[1], '┋✦ ⚠️ ANTI-FLOOD: REMOÇÃO NÃO CONFIRMADA ✦');
  assert.match(linhas[2], /^┗/u);
  assert.ok(stringWidth(linhas[0]) >= stringWidth(linhas[1]) + 2);
  assert.equal(stringWidth(linhas[0]), stringWidth(linhas[2]));
  assert.doesNotMatch(texto, /MENSAGEM DO TICO|RESPOSTA/u);
});

test('preserva cartões com cabeçalho compacto sem acrescentar outra moldura', async () => {
  const exemplos = [
    [
      '┏━ 👤 PERFIL DO USUÁRIO ━┓',
      '',
      '┏━━〔 🪪 IDENTIFICAÇÃO 〕━━┓',
      '┃ 👤 Nome: Teste',
      '┗━━━━━━━━━━━━━━━━━━━━━━━┛',
      '┋━━━━━━━━━━━━━━━━━━━━━━━━',
    ].join('\n'),
    [
      '┏━ 🧠 AJUDA DO QUIZ ━┓',
      '',
      '┋✧ COMO JOGAR ✧',
      '┋• Escolha uma alternativa.',
      '┋━━━━━━━━━━━━━━━━━━━━',
    ].join('\n'),
    [
      '┏━ 👋 CHEGOU GENTE NOVA ━┓',
      '',
      '┋• Bem-vindo ao grupo!',
      '┋━━━━━━━━━━━━━━━━━━━━',
    ].join('\n'),
  ];
  const chamadas = [];
  const sock = envolverSocketTico({
    async sendMessage(...args) {
      chamadas.push(args);
      return true;
    },
  });

  for (const texto of exemplos) {
    await sock.sendMessage('grupo@g.us', { text: texto });
  }

  assert.equal(chamadas.length, exemplos.length);
  for (let i = 0; i < exemplos.length; i++) {
    assert.equal(chamadas[i][1].text, exemplos[i]);
    assert.doesNotMatch(chamadas[i][1].text, /^┏┉|^┋✦ ┏━/mu);
    assert.equal(chamadas[i][1].text.split('\n')[0], exemplos[i].split('\n')[0]);
  }
});

test('a formatação é idempotente e não duplica títulos', () => {
  const primeira = montarCartaoTico('✅ *DEPÓSITO REALIZADO*');
  assert.equal(montarCartaoTico(primeira), primeira);
  assertSemCabecalho(primeira);
});

test('mensagens vazias não recebem um título genérico', () => {
  assert.equal(montarCartaoTico('  '), '');
});

test('resultado do /play usa o padrão geral e mantém links, detalhes e comandos copiáveis', () => {
  const texto = formatarSaidaTico([
    '🎧 *RESULTADO DA BUSCA MUSICAL*',
    '',
    '🔎 *Busca:* _uma música_',
    '',
    '🎵 *Título:* _Faixa exemplo_',
    '👤 *Artista/Canal:* _Artista_',
    '⏱️ *Duração:* 03:20',
    '🎚️ *Qualidade:* MP3 192kbps',
    '💾 *Tamanho:* 4.2 MB',
    '',
    '🔗 https://example.com/audio',
    '',
    '*MAIS OPÇÕES*',
    '!playmp4 — receber esta música em vídeo',
    '!playdoc — receber esta faixa como arquivo MP3',
    'Estas opções ficam disponíveis por 10 minutos.',
  ].join('\n'));

  assert.match(texto, /^┏┉+⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉*┓/u);
  assert.doesNotMatch(texto, /┋✦﹝[^﹞]+﹞/u, 'respostas de comandos não recebem cabeçalho de categoria');
  assert.match(texto, /┋✦ 🎧 RESULTADO DA BUSCA MUSICAL ✦/u);
  assert.match(texto, /┋⟡ !playmp4/u);
  assert.match(texto, /┋⟡ !playdoc/u);
  assert.ok(texto.includes('https://example.com/audio'));
  assert.ok(texto.includes('03:20'));
  assert.ok(texto.includes('4.2 MB'));
  assert.doesNotMatch(texto, /🔥 Tico 🔥/u);
});

test('comandos de categorias diferentes mantêm somente o cartão do título', () => {
  const quiz = formatarSaidaTico([
    '🧠 *DESAFIO DO QUIZ*',
    '',
    'Pergunta de teste?',
    '🔤 *ESCOLHA UMA ALTERNATIVA:*',
    '*A)* Opção um',
    '*B)* Opção dois',
  ].join('\n'));

  assert.match(quiz, /┋✦ 🧠 DESAFIO DO QUIZ ✦/u);
  assert.doesNotMatch(quiz, /┋✦﹝[^﹞]+﹞/u);
});

test('enviarMensagemTico aplica o padrão visual e preserva edit, mentions e quoted', async () => {
  let chamada;
  const sock = { async sendMessage(...args) { chamada = args; return { key: { id: 'message-1' } }; } };
  const payload = {
    text: '🎰 *RESULTADO*\nVocê ganhou!\nPontos: *20*',
    edit: { id: 'message-original' },
    mentions: ['5511999999999@s.whatsapp.net'],
  };
  const opcoes = { quoted: { key: { id: 'quoted-1' } } };
  const retorno = await enviarMensagemTico(sock, 'grupo@g.us', payload, opcoes);

  assert.match(chamada[1].text, /^┏┉+⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉*┓/u);
  assert.match(chamada[1].text, /┋✦ 🎰 RESULTADO ✦/u);
  assert.match(chamada[1].text, /┋• Você ganhou!/u);
  assertSemCabecalho(chamada[1].text);
  assert.deepEqual(chamada[1].edit, payload.edit);
  assert.deepEqual(chamada[1].mentions, payload.mentions);
  assert.equal(chamada[2], opcoes);
  assert.deepEqual(retorno, { key: { id: 'message-1' } });
  assert.equal(payload.text, '🎰 *RESULTADO*\nVocê ganhou!\nPontos: *20*');
});

test('enviarMensagemTico reformata legendas sem alterar a mídia', async () => {
  let chamada;
  const sock = { async sendMessage(...args) { chamada = args; return true; } };
  const payload = {
    image: { url: 'https://example.invalid/image.png' },
    caption: CABECALHO_TICO + '\n\n🖼️ *FOTO ENVIADA*\nConfira!',
  };
  await enviarMensagemTico(sock, 'grupo@g.us', payload, {});

  assert.equal(chamada[1].caption, '┋✦ 🖼️ *FOTO ENVIADA*\n┋• Confira!');
  assertSemCabecalho(chamada[1].caption);
  assert.deepEqual(chamada[1].image, payload.image);
  assert.equal(payload.caption, CABECALHO_TICO + '\n\n🖼️ *FOTO ENVIADA*\nConfira!');
});

test('envolverSocketTico aplica o padrão geral e mantém os métodos ligados ao socket original', async () => {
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

  assert.equal(chamadas[0][1].text, '┋✓ ✅ *AÇÃO CONCLUÍDA*\n┋• Tudo certo!');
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

test('promover e rebaixar usam os cabeçalhos compactos aprovados sem alterar o corpo', () => {
  const promover = [
    '👑 *NOVO ADMINISTRADOR*',
    '',
    '@5511999999999 foi promovido(a) a administrador(a) deste grupo.',
    '',
    'A partir de agora, esta pessoa passa a ter as permissões de administração disponibilizadas pelo WhatsApp, incluindo a gestão de participantes e de algumas configurações do grupo.',
    '',
    '_Use este cargo com responsabilidade!_',
  ].join('\n');

  const promoverEsperado = [
    '┏┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┓',
    '┋✦ 👑 NOVO ADMIN ✦',
    '┗┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┛',
    '┋• @5511999999999 foi promovido(a) a administrador(a) deste grupo.',
    '┋',
    '┋• A partir de agora, esta pessoa passa a ter as permissões de administração disponibilizadas pelo WhatsApp, incluindo a gestão de participantes e de algumas configurações do grupo.',
    '┋',
    '┋• _Use este cargo com responsabilidade!_',
    '┋━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
  ].join('\n');

  const rebaixar = [
    '🛡️ *CARGO DE ADMINISTRADOR REMOVIDO*',
    '',
    '@5511888888888 deixou de ser administrador(a) deste grupo.',
    '',
    'A pessoa continua no grupo como participante, mas já não possui as permissões administrativas.',
    '',
    '_A alteração foi confirmada pelo WhatsApp._',
  ].join('\n');

  const rebaixarEsperado = [
    '┏┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┓',
    '┋✦ 🛡️ ADMIN REMOVIDO ✦',
    '┗┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┛',
    '┋• @5511888888888 deixou de ser administrador(a) deste grupo.',
    '┋',
    '┋• A pessoa continua no grupo como participante, mas já não possui as permissões administrativas.',
    '┋',
    '┋• _A alteração foi confirmada pelo WhatsApp._',
    '┋━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
  ].join('\n');

  assert.equal(formatarSaidaTico(promover), promoverEsperado);
  assert.equal(formatarSaidaTico(rebaixar), rebaixarEsperado);

  const chamadas = [];
  const sock = envolverSocketTico({
    async sendMessage(...args) {
      chamadas.push(args);
      return true;
    },
  });

  return Promise.all([
    sock.sendMessage('grupo@g.us', { text: promover }),
    sock.sendMessage('grupo@g.us', { text: rebaixar }),
  ]).then(() => {
    assert.equal(chamadas[0][1].text, promoverEsperado);
    assert.equal(chamadas[1][1].text, rebaixarEsperado);
  });
});
