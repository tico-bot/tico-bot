'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  gerarAtributosIniciais,
  obterAtributosCombate,
  calcularPoderCombate,
  calcularResultadoCompeticao,
  calcularXpTreino,
} = require('../../src/utils/petRpg');

test('personagens começam com atributos individuais e habilidade própria', () => {
  const rapido = gerarAtributosIniciais({
    attack: 70, defense: 40, speed: 95, ability: 'Arrancada',
  });
  const resistente = gerarAtributosIniciais({
    attack: 45, defense: 90, speed: 35, ability: 'Persistência',
  });

  assert.deepEqual(rapido, {
    attack: 70, defense: 40, speed: 95, ability: 'Arrancada',
  });
  assert.deepEqual(resistente, {
    attack: 45, defense: 90, speed: 35, ability: 'Persistência',
  });
});

test('raridade acrescenta pontos aos atributos iniciais', () => {
  const comum = gerarAtributosIniciais({ attack: 50, defense: 50, speed: 50 }, 'COMUM');
  const lendario = gerarAtributosIniciais({ attack: 50, defense: 50, speed: 50 }, 'LENDÁRIO');

  assert.equal(lendario.attack - comum.attack, 10);
  assert.equal(lendario.defense - comum.defense, 10);
  assert.equal(lendario.speed - comum.speed, 10);
});

test('habilidades desbloqueadas passam a alterar os atributos de combate', () => {
  const base = { level: 1, attack: 50, defense: 50, speed: 50, skills: [] };
  const treinado = {
    ...base,
    skills: ['Truques', 'Agilidade', 'Companheiro Experiente', 'Lenda do Grupo'],
  };
  const semHabilidades = obterAtributosCombate(base);
  const comHabilidades = obterAtributosCombate(treinado);

  assert.ok(comHabilidades.attack > semHabilidades.attack);
  assert.ok(comHabilidades.defense > semHabilidades.defense);
  assert.ok(comHabilidades.speed > semHabilidades.speed);
});

test('passiva individual do personagem interfere no atributo correspondente', () => {
  const pet = { level: 1, attack: 50, defense: 50, speed: 50 };
  const semPassiva = obterAtributosCombate(pet);
  const comPassiva = obterAtributosCombate(pet, {
    passiveStat: 'speed',
    passiveBonus: 9,
  });

  assert.equal(comPassiva.speed, semPassiva.speed + 9);
});

test('velocidade influencia mais a corrida do que o ataque', () => {
  const lento = { level: 10, attack: 50, defense: 50, speed: 30, energy: 100, health: 100 };
  const rapido = { ...lento, speed: 100 };

  assert.ok(
    calcularPoderCombate(rapido, 'corrida', 0) > calcularPoderCombate(lento, 'corrida', 0)
  );
});

test('ataque e defesa alteram o poder de duelo', () => {
  const fraco = { level: 1, attack: 30, defense: 30, speed: 30, energy: 100, health: 100 };
  const forte = { ...fraco, attack: 90, defense: 90 };

  assert.ok(calcularPoderCombate(forte, 'duelo', 0) > calcularPoderCombate(fraco, 'duelo', 0));
});

test('recompensa do treinamento escala com o nível e multiplicador de XP', () => {
  const inicial = calcularXpTreino({ level: 1, xpMult: 1 });
  const avançado = calcularXpTreino({ level: 20, xpMult: 2 });

  assert.equal(inicial, 42);
  assert.equal(avançado, 160);
});

test('empate não favorece quem iniciou a competição', () => {
  const pet = { level: 5, attack: 70, defense: 70, speed: 70, energy: 80, health: 90 };
  const resultado = calcularResultadoCompeticao(pet, pet, 'duelo', {}, {}, () => 0.5);

  assert.equal(resultado.empate, true);
  assert.equal(resultado.vencedor, null);
  assert.equal(resultado.pontosA, resultado.pontosB);
});

test('corrida usa pontuação própria e privilegia velocidade', () => {
  const base = { level: 5, attack: 50, defense: 50, speed: 40, energy: 80, health: 100 };
  const rapido = { ...base, speed: 100 };
  const resultado = calcularResultadoCompeticao(base, rapido, 'corrida', {}, {}, () => 0.5);

  assert.equal(resultado.modalidade, 'corrida');
  assert.equal(resultado.vencedor, 'b');
  assert.ok(resultado.pontosB > resultado.pontosA);
});

test('duelo privilegia ataque e defesa em relação à velocidade', () => {
  const base = { level: 5, attack: 50, defense: 50, speed: 50, energy: 80, health: 100 };
  const forte = { ...base, attack: 100, defense: 100 };
  const resultado = calcularResultadoCompeticao(base, forte, 'duelo', {}, {}, () => 0.5);

  assert.equal(resultado.vencedor, 'b');
  assert.ok(resultado.pontosB > resultado.pontosA);
});

test('modalidade desconhecida é rejeitada pela simulação', () => {
  assert.throws(
    () => calcularResultadoCompeticao({}, {}, 'natação'),
    /Modalidade de competição inválida/
  );
});
