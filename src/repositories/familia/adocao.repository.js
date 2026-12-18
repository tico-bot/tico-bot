'use strict';

const AdocaoSolicitacaoPadrao = require('../../models/AdocaoSolicitacao');
const { normalizarListaJids } = require('./filtros');

const CAMPOS_TRANSICAO_PERMITIDOS = new Set([
  'aguardandoAdotado',
  'processamentoEm',
  'aceitaEm',
  'filhoId',
]);

const ESTADOS_ADOCAO = Object.freeze([
  'pendente',
  'processando',
  'aceita',
  'recusada',
  'cancelada',
  'expirada',
]);

function garantirGrupo(idGrupo) {
  return typeof idGrupo === 'string' && idGrupo.endsWith('@g.us');
}

async function executarConsulta(query, { ordem, lean = false } = {}) {
  let consulta = query;
  if (ordem && typeof consulta?.sort === 'function') {
    consulta = consulta.sort(ordem);
  }
  if (lean && typeof consulta?.lean === 'function') {
    consulta = consulta.lean();
  }
  return consulta;
}

function criarAdocaoRepository({ AdocaoSolicitacao = AdocaoSolicitacaoPadrao } = {}) {
  if (!AdocaoSolicitacao ||
      typeof AdocaoSolicitacao.find !== 'function' ||
      typeof AdocaoSolicitacao.findOne !== 'function' ||
      typeof AdocaoSolicitacao.findOneAndUpdate !== 'function' ||
      typeof AdocaoSolicitacao.create !== 'function') {
    throw new TypeError('AdocaoRepository precisa de um model AdocaoSolicitacao válido.');
  }

  async function listarConsentimentosPendentes({
    idGrupo,
    identidades,
    lean = true,
  } = {}) {
    if (!garantirGrupo(idGrupo)) return [];
    const identidadesNormalizadas = normalizarListaJids(identidades);
    if (!identidadesNormalizadas.length) return [];

    return executarConsulta(
      AdocaoSolicitacao.find({
        idGrupo,
        adotadoUsuarioId: { $in: identidadesNormalizadas },
        status: 'processando',
        aguardandoAdotado: true,
      }),
      { ordem: { createdAt: 1 }, lean }
    );
  }

  async function buscarPedidoAtivoDoCasal({
    idGrupo,
    chaveCasal,
    identidadesA,
    identidadesB,
    lean = false,
  } = {}) {
    if (!garantirGrupo(idGrupo)) return null;

    const idsA = normalizarListaJids(identidadesA);
    const idsB = normalizarListaJids(identidadesB);
    const alternativas = [];
    if (chaveCasal) alternativas.push({ chaveCasal });

    if (idsA.length && idsB.length) {
      alternativas.push(
        { solicitanteId: { $in: idsA }, parceiroId: { $in: idsB } },
        { solicitanteId: { $in: idsB }, parceiroId: { $in: idsA } }
      );
    }
    if (!alternativas.length) return null;

    return executarConsulta(
      AdocaoSolicitacao.findOne({
        idGrupo,
        status: { $in: ['pendente', 'processando'] },
        $or: alternativas,
      }),
      { lean }
    );
  }

  async function buscarPorId({ idGrupo, pedidoId, lean = false } = {}) {
    if (!garantirGrupo(idGrupo) || !pedidoId) return null;
    return executarConsulta(
      AdocaoSolicitacao.findOne({ idGrupo, _id: pedidoId }),
      { lean }
    );
  }

  async function criar(dados) {
    if (!dados || !garantirGrupo(dados.idGrupo)) {
      throw new TypeError('A criação de pedido exige um idGrupo válido.');
    }
    return AdocaoSolicitacao.create(dados);
  }

  async function atualizarEstadoCondicional({
    idGrupo,
    pedidoId,
    estadoEsperado,
    estadoNovo,
    restricoes = {},
    campos = {},
  } = {}) {
    if (!garantirGrupo(idGrupo) || !pedidoId) {
      throw new TypeError('A transição de adoção exige idGrupo e pedidoId.');
    }
    if (!ESTADOS_ADOCAO.includes(estadoEsperado) || !ESTADOS_ADOCAO.includes(estadoNovo)) {
      throw new TypeError('Estado de adoção inválido.');
    }

    const camposTransicao = {};
    for (const [campo, valor] of Object.entries(campos || {})) {
      if (!CAMPOS_TRANSICAO_PERMITIDOS.has(campo)) {
        throw new TypeError('Campo não permitido numa transição de adoção: ' + campo);
      }
      camposTransicao[campo] = valor;
    }

    const filtro = {
      ...restricoes,
      idGrupo,
      _id: pedidoId,
      status: estadoEsperado,
    };
    const atualizacao = {
      $set: {
        ...camposTransicao,
        status: estadoNovo,
      },
    };

    return AdocaoSolicitacao.findOneAndUpdate(
      filtro,
      atualizacao,
      { returnDocument: 'after', runValidators: true }
    );
  }

  return Object.freeze({
    listarConsentimentosPendentes,
    buscarPedidoAtivoDoCasal,
    buscarPorId,
    criar,
    atualizarEstadoCondicional,
  });
}

module.exports = {
  ESTADOS_ADOCAO,
  criarAdocaoRepository,
};
