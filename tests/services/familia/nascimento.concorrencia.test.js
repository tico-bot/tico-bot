'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  GRUPO,
  PN_A,
  LID_A,
  PN_B,
  criarFamiliaFake,
  criarUsuarioRepository,
  criarFilhoRepository,
  criarService,
  criarCapacidadeService,
} = require('./nascimento.fixtures');
const { criarNascimentoService } = require('../../../src/services/familia').nascimento;

test('duas tentativas simultâneas dos dois responsáveis não ultrapassam três filhos', async () => {
  const usuarioRepository = criarUsuarioRepository();
  const filhoRepository = criarFilhoRepository({ total: 2, atrasoCriacao: 10 });
  const familiaBase = criarFamiliaFake();
  const capacidadeService = criarCapacidadeService({ identidade: familiaBase.identidade });

  const familiaA = {
    identidade: familiaBase.identidade,
    async resolverCasalAtual() {
      return {
        identidadesParticipante: [PN_A, LID_A],
        casalAtual: {
          jidA: PN_A,
          jidB: PN_B,
          identidadesA: [PN_A, LID_A],
          identidadesB: [PN_B],
          tipo: 'casamento',
        },
      };
    },
  };
  const familiaB = {
    identidade: familiaBase.identidade,
    async resolverCasalAtual() {
      return {
        identidadesParticipante: [PN_B],
        casalAtual: {
          jidA: PN_A,
          jidB: PN_B,
          identidadesA: [PN_A, LID_A],
          identidadesB: [PN_B],
          tipo: 'casamento',
        },
      };
    },
  };

  const sequencias = new Map([
    [PN_A, [0.1, 0.1, 0, 0]],
    [PN_B, [0.1, 0.1, 0, 0]],
  ]);
  const serviceA = criarService({
    familia: familiaA,
    usuarioRepository,
    filhoRepository,
    capacidadeService,
    random: () => sequencias.get(PN_A).shift(),
  });
  const serviceB = criarService({
    familia: familiaB,
    usuarioRepository,
    filhoRepository,
    capacidadeService,
    random: () => sequencias.get(PN_B).shift(),
  });

  const resultados = await Promise.all([
    serviceA.tentarNascimento({
      idGrupo: GRUPO,
      msg: { key: { participant: PN_A } },
      relacionamentos: new Map(),
    }),
    serviceB.tentarNascimento({
      idGrupo: GRUPO,
      msg: { key: { participant: PN_B } },
      relacionamentos: new Map(),
    }),
  ]);

  assert.equal(resultados.filter(item => item.status === 'nascido').length, 1);
  assert.equal(resultados.filter(item => item.status === 'limite_atingido').length, 1);
  assert.equal(filhoRepository.filhos.length, 1);
  assert.equal(await filhoRepository.contarPorCasal({
    idGrupo: GRUPO,
    identidadesA: [PN_A, LID_A],
    identidadesB: [PN_B],
  }), 3);
});

test('grupo inválido, data inválida e valores aleatórios fora do intervalo são rejeitados', async () => {
  const service = criarService();

  await assert.rejects(
    service.tentarNascimento({
      idGrupo: 'privado@s.whatsapp.net',
      msg: { key: { participant: PN_A } },
      relacionamentos: new Map(),
    }),
    error => error.code === 'GRUPO_INVALIDO'
  );

  const familiaDataInvalida = criarFamiliaFake();
  const serviceDataInvalida = criarNascimentoService({
    familiaService: familiaDataInvalida,
    identidade: familiaDataInvalida.identidade,
    now: () => new Date('data inválida'),
    random: () => 0,
  });
  await assert.rejects(
    serviceDataInvalida.tentarNascimento({
      idGrupo: GRUPO,
      msg: { key: { participant: PN_A } },
      relacionamentos: new Map(),
    }),
    /now precisa ser uma data válida/u
  );

  const serviceRandomInvalido = criarService({
    random: () => 2,
  });
  await assert.rejects(
    serviceRandomInvalido.tentarNascimento({
      idGrupo: GRUPO,
      msg: { key: { participant: PN_A } },
      relacionamentos: new Map(),
    }),
    /gerador aleatório/u
  );
});
