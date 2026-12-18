'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  criarCapacidadeService,
} = require('../../../src/services/familia/capacidade.service');

const GRUPO = '120363000000000101@g.us';
const OUTRO_GRUPO = '120363000000000202@g.us';
const PN_A = '5511999999991@s.whatsapp.net';
const LID_A = '123456789012345@lid';
const PN_B = '5511999999992@s.whatsapp.net';
const PN_C = '5511999999993@s.whatsapp.net';

function criarIdentidadeFake() {
  const normalizarListaJids = valores => {
    const lista = Array.isArray(valores) ? valores : [valores];
    return [...new Set(lista.filter(value =>
      typeof value === 'string' && /@(s\.whatsapp\.net|lid)$/u.test(value)
    ))];
  };

  return {
    normalizarListaJids,
    identidadesSeSobrepoem: (idsA, idsB) => {
      const a = new Set(normalizarListaJids(idsA));
      return normalizarListaJids(idsB).some(id => a.has(id));
    },
  };
}

function esperar(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

test('aliases PN/LID já resolvidos recebem a mesma chave de capacidade do núcleo', async () => {
  const identidade = criarIdentidadeFake();
  const service = criarCapacidadeService({ identidade });

  const porPn = await service.resolverChaveNucleo({
    idGrupo: GRUPO,
    identidadesA: [PN_A, LID_A],
    identidadesB: [PN_B],
  });
  const porLid = await service.resolverChaveNucleo({
    idGrupo: GRUPO,
    identidadesA: [LID_A, PN_A],
    identidadesB: [PN_B],
  });

  assert.equal(porPn.chave, porLid.chave);
  assert.deepEqual(porPn.identidadesA, porLid.identidadesA);
});

test('operações simultâneas sobre o mesmo núcleo são serializadas mesmo com PN/LID diferentes', async () => {
  const identidade = criarIdentidadeFake();
  const service = criarCapacidadeService({ identidade });

  let activas = 0;
  let pico = 0;
  const ordem = [];

  const executar = (identidadesA, nome) => service.executarComNucleo({
    idGrupo: GRUPO,
    identidadesA,
    identidadesB: [PN_B],
    operacao: async nucleo => {
      activas++;
      pico = Math.max(pico, activas);
      ordem.push('início:' + nome);
      await esperar(8);
      ordem.push('fim:' + nome);
      activas--;
      return nucleo.chave;
    },
  });

  const [resultadoA, resultadoB] = await Promise.all([
    executar([PN_A, LID_A], 'PN'),
    executar([LID_A, PN_A], 'LID'),
  ]);

  assert.equal(resultadoA, resultadoB);
  assert.equal(pico, 1);
  assert.deepEqual(ordem.slice(0, 2), ['início:PN', 'fim:PN']);
  assert.deepEqual(ordem.slice(2), ['início:LID', 'fim:LID']);
});

test('núcleos diferentes podem executar em paralelo', async () => {
  const service = criarCapacidadeService({ identidade: criarIdentidadeFake() });
  let activas = 0;
  let pico = 0;

  const executar = (grupo, parceiro) => service.executarComNucleo({
    idGrupo: grupo,
    identidadesA: [PN_A, LID_A],
    identidadesB: [parceiro],
    operacao: async () => {
      activas++;
      pico = Math.max(pico, activas);
      await esperar(8);
      activas--;
    },
  });

  await Promise.all([
    executar(GRUPO, PN_B),
    executar(OUTRO_GRUPO, PN_B),
    executar(GRUPO, PN_C),
  ]);

  assert.equal(pico, 3);
});

test('a trava não aceita os dois lados do núcleo como a mesma identidade', async () => {
  const service = criarCapacidadeService({ identidade: criarIdentidadeFake() });
  let executou = false;

  await assert.rejects(
    service.executarComNucleo({
      idGrupo: GRUPO,
      identidadesA: [PN_A, LID_A],
      identidadesB: [LID_A, PN_A],
      operacao: async () => { executou = true; },
    }),
    error => error.code === 'PAR_FAMILIAR_INVALIDO'
  );

  assert.equal(executou, false);
});

test('a operação protegida exige grupo, participantes e callback válidos', async () => {
  const service = criarCapacidadeService({ identidade: criarIdentidadeFake() });

  await assert.rejects(
    service.executarComNucleo({
      idGrupo: 'privado@s.whatsapp.net',
      identidadesA: [PN_A, LID_A],
      identidadesB: [PN_B],
      operacao: async () => {},
    }),
    error => error.code === 'GRUPO_INVALIDO'
  );

  await assert.rejects(
    service.executarComNucleo({
      idGrupo: GRUPO,
      identidadesA: [PN_A, LID_A],
      identidadesB: [PN_B],
    }),
    /precisa ser uma função/u
  );
});
