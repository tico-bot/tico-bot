'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const stringWidth = require('string-width');

const messages = require('../../../src/services/tico-messages/index');
const formattingFacade = require('../../../src/utils/mensagens');
const socketFacade = require('../../../src/handlers/diversao/tico-ui');
const nativeFlowFacade = require('../../../src/handlers/utilidade/play-interactive');

test('Tico Messages publica a formatação e mantém a fachada antiga como alias', () => {
  assert.equal(messages.formatarCartaoTico, formattingFacade.formatarCartaoTico);
  assert.equal(messages.formatarMensagemGeral, formattingFacade.formatarMensagemGeral);
});

test('Tico Messages mantém o decorador de socket e o envio sem cartão', () => {
  assert.equal(messages.envolverSocketTico, socketFacade.envolverSocketTico);
  assert.equal(messages.enviarMensagemSemCartao, socketFacade.enviarMensagemSemCartao);
});

test('todas as mensagens principais de adoção usam cabeçalhos compactos', () => {
  const titulos = [
    '🏡 *ADOÇÃO SOLICITADA*',
    '📩 *ADOÇÃO RECUSADA*',
    '⚠️ *LIMITE DA FAMÍLIA ATINGIDO*',
    '🏡 *ADOÇÃO CONCLUÍDA!*',
    '⏳ *AGUARDANDO A PESSOA MARCADA*',
    '🏡 *ADOÇÃO CONFIRMADA!*',
    '👶 *LICENÇA PARENTAL ATIVADA*',
  ];

  const corpo = 'Esta mensagem representa uma resposta completa do fluxo de adoção e mantém as informações necessárias para os participantes. '.repeat(3);

  for (const titulo of titulos) {
    const texto = messages.formatarSaidaTico([titulo, '', corpo].join('\n'));
    const linhas = texto.split(/\r?\n/u);

    assert.equal(linhas[0], '┏━ ' + titulo.replace(/\*/gu, '') + ' ━┓');
    assert.ok(texto.replace(/\r?\n┋  /gu, ' ').includes('representa uma resposta completa'));
    assert.doesNotMatch(linhas[0], /𖦹|⭒/u);
    assert.equal(linhas[0].startsWith('┏━ '), true);
    assert.equal(linhas[0].endsWith(' ━┓'), true);
  }
});

test('todos os novos filtros de conteúdo usam cabeçalhos compactos', () => {
  const filtros = [
    ['🤬 *Anti-Palavrão*', '🤬 Anti-Palavrão'],
    ['🎞️ *Anti-Vídeo*', '🎞️ Anti-Vídeo'],
    ['🖼️ *Anti-Imagem*', '🖼️ Anti-Imagem'],
    ['🎧 *Anti-Áudio*', '🎧 Anti-Áudio'],
    ['📄 *Anti-Documento*', '📄 Anti-Documento'],
    ['👤 *Anti-Contato*', '👤 Anti-Contato'],
    ['🧩 *Anti-Figurinha*', '🧩 Anti-Figurinha'],
    ['📍 *Anti-Localização*', '📍 Anti-Localização'],
    ['🛍️ *Anti-Catálogo*', '🛍️ Anti-Catálogo'],
    ['📣 *Anti-Status do Grupo*', '📣 Anti-Status do Grupo'],
  ];
  const corpo = [
    'Estado: ✅ Ativado',
    'Consequência: *Apagar mensagem*',
    'Ativar: *!comando on*',
  ].join('\n');

  for (const [titulo, tituloCompacto] of filtros) {
    const texto = messages.formatarSaidaTico([titulo, '', corpo].join('\n'));
    const linhas = texto.split(/\r?\n/u);

    assert.equal(linhas[0], '┏┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┓', titulo);
    assert.equal(linhas[1], '┋✦ ' + tituloCompacto + ' ✦', titulo);
    assert.equal(linhas[2], '┗┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┛', titulo);
    assert.equal(stringWidth(linhas[0]), stringWidth(linhas[2]));
    assert.ok(texto.includes('Estado: ✅ Ativado'));
    assert.ok(linhas.at(-1).startsWith('┋━━'));
  }
});

