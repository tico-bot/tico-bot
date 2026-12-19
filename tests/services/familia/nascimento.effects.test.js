'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  GRUPO,
  PN_A,
  LID_A,
  PN_B,
  AGORA,
  criarIdentidade,
  criarUsuarioRepository,
  criarFilhoRepository,
  criarService,
  criarCapacidadeService,
} = require('./nascimento.fixtures');

test('licenças parentais são processadas depois da persistência do nascimento', async () => {
  const ordem = [];
  const usuarioRepository = criarUsuarioRepository();
  const filhoRepository = criarFilhoRepository();
  const criarOriginal = filhoRepository.criar;
  filhoRepository.criar = async dados => {
    ordem.push('criar');
    return criarOriginal(dados);
  };

  const service = criarService({
    usuarioRepository,
    filhoRepository,
    random: () => 0,
    modoRepublicaAtivo: async () => {
      ordem.push('modo');
      return true;
    },
    registrarLicencasNascimento: async () => {
      ordem.push('licenca');
      return [{ usuarioId: PN_A, tipo: 'parental' }];
    },
  });

  const resultado = await service.tentarNascimento({
    idGrupo: GRUPO,
    msg: { key: { participant: PN_A } },
    relacionamentos: new Map(),
  });

  assert.equal(resultado.status, 'nascido');
  assert.equal(resultado.licencas.length, 1);
  assert.equal(resultado.licencasVerificadas, true);
  assert.equal(resultado.erroEfeitoSecundario, null);
  assert.deepEqual(ordem, ['criar', 'modo', 'licenca']);
});

test('falha de licença parental não desfaz nem oculta o nascimento confirmado', async () => {
  const filhoRepository = criarFilhoRepository();
  const service = criarService({
    filhoRepository,
    random: () => 0,
    modoRepublicaAtivo: async () => true,
    registrarLicencasNascimento: async () => {
      throw new Error('Fundo parental indisponível');
    },
  });

  const resultado = await service.tentarNascimento({
    idGrupo: GRUPO,
    msg: { key: { participant: PN_A } },
    relacionamentos: new Map(),
  });

  assert.equal(resultado.status, 'nascido');
  assert.equal(filhoRepository.filhos.length, 1);
  assert.equal(resultado.erroEfeitoSecundario.code, 'LICENCA_PARENTAL_FALHOU');
  assert.match(resultado.erroEfeitoSecundario.message, /Fundo parental indisponível/u);
});

test('efeito de licença demorado não mantém a trava de capacidade do núcleo', async () => {
  const identidade = criarIdentidade();
  const capacidadeService = criarCapacidadeService({ identidade });
  const usuarioRepository = criarUsuarioRepository();
  const filhoRepository = criarFilhoRepository();
  let sinalizarInicio;
  let liberarEfeito;
  const efeitoIniciado = new Promise(resolve => { sinalizarInicio = resolve; });
  const efeitoBloqueado = new Promise(resolve => { liberarEfeito = resolve; });

  const criarFamiliaDoAtor = ator => ({
    identidade,
    async resolverCasalAtual() {
      return {
        identidadesParticipante: ator === PN_A ? [PN_A, LID_A] : [PN_B],
        casalAtual: {
          jidA: PN_A,
          jidB: PN_B,
          identidadesA: [PN_A, LID_A],
          identidadesB: [PN_B],
          tipo: 'casamento',
        },
      };
    },
  });

  const dependenciasComuns = {
    usuarioRepository,
    filhoRepository,
    capacidadeService,
    random: () => 0,
    modoRepublicaAtivo: async () => true,
    registrarLicencasNascimento: async (idGrupo, idUsuario) => {
      if (idUsuario === PN_A) {
        sinalizarInicio();
        await efeitoBloqueado;
      }
      return [];
    },
  };

  const serviceA = criarService({
    ...dependenciasComuns,
    familia: criarFamiliaDoAtor(PN_A),
  });
  const serviceB = criarService({
    ...dependenciasComuns,
    familia: criarFamiliaDoAtor(PN_B),
  });

  const nascimentoA = serviceA.tentarNascimento({
    idGrupo: GRUPO,
    msg: { key: { participant: PN_A } },
    relacionamentos: new Map(),
  });
  await efeitoIniciado;

  const nascimentoB = await serviceB.tentarNascimento({
    idGrupo: GRUPO,
    msg: { key: { participant: PN_B } },
    relacionamentos: new Map(),
  });

  assert.equal(nascimentoB.status, 'nascido');
  assert.equal(filhoRepository.filhos.length, 2);

  liberarEfeito();
  const resultadoA = await nascimentoA;
  assert.equal(resultadoA.status, 'nascido');
  assert.equal(resultadoA.filho.nascidoEm.getTime(), AGORA.getTime());
});


test('nascimento funciona com a República desligada e não cria licença parental política', async () => {
  let tentouCriarLicenca = false;
  const filhoRepository = criarFilhoRepository();
  const service = criarService({
    filhoRepository,
    random: () => 0,
    modoRepublicaAtivo: async () => false,
    registrarLicencasNascimento: async () => {
      tentouCriarLicenca = true;
      throw new Error('A licença política não deveria ser chamada.');
    },
  });

  const resultado = await service.tentarNascimento({
    idGrupo: GRUPO,
    msg: { key: { participant: PN_A } },
    relacionamentos: new Map(),
  });

  assert.equal(resultado.status, 'nascido');
  assert.equal(filhoRepository.filhos.length, 1);
  assert.equal(resultado.licencasVerificadas, true);
  assert.deepEqual(resultado.licencas, []);
  assert.equal(resultado.erroEfeitoSecundario, null);
  assert.equal(tentouCriarLicenca, false);
});
