'use strict';

const FilhoPadrao = require('../../models/Filho');
const {
  criarFiltroFilhosDoCasal,
  criarFiltroFilhosDoResponsavel,
  normalizarListaJids,
} = require('./filtros');

const ORDENACOES = Object.freeze({
  nascimento: Object.freeze({ nascidoEm: 1 }),
  adocao: Object.freeze({ adotadoEm: 1 }),
  criacao: Object.freeze({ createdAt: 1 }),
});

function garantirGrupo(idGrupo) {
  return typeof idGrupo === 'string' && idGrupo.endsWith('@g.us');
}

async function executarConsulta(query, { ordem, lean = false } = {}) {
  let consulta = query;
  if (ordem && ORDENACOES[ordem] && typeof consulta?.sort === 'function') {
    consulta = consulta.sort(ORDENACOES[ordem]);
  }
  if (lean && typeof consulta?.lean === 'function') {
    consulta = consulta.lean();
  }
  return consulta;
}

function criarFilhoRepository({ Filho = FilhoPadrao } = {}) {
  if (!Filho || typeof Filho.find !== 'function' ||
      typeof Filho.findOne !== 'function' ||
      typeof Filho.countDocuments !== 'function' ||
      typeof Filho.create !== 'function') {
    throw new TypeError('FilhoRepository precisa de um model Filho válido.');
  }

  async function listarPorResponsavel({
    idGrupo,
    identidades,
    ordem = 'nascimento',
    lean = false,
  } = {}) {
    if (!garantirGrupo(idGrupo)) return [];
    const filtro = criarFiltroFilhosDoResponsavel(idGrupo, identidades);
    if (filtro._id === null) return [];
    return executarConsulta(Filho.find(filtro), { ordem, lean });
  }

  async function listarPorCasal({
    idGrupo,
    identidadesA,
    identidadesB,
    ordem = 'nascimento',
    lean = false,
  } = {}) {
    if (!garantirGrupo(idGrupo)) return [];
    const filtro = criarFiltroFilhosDoCasal(idGrupo, identidadesA, identidadesB);
    if (filtro._id === null) return [];
    return executarConsulta(Filho.find(filtro), { ordem, lean });
  }

  async function contarPorCasal({ idGrupo, identidadesA, identidadesB } = {}) {
    if (!garantirGrupo(idGrupo)) return 0;
    const filtro = criarFiltroFilhosDoCasal(idGrupo, identidadesA, identidadesB);
    if (filtro._id === null) return 0;
    return Filho.countDocuments(filtro);
  }

  async function buscarPrimeiroDoentePorResponsavel({
    idGrupo,
    identidades,
    lean = false,
  } = {}) {
    if (!garantirGrupo(idGrupo)) return null;
    const filtro = criarFiltroFilhosDoResponsavel(idGrupo, identidades);
    if (filtro._id === null) return null;
    return executarConsulta(
      Filho.findOne({ ...filtro, doente: true }),
      { lean }
    );
  }

  async function renomearPorResponsavel({
    idGrupo,
    filhoId,
    identidades,
    nome,
  } = {}) {
    if (!garantirGrupo(idGrupo) || !filhoId || typeof nome !== 'string') return null;
    const filtroResponsavel = criarFiltroFilhosDoResponsavel(idGrupo, identidades);
    if (filtroResponsavel._id === null) return null;

    return Filho.findOneAndUpdate(
      {
        idGrupo,
        _id: filhoId,
        $or: filtroResponsavel.$or,
      },
      { $set: { nome } },
      { returnDocument: 'after', runValidators: true }
    );
  }

  async function aplicarCuidadoAtomico({
    idGrupo,
    filhoId,
    identidades,
    agora = new Date(),
    cooldownMs,
  } = {}) {
    if (!garantirGrupo(idGrupo) || !filhoId) return null;
    const filtroResponsavel = criarFiltroFilhosDoResponsavel(idGrupo, identidades);
    if (filtroResponsavel._id === null) return null;

    const instante = agora instanceof Date ? new Date(agora.getTime()) : new Date(agora);
    const duracao = Number(cooldownMs);
    if (!Number.isFinite(instante.getTime())) throw new TypeError('A data do cuidado precisa ser válida.');
    if (!Number.isFinite(duracao) || duracao <= 0) throw new TypeError('O cooldown do cuidado precisa ser positivo.');

    const limite = new Date(instante.getTime() - duracao);
    return Filho.findOneAndUpdate(
      {
        idGrupo,
        _id: filhoId,
        $and: [
          { $or: filtroResponsavel.$or },
          {
            $or: [
              { ultimoCuidado: null },
              { ultimoCuidado: { $lte: limite } },
            ],
          },
        ],
      },
      [{
        $set: {
          felicidade: {
            $min: [100, { $add: [{ $ifNull: ['$felicidade', 100] }, 20] }],
          },
          fome: {
            $min: [100, { $add: [{ $ifNull: ['$fome', 100] }, 25] }],
          },
          sono: {
            $min: [100, { $add: [{ $ifNull: ['$sono', 100] }, 20] }],
          },
          alegria: {
            $min: [100, { $add: [{ $ifNull: ['$alegria', 100] }, 20] }],
          },
          ultimoCuidado: instante,
        },
      }],
      { returnDocument: 'after', runValidators: true, updatePipeline: true }
    );
  }

  async function listarPorPessoaAdotada({
    idGrupo,
    identidades,
    ordem = 'adocao',
    lean = false,
  } = {}) {
    if (!garantirGrupo(idGrupo)) return [];
    const ids = normalizarListaJids(identidades);
    if (!ids.length) return [];
    return executarConsulta(
      Filho.find({ idGrupo, adotadoUsuarioId: { $in: ids } }),
      { ordem, lean }
    );
  }

  async function buscarPessoaAdotada({
    idGrupo,
    identidades,
    excluirSolicitacaoId = null,
    lean = true,
  } = {}) {
    if (!garantirGrupo(idGrupo)) return null;
    const ids = normalizarListaJids(identidades);
    if (!ids.length) return null;

    const filtro = {
      idGrupo,
      adotadoUsuarioId: { $in: ids },
    };
    if (excluirSolicitacaoId) {
      filtro.adocaoSolicitacaoId = { $ne: excluirSolicitacaoId };
    }
    return executarConsulta(Filho.findOne(filtro), { lean });
  }

  async function buscarPorId({ idGrupo, filhoId, lean = false } = {}) {
    if (!garantirGrupo(idGrupo) || !filhoId) return null;
    return executarConsulta(
      Filho.findOne({ idGrupo, _id: filhoId }),
      { lean }
    );
  }

  async function buscarPorSolicitacao({
    idGrupo,
    solicitacaoId,
    lean = false,
  } = {}) {
    if (!garantirGrupo(idGrupo) || !solicitacaoId) return null;
    return executarConsulta(
      Filho.findOne({ idGrupo, adocaoSolicitacaoId: solicitacaoId }),
      { lean }
    );
  }

  async function listarTodosParaCicloVida({ lean = false } = {}) {
    return executarConsulta(Filho.find({}), { lean });
  }

  async function removerVinculosAdotivosDaPessoa({
    idGrupo,
    identidades,
  } = {}) {
    if (!garantirGrupo(idGrupo)) {
      return { filhos: [], quantidadeRemovida: 0 };
    }
    const ids = normalizarListaJids(identidades);
    if (!ids.length) return { filhos: [], quantidadeRemovida: 0 };
    if (typeof Filho.deleteMany !== 'function') {
      throw new TypeError('O model Filho precisa suportar remoção de vínculos adoptivos.');
    }

    const filtro = {
      idGrupo,
      adotado: true,
      adotadoUsuarioId: { $in: ids },
    };
    const filhos = await executarConsulta(Filho.find(filtro), { lean: true });
    const resultado = await Filho.deleteMany(filtro);

    return {
      filhos: Array.isArray(filhos) ? filhos : [],
      quantidadeRemovida: Number(resultado?.deletedCount || 0),
    };
  }

  async function criar(dados) {
    if (!dados || !garantirGrupo(dados.idGrupo)) {
      throw new TypeError('A criação de Filho exige um idGrupo válido.');
    }
    return Filho.create(dados);
  }

  return Object.freeze({
    listarPorResponsavel,
    listarPorCasal,
    contarPorCasal,
    buscarPrimeiroDoentePorResponsavel,
    renomearPorResponsavel,
    aplicarCuidadoAtomico,
    listarPorPessoaAdotada,
    buscarPessoaAdotada,
    buscarPorId,
    buscarPorSolicitacao,
    listarTodosParaCicloVida,
    removerVinculosAdotivosDaPessoa,
    criar,
  });
}

module.exports = {
  ORDENACOES,
  criarFilhoRepository,
};
