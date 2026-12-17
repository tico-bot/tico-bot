'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  NIVEL_MAXIMO,
  PATENTES_EXPLORADOR,
  xpTotalParaNivel,
  xpNecessarioParaProximoNivel,
  nivelPorXp,
  calcularProgressoCriatura,
  pontosDesenvolvimentoConquistados,
  validarDistribuicaoAtributos,
  calcularAtributosDesenvolvidos,
  calcularProgressoExplorador,
} = require('../../../../src/utils/games/tico-creatures/progressao');

const BASE_CENDRIL = {
  vigor: 50,
  attack: 65,
  defense: 40,
  agility: 45,
};

test('a curva de XP coincide com os valores aprovados na Etapa 6', () => {
  const referencias = new Map([
    [1, 0],
    [2, 38],
    [10, 558],
    [20, 1748],
    [30, 3538],
    [50, 8918],
    [75, 19018],
    [100, 32868],
  ]);

  for (const [nivel, xp] of referencias) {
    assert.equal(xpTotalParaNivel(nivel), xp);
  }
});

test('o custo entre níveis coincide com a diferença entre limiares em todos os níveis', () => {
  for (let nivel = 1; nivel < NIVEL_MAXIMO; nivel++) {
    const diferenca = xpTotalParaNivel(nivel + 1) - xpTotalParaNivel(nivel);
    assert.equal(diferenca, xpNecessarioParaProximoNivel(nivel));
    assert.equal(diferenca, 6 * nivel + 32);
  }

  assert.equal(xpNecessarioParaProximoNivel(100), null);
});

test('a conversão de XP para nível respeita exatamente cada fronteira', () => {
  for (let nivel = 1; nivel < NIVEL_MAXIMO; nivel++) {
    const limite = xpTotalParaNivel(nivel);
    assert.equal(nivelPorXp(limite), nivel);
    assert.equal(nivelPorXp(xpTotalParaNivel(nivel + 1) - 1), nivel);
    assert.equal(nivelPorXp(xpTotalParaNivel(nivel + 1)), nivel + 1);
  }

  assert.equal(nivelPorXp(xpTotalParaNivel(100) + 1000), 100);
});

test('o progresso mostra XP no nível e trata o nível máximo sem nível 101', () => {
  assert.deepEqual(calcularProgressoCriatura(19), {
    xp: 19,
    nivel: 1,
    xpNoNivel: 19,
    xpNecessario: 38,
    xpRestante: 19,
    progresso: 50,
    nivelMaximo: false,
    xpExcedente: 0,
  });

  const maximo = calcularProgressoCriatura(32868);
  assert.equal(maximo.nivel, 100);
  assert.equal(maximo.progresso, 100);
  assert.equal(maximo.nivelMaximo, true);
  assert.equal(maximo.xpNecessario, 0);

  const excedente = calcularProgressoCriatura(33000);
  assert.equal(excedente.nivel, 100);
  assert.equal(excedente.xpExcedente, 132);
});

test('os pontos de desenvolvimento são concedidos a cada cinco níveis', () => {
  assert.equal(pontosDesenvolvimentoConquistados(1), 0);
  assert.equal(pontosDesenvolvimentoConquistados(4), 0);
  assert.equal(pontosDesenvolvimentoConquistados(5), 1);
  assert.equal(pontosDesenvolvimentoConquistados(10), 2);
  assert.equal(pontosDesenvolvimentoConquistados(99), 19);
  assert.equal(pontosDesenvolvimentoConquistados(100), 20);
});

test('a distribuição de atributos respeita os pontos conquistados e o limite de oito por atributo', () => {
  const resultado = validarDistribuicaoAtributos(
    BASE_CENDRIL,
    { vigor: 1, attack: 1 },
    10
  );

  assert.deepEqual(resultado, {
    allocatedStats: { vigor: 1, attack: 1, defense: 0, agility: 0 },
    totalDistribuido: 2,
    totalConquistado: 2,
    pontosDisponiveis: 0,
  });
});

test('os atributos desenvolvidos são derivados da base mais a distribuição confirmada', () => {
  assert.deepEqual(
    calcularAtributosDesenvolvidos(BASE_CENDRIL, { attack: 2, defense: 1 }, 15),
    { vigor: 50, attack: 67, defense: 41, agility: 45 }
  );
});

test('a distribuição rejeita pontos não conquistados ou valores fora dos limites', () => {
  assert.throws(
    () => validarDistribuicaoAtributos(BASE_CENDRIL, { vigor: 3 }, 10),
    /ultrapassa os pontos de desenvolvimento/u
  );

  assert.throws(
    () => validarDistribuicaoAtributos(BASE_CENDRIL, { attack: 9 }, 100),
    /inteiro entre 0 e 8/u
  );

  assert.throws(
    () => validarDistribuicaoAtributos({ ...BASE_CENDRIL, vigor: 51 }, {}, 10),
    /somar exatamente 200/u
  );

  assert.throws(
    () => validarDistribuicaoAtributos(BASE_CENDRIL, { speed: 1 }, 10),
    /atributo desconhecido/u
  );
});

test('a progressão do Explorador respeita as seis patentes e seus limiares', () => {
  const casos = [
    [0, 'iniciante'],
    [249, 'iniciante'],
    [250, 'observador'],
    [700, 'rastreador'],
    [1400, 'pesquisador'],
    [2400, 'cartografo'],
    [3800, 'guardiao-da-ressonancia'],
  ];

  assert.equal(PATENTES_EXPLORADOR.length, 6);

  for (const [xp, rankId] of casos) {
    assert.equal(calcularProgressoExplorador(xp).rankId, rankId);
  }

  const intermediario = calcularProgressoExplorador(475);
  assert.equal(intermediario.patente, 'Observador');
  assert.equal(intermediario.proximaPatente, 'Rastreador');
  assert.equal(intermediario.xpRestante, 225);
  assert.equal(intermediario.progresso, 50);

  const maximo = calcularProgressoExplorador(3800);
  assert.equal(maximo.patenteMaxima, true);
  assert.equal(maximo.progresso, 100);
});

test('os cálculos rejeitam XP e níveis inválidos', () => {
  assert.throws(() => xpTotalParaNivel(0), /entre 1 e 100/u);
  assert.throws(() => xpTotalParaNivel(101), /entre 1 e 100/u);
  assert.throws(() => nivelPorXp(-1), /inteiro seguro/u);
  assert.throws(() => calcularProgressoCriatura(1.5), /inteiro seguro/u);
  assert.throws(() => calcularProgressoExplorador(-10), /inteiro seguro/u);
});
