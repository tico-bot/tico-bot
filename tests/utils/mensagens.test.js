'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const stringWidth = require('string-width');
const {
  formatarCartaoTico,
  formatarCartaoTicoOrnamentado,
  compactarCabecalhoCartaoTico,
  formatarFeedbackTico,
  formatarMensagemGeral,
} = require('../../src/utils/mensagens');

test('cartão segue a moldura oficial e mantém os dados em linhas organizadas', () => {
  const texto = formatarCartaoTico('PERFIL', ['Nome: *Ana*', '', 'Mensagens: *20*'], {
    icone: '👤',
    categoria: 'INFORMAÇÕES',
  });
  assert.match(texto, /^┏┉+⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉*┓/u);
  assert.doesNotMatch(texto, /┋✦﹝[^﹞]+﹞/u);
  assert.match(texto, /┋✦ PERFIL ✦/u);
  assert.ok(texto.includes('┋• Nome: *Ana*'));
  assert.ok(texto.includes('┋• Mensagens: *20*'));
  assert.match(texto, /┋━━━━━━━━━━━━━━━━━━━━$/u);
});

test('molduras acompanham títulos longos e mantêm as linhas alinhadas', () => {
  const texto = formatarCartaoTico('🔕 BOT DESLIGADO', [
    'Bot desligado neste grupo.',
    'Use !bot on para reativá-lo.',
  ]);
  const linhas = texto.split(String.fromCharCode(10));
  const larguraTitulo = stringWidth(linhas[1]);

  assert.equal(stringWidth(linhas[0]) - larguraTitulo, 2);
  assert.equal(stringWidth(linhas[2]), stringWidth(linhas[0]));
  assert.equal(stringWidth(linhas.at(-1)), stringWidth(linhas[0]));
  assert.match(linhas[0], /^┏.*┓$/u);
  assert.match(linhas[2], /^┗.*┛$/u);
});

test('moldura cresce além da largura padrão quando o título é extenso', () => {
  const titulo = '🚨 CONFIGURAÇÃO DO BOT TEMPORARIAMENTE INDISPONÍVEL';
  const texto = formatarCartaoTico(titulo, ['Tente novamente em instantes.']);
  const linhas = texto.split(String.fromCharCode(10));
  const larguraTitulo = stringWidth(linhas[1]);

  assert.ok(larguraTitulo > stringWidth('┋━━━━━━━━━━━━━━━━━━━━'));
  assert.ok(stringWidth(linhas[0]) >= larguraTitulo + 2);
  assert.equal(stringWidth(linhas[2]), stringWidth(linhas[0]));
  assert.equal(stringWidth(linhas.at(-1)), stringWidth(linhas[0]));
});

test('cartões aplicam margem visual padrão para compensar diferenças de renderização de emojis', () => {
  const texto = formatarCartaoTico('✅ TRANSFERÊNCIA REALIZADA ✅', ['Operação concluída.']);
  const linhas = texto.split(String.fromCharCode(10));
  const larguraTitulo = stringWidth(linhas[1]);

  assert.ok(stringWidth(linhas[0]) >= larguraTitulo + 2);
  assert.equal(stringWidth(linhas[0]), stringWidth(linhas[2]));
  assert.equal(stringWidth(linhas[0]), stringWidth(linhas.at(-1)));
});

test('cabeçalho de categoria também participa do cálculo da largura', () => {
  const texto = formatarCartaoTico('OK', ['Conteúdo'], {
    icone: '🔒',
    categoria: 'CONFIGURAÇÕES DE SEGURANÇA',
    incluirCabecalhoCategoria: true,
  });
  const linhas = texto.split(String.fromCharCode(10));
  const larguraMaxima = Math.max(stringWidth(linhas[1]), stringWidth(linhas[5]));

  assert.ok(stringWidth(linhas[0]) >= larguraMaxima + 2);
  assert.equal(stringWidth(linhas[2]), stringWidth(linhas[0]));
  assert.equal(stringWidth(linhas[4]), stringWidth(linhas[0]));
  assert.equal(stringWidth(linhas[6]), stringWidth(linhas[0]));
  assert.equal(stringWidth(linhas.at(-1)), stringWidth(linhas[0]));
});