test('Anti-Link e Anti-Flood usam o mesmo cabeçalho ornamental dos filtros', () => {
  const casos = [
    ['\u{1F517} *Anti-Link*', '\u{1F517} Anti-Link'],
    ['\u{1F310} *Anti-Link de Grupos*', '\u{1F310} Anti-Link de Grupos'],
    ['\u{1F6E1}\uFE0F *Anti-Flood*', '\u{1F6E1}\uFE0F Anti-Flood'],
  ];

  for (const [titulo, tituloEsperado] of casos) {
    const texto = messages.formatarSaidaTico([
      titulo,
      '',
      'Estado: \u2705 Ativado',
      'Consequência: *Advertir e apagar a mensagem*',
      '',
      'Consultar: *!comando status*',
    ].join('\n'));
    const linhas = texto.split(/\r?\n/u);

    assert.equal(linhas[0], '┏┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┓', titulo);
    assert.equal(linhas[1], '┋✦ ' + tituloEsperado + ' ✦', titulo);
    assert.equal(linhas[2], '┗┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┛', titulo);
    assert.ok(linhas.at(-1).startsWith('┋━━'));
  }
});
test('a lista do Anti-Palavrão também identifica o filtro no cabeçalho compacto', () => {
  const texto = messages.formatarSaidaTico([
    '🤬 *ANTI-PALAVRÃO — PALAVRAS PROIBIDAS*',
    '',
    '1. exemplo',
    'Total: *1*',
  ].join('\n'));

  const linhas = texto.split(/\r?\n/u);
  assert.equal(linhas[0], '┏┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┓');
  assert.equal(linhas[1], '┋✦ 🤬 ANTI-PALAVRÃO — PALAVRAS PROIBIDAS ✦');
  assert.equal(linhas[2], '┗┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┛');
  assert.equal(stringWidth(linhas[0]), stringWidth(linhas[2]));
  assert.equal(linhas.at(-1).startsWith('┋━━'), true);
});

