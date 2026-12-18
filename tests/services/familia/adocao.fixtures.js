'use strict';

const {
  criarAdocaoService,
} = require('../../../src/services/familia').adocao;
const {
  criarCapacidadeService,
} = require('../../../src/services/familia').capacidade;

const GRUPO = '120363000000000101@g.us';
const PN_A = '5511999999991@s.whatsapp.net';
const LID_A = '123456789012345@lid';
const PN_B = '5511999999992@s.whatsapp.net';
const PN_C = '5511999999993@s.whatsapp.net';
const PN_D = '5511999999994@s.whatsapp.net';
const PN_E = '5511999999995@s.whatsapp.net';
const AGORA = new Date('2026-12-18T16:00:00.000Z');

function criarIdentidade() {
  const aliases = {
    [PN_A]: [PN_A, LID_A],
    [LID_A]: [LID_A, PN_A],
  };
  const normalizarListaJids = valores => {
    const lista = Array.isArray(valores) ? valores : [valores];
    return [...new Set(lista.filter(value =>
      typeof value === 'string' && /@(s\.whatsapp\.net|lid)$/u.test(value)
    ).map(value => value.trim().toLowerCase()))];
  };

  return {
    normalizarListaJids,
    async resolverIdentidadesJid(valores) {
      const inicial = normalizarListaJids(valores);
      const principal = inicial[0];
      return normalizarListaJids(aliases[principal] || inicial);
    },
    async resolverIdentidadesRemetente(msg) {
      const jid = msg?.key?.participant || msg?.key?.remoteJid;
      const alternativos = Array.isArray(msg?.alternateJids) ? msg.alternateJids : [];
      return this.resolverIdentidadesJid([jid, ...alternativos]);
    },
    identidadesSeSobrepoem(idsA, idsB) {
      const conjunto = new Set(normalizarListaJids(idsA));
      return normalizarListaJids(idsB).some(id => conjunto.has(id));
    },
  };
}