test('cabeçalho ornamentado usa uma marca de cada lado e cresce apenas quando necessário', () => {
  const curto = formatarCartaoTicoOrnamentado('⛏️ MINERAR', ['Resultado.']);
  const curtoLinhas = curto.split(/\r?\n/u);
  assert.equal(curtoLinhas[0], '┏┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┓');
  assert.equal(curtoLinhas[1], '┋✦ ⛏️ MINERAR ✦');
  assert.equal(curtoLinhas[2], '┗┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┛');
  assert.equal(stringWidth(curtoLinhas[0]), stringWidth(curtoLinhas.at(-1)));

  const longoTitulo = '⚠️ UMA CONFIGURAÇÃO TEMPORARIAMENTE INDISPONÍVEL';
  const longo = formatarCartaoTicoOrnamentado(longoTitulo, ['Tente novamente.']);
  const longoLinhas = longo.split(/\r?\n/u);
  const ornamento = '⋆｡𖦹°⭒✦⭒°𖦹｡⋆';
  const linhaTitulo = `┋✦ ${longoTitulo} ✦`;
  const extensao = Math.ceil(Math.max(
    0,
    stringWidth(linhaTitulo) - stringWidth(`┏┉${ornamento}┉┓`)
  ) / 2);
  const margem = '┉'.repeat(1 + extensao);
  assert.equal(longoLinhas[0], `┏${margem}${ornamento}${margem}┓`);
  assert.equal(longoLinhas[1], linhaTitulo);
  assert.equal(longoLinhas[2], `┗${margem}${ornamento}${margem}┛`);
  assert.equal(stringWidth(longoLinhas[0]), stringWidth(longoLinhas.at(-1)));
});

test('compacta o cabeçalho ornamentado para uma linha e alinha o separador', () => {
  const original = formatarCartaoTicoOrnamentado('🎧 ÁUDIO EXTRAÍDO', ['Faixa enviada.']);
  const compacto = compactarCabecalhoCartaoTico(original);
  const linhas = compacto.split(/\r?\n/u);

  assert.equal(linhas[0], '┏━ 🎧 ÁUDIO EXTRAÍDO ━┓');
  assert.equal(stringWidth(linhas[0]), stringWidth(linhas.at(-1)));
  assert.match(compacto, /Faixa enviada\./u);
  assert.doesNotMatch(linhas[0], /𖦹|⭒/u);
  assert.equal(compactarCabecalhoCartaoTico('mensagem simples'), 'mensagem simples');
});

test('feedback curto usa prefixo discreto sem criar cartão grande', () => {
  assert.equal(formatarFeedbackTico('Configuração salva.', 'sucesso'), '┋✓ Configuração salva.');
  assert.equal(formatarFeedbackTico('Não foi possível concluir.', 'erro'), '┋✕ Não foi possível concluir.');
});

test('feedback preserva linhas e espaços entre blocos', () => {
  assert.equal(formatarFeedbackTico('Atenção.\n\nTente novamente.', 'aviso'), '┋! Atenção.\n┋\n┋• Tente novamente.');
});

test('mensagem vazia continua vazia', () => {
  assert.equal(formatarFeedbackTico('  '), '');
});

test('classifica respostas longas e aplica cartões com títulos e categorias específicas', () => {
  const texto = formatarMensagemGeral('🎮 *RESULTADO DO QUIZ*\nVocê acertou a resposta!\nPontos: *20*');
  assert.doesNotMatch(texto, /┋✦﹝[^﹞]+﹞/u);
  assert.match(texto, /┋✦ 🎮 RESULTADO DO QUIZ ✦/u);
  assert.match(texto, /┋• Você acertou a resposta!/u);
  assert.ok(texto.includes('┋• Pontos: *20*'));
});

test('pode formatar mensagens sem cabeçalho de categoria', () => {
  const texto = formatarMensagemGeral(
    '🎬 *RESULTADO DA BUSCA MUSICAL*\nTítulo: *Faixa exemplo*\nDuração: 03:20',
    { incluirCabecalhoCategoria: false }
  );

  assert.match(texto, /┋✦ 🎬 RESULTADO DA BUSCA MUSICAL ✦/u);
  assert.doesNotMatch(texto, /┋✦﹝[^﹞]+﹞/u);
  assert.ok(texto.includes('┋• Título: *Faixa exemplo*'));
});

test('respostas curtas usam retorno compacto de sucesso, erro ou aviso', () => {
  assert.equal(formatarMensagemGeral('✅ Configuração salva!'), '┋✓ ✅ Configuração salva!');
  assert.equal(formatarMensagemGeral('❌ Não foi possível concluir.'), '┋✕ ❌ Não foi possível concluir.');
  assert.equal(formatarMensagemGeral('⚠️ Apenas em grupos.'), '┋! ⚠️ Apenas em grupos.');
});

