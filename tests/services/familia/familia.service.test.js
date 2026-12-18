'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { criarFamiliaService } = require('../../../src/services/familia').familia;

const GRUPO = '120363000000000101@g.us';
const A = '5511999999991@s.whatsapp.net';
const A_LID = '123456789012345@lid';
const B = '5511999999992@s.whatsapp.net';
const C = '5511999999993@s.whatsapp.net';
const D = '5511999999994@s.whatsapp.net';

function criarIdentidadeFake({ aliases = {} } = {}) {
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
    resolverIdentidadesJid: async ids => {
      const principal = normalizarListaJids(ids)[0];
      return normalizarListaJids(aliases[principal] || [principal]);
    },
    resolverIdentidadesRemetente: async () => [A, A_LID],
  };
}

function criarRepositorioFake({
  filhosResponsavel = [],
  filhosCasalAtual = [],
  familiasAdotivas = [],
  irmaosAdotivos = [],
} = {}) {
  const chamadas = {
    responsavel: [],
    casal: [],
    adotada: [],
  };

  return {
    chamadas,
    async listarPorResponsavel(args) {
      chamadas.responsavel.push(args);
      return filhosResponsavel;
    },
    async listarPorCasal(args) {
      chamadas.casal.push(args);
      if (args.identidadesA?.includes(A) && args.identidadesB?.includes(B)) {
        return filhosCasalAtual;
      }
      return irmaosAdotivos;
    },
    async listarPorPessoaAdotada(args) {
      chamadas.adotada.push(args);
      return familiasAdotivas;
    },
  };
}

function criarFilho(id, jidA, jidB, overrides = {}) {
  return {
    _id: id,
    idGrupo: GRUPO,
    jidA,
    jidB,
    nome: id,
    nascidoEm: new Date('2026-01-01T00:00:00.000Z'),
    adotado: false,
    ...overrides,
  };
}

test('FamiliaService reúne filhos do responsável, do casal atual e irmãos adoptivos sem duplicar', async () => {
  const filhoBiologico = criarFilho('biologico-1', A, B);
  const filhoAdotado = criarFilho('adotado-real', C, D, {
    adotado: true,
    adotadoUsuarioId: A,
  });
  const irmaoAdotivo = criarFilho('irmao-adotivo', C, D, { adotado: true });

  const repository = criarRepositorioFake({
    filhosResponsavel: [filhoBiologico],
    filhosCasalAtual: [filhoBiologico],
    familiasAdotivas: [filhoAdotado],
    irmaosAdotivos: [filhoAdotado, irmaoAdotivo],
  });
  const chamadasRelacionamento = [];

  const service = criarFamiliaService({
    filhoRepository: repository,
    identidade: criarIdentidadeFake(),
    findRelByJid: async (...args) => {
      chamadasRelacionamento.push(args);
      return {
        key: GRUPO + '|' + A + '|' + B,
        rel: { idGrupo: GRUPO, jidA: A, jidB: B, tipo: 'namoro' },
      };
    },
  });

  const visao = await service.obterVisaoDoParticipante({
    idGrupo: GRUPO,
    msg: { key: { participant: A } },
    relacionamentos: new Map(),
  });

  assert.deepEqual(visao.identidadesParticipante, [A, A_LID]);
  assert.equal(visao.casalAtual.jidA, A);
  assert.equal(visao.casalAtual.jidB, B);
  assert.equal(visao.casalAtual.tipo, 'namoro');
  assert.deepEqual(
    visao.filhos.map(filho => filho._id).sort(),
    ['biologico-1', 'adotado-real', 'irmao-adotivo'].sort()
  );
  assert.equal(visao.nucleos.length, 2);

  const nucleoAtual = visao.nucleos.find(nucleo =>
    [nucleo.jidA, nucleo.jidB].includes(A)
  );
  assert.equal(nucleoAtual.relacionamentoAtual, true);
  assert.equal(nucleoAtual.possuiFilhos, true);

  const nucleoAdotivo = visao.nucleos.find(nucleo =>
    [nucleo.jidA, nucleo.jidB].includes(C)
  );
  assert.equal(nucleoAdotivo.familiaAdotiva, true);
  assert.equal(nucleoAdotivo.possuiFilhos, true);

  assert.equal(chamadasRelacionamento.length, 1);
  assert.equal(chamadasRelacionamento[0][0], GRUPO);
  assert.equal(chamadasRelacionamento[0][1], A);
  assert.deepEqual(chamadasRelacionamento[0][3], [A_LID]);
  assert.equal(repository.chamadas.casal.length, 2);
});

test('FamiliaService funciona sem casal actual e conserva filhos de relações anteriores', async () => {
  const filhoAnterior = criarFilho('filho-anterior', A, C);
  const repository = criarRepositorioFake({
    filhosResponsavel: [filhoAnterior],
  });
  const service = criarFamiliaService({
    filhoRepository: repository,
    identidade: criarIdentidadeFake(),
    findRelByJid: async () => null,
  });

  const visao = await service.obterVisaoDoParticipante({
    idGrupo: GRUPO,
    msg: { key: { participant: A } },
    relacionamentos: new Map(),
  });

  assert.equal(visao.casalAtual, null);
  assert.deepEqual(visao.filhos.map(filho => filho._id), ['filho-anterior']);
  assert.equal(visao.nucleos.length, 1);
  assert.equal(visao.nucleos[0].relacionamentoAtual, false);
  assert.equal(visao.nucleos[0].possuiFilhos, true);
  assert.equal(repository.chamadas.casal.length, 0);
});