test('aviso da premiação diária de quiz usa cabeçalho compacto e preserva os valores', () => {
  const corpo = [
    'Às *23h50*, os três primeiros do ranking diário recebem:',
    '🥇 +10.000 Prata',
    '🥈 +5.000 Prata',
    '🥉 +3.500 Prata',
    '',
    '🎁 E qualquer jogador que acertar *3 perguntas* no dia ganha mais *+500 Pratas*!',
    '',
    '_Jogue */quiz* para participar!_',
  ].join('\n');
  const texto = messages.formatarSaidaTico('*HOJE TEM PREMIAÇÃO DE QUIZ!*\n\n' + corpo);
  const linhas = texto.split(/\r?\n/u);

  assert.equal(linhas[0], '┏━ HOJE TEM PREMIAÇÃO DE QUIZ! ━┓');
  assert.ok(texto.includes('23h50'));
  assert.ok(texto.includes('+10.000 Prata'));
  assert.ok(texto.includes('+5.000 Prata'));
  assert.ok(texto.includes('+3.500 Prata'));
  assert.ok(texto.includes('+500 Pratas'));
  assert.ok(texto.includes('*/quiz*'));
  assert.doesNotMatch(linhas[0], /𖦹|⭒|⋆|⏰/u);
  assert.equal(linhas.at(-1), '┋━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
});

test('nascimento e comandos derivados de filhos usam cabeçalhos compactos', () => {
  const casos = [
    ['🎉 *BEBÊ NASCEU!* 🎉', '┏━ 🎉 BEBÊ NASCEU! ━┓'],
    ['👶 *SEUS FILHOS (2)*', '┏━ 👶 SEUS FILHOS (2) ━┓'],
    ['🏡 *SUA FAMÍLIA ADOTIVA*', '┏━ 🏡 SUA FAMÍLIA ADOTIVA ━┓'],
    ['💝 *CUIDANDO DOS FILHOS*', '┏━ 💝 CUIDANDO DOS FILHOS ━┓'],
    ['👶 *NENHUM FILHO REGISTRADO*', '┏━ 👶 NENHUM FILHO REGISTRADO ━┓'],
    ['⚠️ *LIMITE DA FAMÍLIA*', '┏━ ⚠️ LIMITE DA FAMÍLIA ━┓'],
    ['⏳ *AGUARDE UM POUCO*', '┏━ ⏳ AGUARDE UM POUCO ━┓'],
    ['😔 *DESSA VEZ NÃO DEU CERTO*', '┏━ 😔 DESSA VEZ NÃO DEU CERTO ━┓'],
    ['✅ *TUDO CERTO!*', '┏━ ✅ TUDO CERTO! ━┓'],
    ['⚠️ *NOME INVÁLIDO*', '┏━ ⚠️ NOME INVÁLIDO ━┓'],
    ['✏️ *ESCOLHA QUAL FILHO RENOMEAR*', '┏━ ✏️ ESCOLHA QUAL FILHO RENOMEAR ━┓'],
    ['⚠️ *NÃO FOI POSSÍVEL RENOMEAR*', '┏━ ⚠️ NÃO FOI POSSÍVEL RENOMEAR ━┓'],
  ];

  const corpo = 'Esta mensagem mantém os dados e as instruções necessárias para a família. '.repeat(4);

  for (const [titulo, cabecalhoEsperado] of casos) {
    const texto = messages.formatarSaidaTico([titulo, '', corpo].join('\n'));
    const linhas = texto.split(/\r?\n/u);

    assert.equal(linhas[0], cabecalhoEsperado, 'cabeçalho incorreto para: ' + titulo);
    assert.doesNotMatch(linhas[0], /𖦹|⭒|⋆/u);
    assert.ok(texto.replace(/\r?\n┋  /gu, ' ').includes('mantém os dados e as instruções'));
    assert.equal(stringWidth(linhas[0]), stringWidth(linhas.at(-1)));
  }
});

test('mensagem de brincadeira da família usa cabeçalho compacto e título reduzido', () => {
  const casos = [
    ['🧸 *lohah BRINCOU*', '┏━ 🧸 lohah BRINCOU ━┓'],
    ['🧸 *lohah BRINCOU E SE DIVERTIU*', '┏━ 🧸 lohah BRINCOU E SE DIVERTIU ━┓'],
  ];
  const corpo = [
    '🎈 Alegria: [██░░░░░░] 20%',
    '📦 Item utilizado: *blocos*',
    '➕ Recuperação: *+20* pontos.',
  ].join('\n');

  for (const [titulo, cabecalhoEsperado] of casos) {
    const texto = messages.formatarSaidaTico([titulo, '', corpo].join('\n'));
    const linhas = texto.split(/\r?\n/u);

    assert.equal(linhas[0], cabecalhoEsperado);
    assert.ok(texto.includes('Alegria:'));
    assert.ok(texto.includes('Item utilizado: *blocos*'));
    assert.ok(texto.includes('Recuperação: *+20* pontos.'));
    assert.doesNotMatch(linhas[0], /𖦹|⭒|⋆/u);
    assert.equal(stringWidth(linhas[0]), stringWidth(linhas.at(-1)));
  }
});

test('aprovação do casal usa o cabeçalho sem emoji e com espaçamento extra solicitado', () => {
  const corpo = 'Agora falta apenas a confirmação da pessoa marcada, com os comandos de resposta e o prazo de validade. '.repeat(3);
  const texto = messages.formatarSaidaTico(['O CASAL APROVOU A ADOÇÃO', '', corpo].join('\n'));
  const linhas = texto.split(/\r?\n/u);

  assert.equal(linhas[0], '┏━  O CASAL APROVOU A ADOÇÃO ━┓');
  assert.equal(linhas[0].length, linhas.at(-1).length);
  assert.doesNotMatch(linhas[0], /🤝|𖦹|⭒/u);
});

test('pedido de adoção preserva prazo, marcações e comandos ao compactar o cabeçalho', () => {
  const texto = messages.formatarSaidaTico([
    '🏡 *ADOÇÃO SOLICITADA*',
    '',
    '🧑 Pessoa marcada: @12345.',
    '⌛ Prazo para concluir: *15 minutos*.',
    '',
    '@67890, aprove com *!adotarfilho aceitar* ou recuse com *!adotarfilho recusar*.',
  ].join('\n'));

  assert.ok(texto.includes('┋• 🧑 Pessoa marcada: @12345.'));
  assert.ok(texto.replace(/\r?\n┋  /gu, ' ').includes('┋• ⌛ Prazo para concluir: *15 minutos*.'));
  assert.ok(texto.includes('!adotarfilho aceitar'));
  assert.ok(texto.includes('!adotarfilho recusar'));
});

test('Tico Messages preserva a API Native Flow e os aliases históricos do /play', () => {
  assert.equal(messages.buildNativeFlowMessage, nativeFlowFacade.buildNativeFlowMessage);
  assert.equal(messages.extractInteractiveCommand, nativeFlowFacade.extractInteractiveCommand);
  assert.equal(messages.extractPlayInteractiveCommand, nativeFlowFacade.extractInteractiveCommand);
  assert.equal(messages.shouldProcessPlayInteractiveUpsert, nativeFlowFacade.shouldProcessInteractiveUpsert);
});

test('mensagens gerais usam o cabeçalho ornamental compacto como padrão', () => {
  const entrada = [
    '🎄 *ÁRVORE DE NATAL DO TICO*',
    '',
    'Uma árvore colectiva, feita por todos nós.',
    'Use !arvore, !enfeite e !presente para participar.',
  ].join('\n');
  const texto = messages.formatarSaidaTico(entrada);
  const linhas = texto.split(/\r?\n/u);

  assert.equal(linhas[0], '┏┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┓');
  assert.equal(linhas[1], '┋✦ 🎄 ÁRVORE DE NATAL DO TICO ✦');
  assert.equal(linhas[2], '┗┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┛');
  assert.ok(texto.includes('!arvore'));
  assert.ok(texto.includes('!enfeite'));
  assert.ok(texto.includes('!presente'));
});

test('cartões ornamentados que já chegam formatados também recebem a compactação global', () => {
  const entrada = formattingFacade.formatarCartaoTico(
    '🎄 ÁRVORE DE NATAL DO TICO',
    ['Uma árvore colectiva, feita por todos nós.']
  );
  const texto = messages.formatarSaidaTico(entrada);
  const linhas = texto.split(/\r?\n/u);

  assert.equal(linhas[0], '┏┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┓');
  assert.equal(linhas[1], '┋✦ 🎄 ÁRVORE DE NATAL DO TICO ✦');
  assert.equal(linhas[2], '┗┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┛');
  assert.ok(texto.includes('Uma árvore colectiva'));
});

test('socket aplica o cabeçalho compacto também às legendas de mídia', async () => {
  let chamada;
  const socketOriginal = {
    async sendMessage(...args) {
      chamada = args;
      return { enviado: true };
    },
  };
  const socket = messages.envolverSocketTico(socketOriginal);
  const legenda = [
    '🎄 *ÁRVORE DE NATAL DO TICO*',
    '',
    'Uma árvore colectiva, feita por todos nós.',
    'Use !arvore, !enfeite e !presente para participar.',
  ].join('\n');

  await socket.sendMessage('grupo@g.us', {
    image: Buffer.from('imagem-de-teste'),
    caption: legenda,
  });

  const linhas = chamada[1].caption.split(/\r?\n/u);
  assert.equal(linhas[0], '┏┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┓');
  assert.equal(linhas[1], '┋✦ 🎄 ÁRVORE DE NATAL DO TICO ✦');
  assert.equal(linhas[2], '┗┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┛');
});

test('cartões pré-formatados preservam os formatos especiais de família e quiz', () => {
  const familia = formattingFacade.formatarCartaoTico(
    '👶 SEUS FILHOS (2)',
    ['A lista de filhos permanece disponível.']
  );
  const familiaCompacta = messages.formatarSaidaTico(familia);
  assert.equal(familiaCompacta.split(/\r?\n/u)[0], '┏━ 👶 SEUS FILHOS (2) ━┓');

  const premiacao = formattingFacade.formatarCartaoTico(
    'PREMIAÇÃO DIÁRIA DE QUIZ',
    ['Os três primeiros do ranking recebem prémios.']
  );
  const premiacaoFormatada = messages.formatarSaidaTico(premiacao);
  const linhasPremiacao = premiacaoFormatada.split(/\r?\n/u);
  assert.equal(linhasPremiacao[0], '┏┉┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┉┓');
  assert.equal(linhasPremiacao[2], '┗┉┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┉┛');
});


test('Native Flow da Loja de Sementes converte paginação e seleção em comandos internos', () => {
  assert.equal(
    messages.commandFromParamsJson(JSON.stringify({ id: 'tico:fazenda:page:2' })),
    '/lojasementes pagina 2'
  );
  assert.equal(
    messages.commandFromParamsJson(JSON.stringify({ id: 'tico:fazenda:cultura:pitaya:2' })),
    '/lojasementes cultura pitaya 2'
  );
  assert.equal(
    messages.commandFromParamsJson(JSON.stringify({ id: 'tico:menu:open:lojasementes' })),
    '/lojasementes'
  );
  assert.equal(
    messages.commandFromParamsJson(JSON.stringify({ id: 'tico:fazenda:cultura:desconhecida:9' })),
    ''
  );
});


test('extractInteractiveCommand reconhece respostas Native Flow da Loja de Sementes', () => {
  assert.equal(
    messages.extractInteractiveCommand({
      interactiveResponseMessage: {
        nativeFlowResponseMessage: {
          paramsJson: JSON.stringify({ id: 'tico:fazenda:page:2' }),
        },
      },
    }),
    '/lojasementes pagina 2'
  );
  assert.equal(
    messages.extractInteractiveCommand({
      interactiveResponseMessage: {
        nativeFlowResponseMessage: {
          paramsJson: JSON.stringify({ id: 'tico:fazenda:cultura:pitaya:2' }),
        },
      },
    }),
    '/lojasementes cultura pitaya 2'
  );
});


test('Native Flow da Loja de Sementes converte opções de compra em comandos internos', () => {
  assert.equal(
    messages.commandFromParamsJson(JSON.stringify({ id: 'tico:fazenda:comprar:batata:2:1' })),
    '/lojasementes comprar batata 2 1'
  );
  assert.equal(
    messages.extractInteractiveCommand({
      interactiveResponseMessage: {
        nativeFlowResponseMessage: {
          paramsJson: JSON.stringify({ id: 'tico:fazenda:comprar:batata:3:2' }),
        },
      },
    }),
    '/lojasementes comprar batata 3 2'
  );
});