test('comandos em mensagens longas recebem o marcador oficial de comando', () => {
  const texto = formatarMensagemGeral('CONFIGURAÇÃO DO GRUPO\nUse os comandos abaixo:\n!antilink on\n!antilink off');
  assert.match(texto, /┋✦ CONFIGURAÇÃO DO GRUPO ✦/u);
  assert.match(texto, /┋⟡ !antilink on/u);
  assert.match(texto, /┋⟡ !antilink off/u);
});

test('preserva chaves copiáveis, números isolados, links e blocos de código', () => {
  const chaves = require('../../src/utils/mensagens').devePreservarConteudoOriginal;
  assert.equal(formatarMensagemGeral('0b885308-773f-4c89-aa86-e0269f6f4e4c'), '0b885308-773f-4c89-aa86-e0269f6f4e4c');
  assert.equal(formatarMensagemGeral('https://example.com/pagina'), 'https://example.com/pagina');
  assert.equal(chaves('+55 65 99999-0000'), true);
});

test('não altera mensagens que já usam o padrão oficial ou blocos de código', () => {
  const oficial = formatarCartaoTico('TESTE', ['Conteúdo']);
  assert.equal(formatarMensagemGeral(oficial), oficial);
  const crase = String.fromCharCode(96, 96, 96);
  const codigo = crase + 'js\nconst valor = 1;\n' + crase;
  assert.equal(formatarMensagemGeral(codigo), codigo);
});

test('formata respostas sem título explícito sem perder as linhas', () => {
  const texto = formatarMensagemGeral('Primeira informação.\nSegunda informação.\nTerceira informação.');
  assert.match(texto, /┋✦ RESPOSTA ✦/u);
  assert.match(texto, /┋• Primeira informação./u);
  assert.match(texto, /┋• Terceira informação./u);
});


test('general formatter keeps a compact three-line header', () => {
  const titulo = String.fromCodePoint(0x1F384, 0x2728) + ' FELIZ NATAL!';
  const texto = formatarCartaoTico(titulo, [
    'Que esta noite seja repleta de alegria, paz e amor.',
  ]);
  const linhas = texto.split(/\r?\n/u);
  const cantoTopo = String.fromCodePoint(0x250F, 0x2509);
  const cantoBase = String.fromCodePoint(0x2517, 0x2509);
  const marcador = String.fromCodePoint(0x250B, 0x2726);

  assert.equal(linhas[0].startsWith(cantoTopo), true);
  assert.equal(linhas[1], marcador + ' ' + titulo + ' ' + String.fromCodePoint(0x2726));
  assert.equal(linhas[2].startsWith(cantoBase), true);
  assert.equal(stringWidth(linhas[0]), stringWidth(linhas[2]));
  assert.equal(stringWidth(linhas[0]) - stringWidth(linhas[1]), 2);
  assert.match(linhas.slice(3, -1).join('\n').replace(/\n┋  /gu, ' '), /Que esta noite seja repleta de alegria, paz e amor\./u);
});

test('quebra frases longas antes do envio e mantém a barra lateral em cada continuação', () => {
  const paragrafos = [
    'Que esta noite seja repleta de alegria, paz, amor e momentos especiais ao lado das pessoas que fazem a diferença em nossas vidas. ❤️',
    'Que nunca faltem motivos para sorrir, esperança para continuar e força para superar os desafios.',
    'Independentemente de como foi o ano, que o Natal nos lembre da importância de valorizar quem está ao nosso lado, cultivar boas amizades e espalhar gentileza.',
  ];
  const entrada = '🎄 FELIZ NATAL\n' + paragrafos.join('\n\n');
  const texto = formatarMensagemGeral(entrada);
  const linhas = texto.split(/\r?\n/u);
  const corpo = linhas.slice(3, -1);

  assert.ok(corpo.length > paragrafos.length);
  assert.ok(corpo.every(linha => linha.startsWith('┋')));
  assert.ok(corpo.every(linha => stringWidth(linha) <= 32));
  assert.ok(corpo.some(linha => linha.startsWith('┋  ')));

  const reconstruido = corpo
    .map(linha => linha.replace(/^┋(?:• |  )?$/u, '').replace(/^┋(?:• |  )/u, ''))
    .filter(Boolean)
    .join(' ');
  assert.equal(reconstruido, paragrafos.join(' '));

  const feedback = formatarFeedbackTico('Esta mensagem de confirmação é suficientemente longa para precisar de mais de uma linha no WhatsApp.');
  const linhasFeedback = feedback.split(/\r?\n/u);
  assert.ok(linhasFeedback.length > 1);
  assert.ok(linhasFeedback.every(linha => linha.startsWith('┋')));
  assert.ok(linhasFeedback.every(linha => stringWidth(linha) <= 32));
});