test('FamiliaService não consulta repositórios quando a identidade do participante falta', async () => {
  const repository = criarRepositorioFake();
  const identidade = criarIdentidadeFake();
  identidade.resolverIdentidadesRemetente = async () => [];

  const service = criarFamiliaService({
    filhoRepository: repository,
    identidade,
    findRelByJid: async () => {
      throw new Error('não deveria consultar relacionamento');
    },
  });

  const visao = await service.obterVisaoDoParticipante({
    idGrupo: GRUPO,
    msg: {},
    relacionamentos: new Map(),
  });

  assert.deepEqual(visao.filhos, []);
  assert.deepEqual(visao.nucleos, []);
  assert.equal(repository.chamadas.responsavel.length, 0);
  assert.equal(repository.chamadas.adotada.length, 0);
});

test('FamiliaService rejeita grupo inválido antes de consultar qualquer dependência', async () => {
  const repository = criarRepositorioFake();
  const service = criarFamiliaService({
    filhoRepository: repository,
    identidade: criarIdentidadeFake(),
    findRelByJid: async () => null,
  });

  await assert.rejects(
    service.obterVisaoDoParticipante({
      idGrupo: A,
      msg: { key: { participant: A } },
      relacionamentos: new Map(),
    }),
    /idGrupo válido/u
  );
  assert.equal(repository.chamadas.responsavel.length, 0);
});

test('FamiliaService exige o lookup central de relacionamentos por injeção', () => {
  assert.throws(() => criarFamiliaService({
    filhoRepository: criarRepositorioFake(),
    identidade: criarIdentidadeFake(),
  }), /findRelByJid/u);
});

test('FamiliaService agrupa núcleos com JIDs PN/LID equivalentes e consulta irmãos uma única vez', async () => {
  const C_LID = '123456789012347@lid';
  const filhoAdotadoPN = criarFilho('adotado-pn', C, D, {
    adotado: true,
    adotadoUsuarioId: A,
  });
  const filhoAdotadoLID = criarFilho('adotado-lid', C_LID, D, {
    adotado: true,
    adotadoUsuarioId: A_LID,
  });
  const irmao = criarFilho('irmao', C, D, { adotado: true });

  const repository = criarRepositorioFake({
    familiasAdotivas: [filhoAdotadoPN, filhoAdotadoLID],
    irmaosAdotivos: [filhoAdotadoPN, filhoAdotadoLID, irmao],
  });
  const identidade = criarIdentidadeFake({
    aliases: {
      [C]: [C, C_LID],
      [C_LID]: [C_LID, C],
      [D]: [D],
    },
  });
  const service = criarFamiliaService({
    filhoRepository: repository,
    identidade,
    findRelByJid: async () => null,
  });

  const visao = await service.obterVisaoDoParticipante({
    idGrupo: GRUPO,
    msg: { key: { participant: A } },
    relacionamentos: new Map(),
  });

  assert.equal(repository.chamadas.casal.length, 1);
  assert.deepEqual(
    repository.chamadas.casal[0].identidadesA.slice().sort(),
    [C, C_LID].sort()
  );
  assert.deepEqual(repository.chamadas.casal[0].identidadesB, [D]);
  assert.equal(visao.nucleos.length, 1);
  assert.equal(visao.nucleos[0].familiaAdotiva, true);
  assert.equal(visao.nucleos[0].possuiFilhos, true);
  assert.equal(visao.filhos.length, 3);
});

test('FamiliaService rejeita um relacionamento cujos dois lados resolvem para a mesma identidade', async () => {
  const aliasCompartilhado = '123456789012399@lid';
  const repository = criarRepositorioFake();
  const identidade = criarIdentidadeFake({
    aliases: {
      [A]: [A, aliasCompartilhado],
      [B]: [B, aliasCompartilhado],
    },
  });
  const service = criarFamiliaService({
    filhoRepository: repository,
    identidade,
    findRelByJid: async () => ({
      key: GRUPO + '|' + A + '|' + B,
      rel: { idGrupo: GRUPO, jidA: A, jidB: B, tipo: 'namoro' },
    }),
  });

  const visao = await service.obterVisaoDoParticipante({
    idGrupo: GRUPO,
    msg: { key: { participant: A } },
    relacionamentos: new Map(),
  });

  assert.equal(visao.casalAtual, null);
  assert.equal(repository.chamadas.casal.length, 0);
});

test('FamiliaService não omite silenciosamente o relacionamento quando o estado do grupo falta', async () => {
  const repository = criarRepositorioFake();
  const service = criarFamiliaService({
    filhoRepository: repository,
    identidade: criarIdentidadeFake(),
    findRelByJid: async () => null,
  });

  await assert.rejects(
    service.obterVisaoDoParticipante({
      idGrupo: GRUPO,
      msg: { key: { participant: A } },
    }),
    /estado actual de relacionamentos/u
  );

  assert.equal(repository.chamadas.responsavel.length, 0);
  assert.equal(repository.chamadas.adotada.length, 0);
});

test('FamiliaService expõe o mesmo resolvedor de casal para reutilização no nascimento', async () => {
  const service = criarFamiliaService({
    filhoRepository: criarRepositorioFake(),
    identidade: criarIdentidadeFake(),
    findRelByJid: async () => ({
      key: GRUPO + '|' + A + '|' + B,
      rel: { idGrupo: GRUPO, jidA: A, jidB: B, tipo: 'casamento' },
    }),
  });

  const contexto = await service.resolverCasalAtual({
    idGrupo: GRUPO,
    msg: { key: { participant: A } },
    relacionamentos: new Map(),
  });

  assert.deepEqual(contexto.identidadesParticipante, [A, A_LID]);
  assert.equal(contexto.casalAtual.jidA, A);
  assert.equal(contexto.casalAtual.jidB, B);
  assert.equal(contexto.casalAtual.tipo, 'casamento');
});
