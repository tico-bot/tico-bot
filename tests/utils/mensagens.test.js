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

  assert.ok(stringWidth(linhas[0]) >= larguraTitulo + 8);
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
  assert.ok(stringWidth(linhas[0]) >= larguraTitulo + 8);
  assert.equal(stringWidth(linhas[2]), stringWidth(linhas[0]));
  assert.equal(stringWidth(linhas.at(-1)), stringWidth(linhas[0]));
});

test('cartões aplicam margem visual padrão para compensar diferenças de renderização de emojis', () => {
  const texto = formatarCartaoTico('✅ TRANSFERÊNCIA REALIZADA ✅', ['Operação concluída.']);
  const linhas = texto.split(String.fromCharCode(10));
  const larguraTitulo = stringWidth(linhas[1]);

  assert.ok(stringWidth(linhas[0]) >= larguraTitulo + 8);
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

  assert.ok(stringWidth(linhas[0]) >= larguraMaxima + 8);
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
