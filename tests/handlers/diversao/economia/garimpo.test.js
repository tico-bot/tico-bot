'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const stringWidth = require('string-width');
const { _helpers } = require('../../../../src/handlers/diversao/economia/garimpo');

function assertCabecalhoAlinhado(texto, titulo, { compacto = false } = {}) {
  const linhas = texto.split(/\r?\n/u);
  const [molduraSuperior, cabecalho, molduraInferior] = linhas;
  assert.ok(molduraSuperior.startsWith('┏'), 'a mensagem deve começar pela moldura superior');
  assert.equal(cabecalho, titulo);
  assert.ok(molduraInferior.startsWith('┗'), 'o cabeçalho deve terminar com a moldura inferior');
  assert.equal(stringWidth(molduraSuperior), stringWidth(molduraInferior));

  if (compacto) {
    const ornamento = '⋆｡𖦹°⭒✦⭒°𖦹｡⋆';
    assert.ok(molduraSuperior.includes(ornamento));
    assert.ok(molduraInferior.includes(ornamento));
    assert.equal(stringWidth(linhas[linhas.length - 1]), stringWidth(molduraSuperior));
  } else {
    assert.ok(stringWidth(molduraSuperior) >= stringWidth(cabecalho) + 8);
  }

  assert.doesNotMatch(texto, /═══ GARIMPO ═══|RESPOSTA/u);
}

test('resultado padrão de /garimpar mantém o cabeçalho Tico alinhado', () => {
  const texto = _helpers.criarMensagemResultadoGarimpo({
    narrativa: 'A caverna revelou uma formação brilhante.',
    fala: { personagem: 'Geólogo', texto: 'Uma descoberta rara!' },
    minerio: { nome: '💎 Diamante Negro' },
    raridadeTxt: '🌟 LENDÁRIO!',
    evento: { id: 'veio_rico' },
    eventoTxt: 'O pagamento dobrou!',
    goldFinal: 22500,
    brutoFormatado: '45.000 pratas',
    impostoFormatado: '4.500 pratas',
    liquidoFormatado: '40.500 pratas',
    xpFinal: 255,
    saldoFormatado: '50.000 pratas',
  });

  assertCabecalhoAlinhado(texto, '┋✦ ⛏️ GARIMPO CONCLUÍDO ⛏️ ✦', { compacto: true });
  assert.equal(texto.split(/\r?\n/u)[0], '┏┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┉┉┓');
  assert.equal(texto.split(/\r?\n/u)[2], '┗┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┉┉┛');
  for (const trecho of [
    'A caverna revelou uma formação brilhante.',
    'Geólogo',
    'Diamante Negro',
    'LENDÁRIO',
    'O pagamento dobrou!',
    '45.000 pratas',
    '4.500 pratas',
    '40.500 pratas',
    '+255 XP',
    '50.000 pratas',
    '15 minutos',
  ]) assert.ok(texto.includes(trecho), 'resultado deve preservar: ' + trecho);
});

test('/minerar usa o cabeçalho aprovado no formato compacto', () => {
  const titulo = '⛏️ MINERAR';
  const texto = _helpers.criarMensagemResultadoGarimpo({
    titulo,
    minerio: { nome: '💎 Diamante Negro' },
    raridadeTxt: '🌟 LENDÁRIO!',
    goldFinal: 100,
    brutoFormatado: '100 pratas',
    impostoFormatado: '',
    liquidoFormatado: '100 pratas',
    xpFinal: 25,
    saldoFormatado: '500 pratas',
  });

  assertCabecalhoAlinhado(texto, '┋✦ ⛏️ MINERAR ✦', { compacto: true });
  assert.equal(
    texto.split(/\r?\n/u)[0],
    '┏┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┓',
  );
  assert.equal(
    texto.split(/\r?\n/u)[2],
    '┗┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┛',
  );
});

test('resultado de evento que destrói o minério mantém o cabeçalho alinhado', () => {
  const texto = _helpers.criarMensagemResultadoGarimpo({
    minerio: { nome: '🪨 Pedra Comum' },
    raridadeTxt: '▫️ Comum',
    evento: { id: 'explosao' },
    eventoTxt: 'O minério foi destruído.',
    goldFinal: 0,
    brutoFormatado: '0',
    impostoFormatado: '',
    liquidoFormatado: '0',
    xpFinal: 2,
    saldoFormatado: '100 pratas',
  });

  assertCabecalhoAlinhado(texto, '┋✦ ⛏️ GARIMPO CONCLUÍDO ⛏️ ✦', { compacto: true });
  assert.equal(texto.split(/\r?\n/u)[0], '┏┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┉┉┓');
  assert.equal(texto.split(/\r?\n/u)[2], '┗┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┉┉┛');
  assert.match(texto, /nada — evento destruiu tudo/u);
  assert.doesNotMatch(texto, /Bruto encontrado|Líquido recebido/u);
});

test('aviso de cooldown usa cabeçalho alinhado e mantém os dois aliases', () => {
  const texto = _helpers.msgCooldown(125000, '/');
  assertCabecalhoAlinhado(texto, '┋✦ ⏳ GARIMPO EM COOLDOWN ⏳ ✦');
  assert.match(texto, /2min 5s/u);
  assert.match(texto, /\/garimpar ou \/minerar/u);
});
