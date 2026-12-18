'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { criarFamiliaService } = require('../../../src/services/familia').familia;
const { criarServicoIdentidade } = require('../../../src/services/familia/identidade');
const {
  criarContextoParticipantesGrupo,
} = require('../../../src/handlers/familia/grupo');

const GRUPO = '120363000000000101@g.us';
const PN_A = '5511999999991@s.whatsapp.net';
const LID_A = '123456789012345@lid';
const PN_B = '5511999999992@s.whatsapp.net';
const PN_C = '5511999999993@s.whatsapp.net';
const PN_FORA = '5511999999994@s.whatsapp.net';

function normalizarJid(valor) {
  return typeof valor === 'string' && /@(s\.whatsapp\.net|lid)$/u.test(valor)
    ? valor.trim().toLowerCase()
    : null;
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

test('a composição familiar e as menções usam a mesma identidade PN/LID e a metadata do grupo', async () => {
  const aliasMap = {
    [PN_A]: [PN_A, LID_A],
    [LID_A]: [LID_A, PN_A],
  };

  const identidade = criarServicoIdentidade({
    normalizarJidUsuario: normalizarJid,
    getSenderJid: msg => msg?.key?.participant || null,
    getAlternateSenderJids: () => [LID_A],
    resolveIdentityAliases: async ids => {
      const principal = normalizarJid(ids[0]);
      return aliasMap[principal] || ids;
    },
  });

  const filhos = [
    criarFilho('filho-biologico', PN_A, PN_B),
    criarFilho('filho-adotivo-real', PN_A, PN_B, {
      adotado: true,
      adotadoUsuarioId: PN_C,
    }),
  ];
  const repository = {
    async listarPorResponsavel() { return filhos; },
    async listarPorCasal() { return filhos; },
    async listarPorPessoaAdotada() { return []; },
  };

  const service = criarFamiliaService({
    filhoRepository: repository,
    identidade,
    findRelByJid: async (grupo, remetente, relacionamentos, aliases) => {
      assert.equal(grupo, GRUPO);
      assert.equal(remetente, PN_A);
      assert.deepEqual(aliases, [LID_A]);
      return {
        key: GRUPO + '|' + PN_A + '|' + PN_B,
        rel: {
          idGrupo: GRUPO,
          jidA: PN_A,
          jidB: PN_B,
          tipo: 'casamento',
        },
      };
    },
  });

  const visao = await service.obterVisaoDoParticipante({
    idGrupo: GRUPO,
    msg: { key: { participant: PN_A } },
    relacionamentos: new Map(),
  });

  assert.equal(visao.casalAtual.tipo, 'casamento');
  assert.equal(visao.nucleos.length, 1);
  assert.equal(visao.nucleos[0].relacionamentoAtual, true);
  assert.equal(visao.filhos.length, 2);

  const contexto = await criarContextoParticipantesGrupo(
    { groupMetadata: async () => ({ participants: [] }) },
    GRUPO,
    {
      getGroupMetadataCached: async (sock, group, forceRefresh) => {
        assert.equal(group, GRUPO);
        assert.equal(forceRefresh, true);
        return {
          participants: [
            { identidades: [PN_A, LID_A] },
            { identidades: [PN_B] },
            { identidades: [PN_C] },
          ],
        };
      },
      getParticipantJids: participant => participant.identidades,
      normalizarJidUsuario: normalizarJid,
      resolveIdentityAliases: async ids => {
        const principal = normalizarJid(ids[0]);
        return aliasMap[principal] || ids;
      },
    }
  );

  const [mencaoPai, mencaoMae, mencaoAdotado] = await Promise.all([
    contexto.resolverJidMencao(visao.nucleos[0].jidA),
    contexto.resolverJidMencao(visao.nucleos[0].jidB),
    contexto.resolverJidMencao(visao.filhos.find(filho => filho.adotadoUsuarioId)?.adotadoUsuarioId),
  ]);

  assert.equal(mencaoPai, PN_A);
  assert.equal(mencaoMae, PN_B);
  assert.equal(mencaoAdotado, PN_C);
  assert.equal(await contexto.resolverJidMencao(PN_FORA), null);
});