function criarFamiliaService(identidade, { casalAtivo = true } = {}) {
  return {
    identidade,
    async resolverCasalAtual({ msg }) {
      const remetente = msg?.key?.participant || msg?.key?.remoteJid;
      const identidadesParticipante = await identidade.resolverIdentidadesJid([remetente]);
      if (!casalAtivo) return { identidadesParticipante, casalAtual: null };
      return {
        identidadesParticipante,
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
}

function criarGrupoContext(identidade, participantes = [PN_A, PN_B, PN_C]) {
  const grupos = new Set(participantes);
  return {
    async estaNoGrupo(jid) {
      const aliases = await identidade.resolverIdentidadesJid([jid]);
      const membros = await Promise.all(
        [...grupos].map(membro => identidade.resolverIdentidadesJid([membro]))
      );
      return membros.some(idsMembro =>
        identidade.identidadesSeSobrepoem(aliases, idsMembro)
      );
    },
    async resolverJidMencao(jid) {
      const aliases = await identidade.resolverIdentidadesJid([jid]);
      const membro = [...grupos].find(item => identidade.identidadesSeSobrepoem(
        aliases,
        [item]
      ));
      return membro || null;
    },
  };
}

function combinarRestricao(valor, restricao) {
  if (restricao && typeof restricao === 'object' && !(restricao instanceof Date)) {
    if (Object.hasOwn(restricao, '$gt')) return valor != null && new Date(valor) > new Date(restricao.$gt);
    if (Object.hasOwn(restricao, '$lte')) return valor != null && new Date(valor) <= new Date(restricao.$lte);
    if (Object.hasOwn(restricao, '$ne')) return String(valor) !== String(restricao.$ne);
    return false;
  }
  if (restricao === null) return valor == null;
  return String(valor) === String(restricao);
}

function criarAdocaoRepository() {
  const pedidos = [];
  let proximoId = 1;

  return {
    pedidos,
    async criar(dados) {
      if (pedidos.some(pedido =>
        pedido.codigo === dados.codigo ||
        (pedido.idGrupo === dados.idGrupo &&
          pedido.chaveCasal === dados.chaveCasal &&
          ['pendente', 'processando'].includes(pedido.status))
      )) {
        throw Object.assign(new Error('duplicate key'), { code: 11000 });
      }
      const pedido = {
        _id: 'pedido-' + proximoId++,
        createdAt: new Date(AGORA),
        ...dados,
      };
      pedidos.push(pedido);
      return pedido;
    },
    async buscarPedidoAtivoDoCasal({
      idGrupo,
      chaveCasal,
      identidadesA = [],
      identidadesB = [],
    }) {
      const parEncontrado = pedido => {
        const direto = identidadesA.includes(pedido.solicitanteId) &&
          identidadesB.includes(pedido.parceiroId);
        const invertido = identidadesB.includes(pedido.solicitanteId) &&
          identidadesA.includes(pedido.parceiroId);
        return direto || invertido;
      };
      return pedidos.find(pedido =>
        pedido.idGrupo === idGrupo &&
        (pedido.chaveCasal === chaveCasal || parEncontrado(pedido)) &&
        ['pendente', 'processando'].includes(pedido.status)
      ) || null;
    },
    async buscarPorId({ idGrupo, pedidoId }) {
      return pedidos.find(pedido =>
        pedido.idGrupo === idGrupo && pedido._id === pedidoId
      ) || null;
    },
    async listarConsentimentosPendentes({ idGrupo, identidades }) {
      return pedidos.filter(pedido =>
        pedido.idGrupo === idGrupo &&
        pedido.status === 'processando' &&
        pedido.aguardandoAdotado === true &&
        identidades.includes(pedido.adotadoUsuarioId)
      ).sort((a, b) => a.createdAt - b.createdAt);
    },
    async atualizarEstadoCondicional({
      idGrupo,
      pedidoId,
      estadoEsperado,
      estadoNovo,
      restricoes = {},
      campos = {},
    }) {
      const pedido = pedidos.find(item =>
        item.idGrupo === idGrupo &&
        item._id === pedidoId &&
        item.status === estadoEsperado
      );
      if (!pedido) return null;
      for (const [campo, restricao] of Object.entries(restricoes)) {
        if (!combinarRestricao(pedido[campo], restricao)) return null;
      }
      Object.assign(pedido, campos, { status: estadoNovo });
      return pedido;
    },
  };
}

function criarFilhoRepository({ totalInicial = 0 } = {}) {
  const filhos = [];
  const chamadas = { contar: [], criar: [] };

  return {
    filhos,
    chamadas,
    async contarPorCasal({ idGrupo, identidadesA, identidadesB }) {
      chamadas.contar.push({ idGrupo, identidadesA, identidadesB });
      const adicionais = filhos.filter(filho =>
        filho.idGrupo === idGrupo &&
        (
          (identidadesA.includes(filho.jidA) && identidadesB.includes(filho.jidB)) ||
          (identidadesA.includes(filho.jidB) && identidadesB.includes(filho.jidA))
        )
      ).length;
      return totalInicial + adicionais;
    },
    async buscarPorSolicitacao({ idGrupo, solicitacaoId }) {
      return filhos.find(filho =>
        filho.idGrupo === idGrupo &&
        String(filho.adocaoSolicitacaoId) === String(solicitacaoId)
      ) || null;
    },
    async buscarPessoaAdotada({
      idGrupo,
      identidades,
      excluirSolicitacaoId = null,
    }) {
      return filhos.find(filho =>
        filho.idGrupo === idGrupo &&
        identidades.includes(filho.adotadoUsuarioId) &&
        String(filho.adocaoSolicitacaoId) !== String(excluirSolicitacaoId)
      ) || null;
    },
    async criar(dados) {
      chamadas.criar.push(dados);
      if (filhos.some(filho =>
        String(filho.adocaoSolicitacaoId) === String(dados.adocaoSolicitacaoId) ||
        (dados.adotadoUsuarioId &&
          filho.idGrupo === dados.idGrupo &&
          filho.adotadoUsuarioId === dados.adotadoUsuarioId)
      )) {
        throw Object.assign(new Error('duplicate key'), { code: 11000 });
      }
      const filho = { _id: 'filho-' + (filhos.length + 1), ...dados };
      filhos.push(filho);
      return filho;
    },
  };
}

function criarService({
  identidade = criarIdentidade(),
  familiaService = null,
  adocaoRepository = null,
  filhoRepository = null,
  capacidadeService = null,
  participantes = [PN_A, PN_B, PN_C],
  now = () => new Date(AGORA),
  random = () => 0.1,
  codigoInicial = 1,
  modoRepublicaAtivo,
  registrarLicencasAdocao,
} = {}) {
  const familia = familiaService || criarFamiliaService(identidade);
  const adocoes = adocaoRepository || criarAdocaoRepository();
  const filhos = filhoRepository || criarFilhoRepository();
  const grupo = criarGrupoContext(identidade, participantes);
  const capacidade = capacidadeService || criarCapacidadeService({ identidade });
  let codigo = codigoInicial;

  const service = criarAdocaoService({
    familiaService: familia,
    identidade,
    adocaoRepository: adocoes,
    filhoRepository: filhos,
    capacidadeService: capacidade,
    now,
    random,
    gerarCodigo: () => 'ADOC' + String(codigo++).padStart(4, '0'),
    modoRepublicaAtivo,
    registrarLicencasAdocao,
  });

  return {
    service,
    identidade,
    familiaService: familia,
    adocaoRepository: adocoes,
    filhoRepository: filhos,
    capacidadeService: capacidade,
    grupoContext: grupo,
  };
}

module.exports = {
  GRUPO,
  PN_A,
  LID_A,
  PN_B,
  PN_C,
  PN_D,
  PN_E,
  AGORA,
  criarIdentidade,
  criarFamiliaService,
  criarGrupoContext,
  criarAdocaoRepository,
  criarFilhoRepository,
  criarService,
};
