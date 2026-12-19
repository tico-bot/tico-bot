'use strict';

const FilhoPadrao = require('../../models/Filho');
const CarteiraGrupoPadrao = require('../../models/CarteiraGrupo');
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

function criarFilhoRepository({ Filho = FilhoPadrao, CarteiraGrupo = CarteiraGrupoPadrao } = {}) {
  if (!Filho || typeof Filho.find !== 'function' ||
      typeof Filho.findOne !== 'function' ||
      typeof Filho.countDocuments !== 'function' ||
      typeof Filho.create !== 'function') {
    throw new TypeError('FilhoRepository precisa de um model Filho válido.');
  }
  if (!CarteiraGrupo || typeof CarteiraGrupo.findOneAndUpdate !== 'function' ||
      typeof CarteiraGrupo.updateOne !== 'function') {
    throw new TypeError('FilhoRepository precisa do model CarteiraGrupo para o inventário familiar.');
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

  async function aplicarAcaoFamiliaAtomico({
    idGrupo,
    filhoId,
    identidades,
    agora = new Date(),
    atributo,
    ganho,
    campoCooldown,
    cooldownMs,
  } = {}) {
    const camposPermitidos = Object.freeze({
      fome: 'ultimoAlimento',
      felicidade: 'ultimoCarinho',
      alegria: 'ultimaBrincadeira',
    });
    if (!garantirGrupo(idGrupo) || !filhoId ||
        camposPermitidos[atributo] !== campoCooldown) return null;
    const filtroResponsavel = criarFiltroFilhosDoResponsavel(idGrupo, identidades);
    if (filtroResponsavel._id === null) return null;

    const instante = agora instanceof Date ? new Date(agora.getTime()) : new Date(agora);
    const duracao = Number(cooldownMs);
    const quantidade = Number(ganho);
    if (!Number.isFinite(instante.getTime())) throw new TypeError('A data da ação precisa ser válida.');
    if (!Number.isFinite(duracao) || duracao <= 0) throw new TypeError('O cooldown da ação precisa ser positivo.');
    if (!Number.isFinite(quantidade) || quantidade <= 0) throw new TypeError('O ganho da ação precisa ser positivo.');

    const limite = new Date(instante.getTime() - duracao);
    return Filho.findOneAndUpdate(
      {
        idGrupo,
        _id: filhoId,
        [atributo]: { $lt: 100 },
        $and: [
          { $or: filtroResponsavel.$or },
          {
            $or: [
              { [campoCooldown]: null },
              { [campoCooldown]: { $lte: limite } },
            ],
          },
        ],
      },
      [{
        $set: {
          [atributo]: {
            $min: [100, { $add: [{ $ifNull: ['$' + atributo, 100] }, quantidade] }],
          },
          [campoCooldown]: instante,
        },
      }],
      { returnDocument: 'after', runValidators: true, updatePipeline: true }
    );
  }

  async function iniciarDescansoAtomico({
    idGrupo,
    filhoId,
    identidades,
    agora = new Date(),
    descansoAte,
    cooldownMs,
  } = {}) {
    if (!garantirGrupo(idGrupo) || !filhoId) return null;
    const filtroResponsavel = criarFiltroFilhosDoResponsavel(idGrupo, identidades);
    if (filtroResponsavel._id === null) return null;

    const instante = agora instanceof Date ? new Date(agora.getTime()) : new Date(agora);
    const termino = descansoAte instanceof Date ? new Date(descansoAte.getTime()) : new Date(descansoAte);
    const duracao = Number(cooldownMs);
    if (!Number.isFinite(instante.getTime()) || !Number.isFinite(termino.getTime()) ||
        termino.getTime() <= instante.getTime()) {
      throw new TypeError('O período de descanso precisa conter datas válidas.');
    }
    if (!Number.isFinite(duracao) || duracao <= 0) {
      throw new TypeError('O cooldown do descanso precisa ser positivo.');
    }

    const limite = new Date(instante.getTime() - duracao);
    return Filho.findOneAndUpdate(
      {
        idGrupo,
        _id: filhoId,
        sono: { $lt: 100 },
        descansoAte: null,
        $and: [
          { $or: filtroResponsavel.$or },
          {
            $or: [
              { ultimoSono: null },
              { ultimoSono: { $lte: limite } },
            ],
          },
        ],
      },
      { $set: { descansoAte: termino, ultimoSono: instante } },
      { returnDocument: 'after', runValidators: true }
    );
  }

  async function concluirDescansoAtomico({
    idGrupo,
    filhoId,
    agora = new Date(),
    ganho = 40,
    perdaSono = 0,
  } = {}) {
    if (!garantirGrupo(idGrupo) || !filhoId) return null;
    const instante = agora instanceof Date ? new Date(agora.getTime()) : new Date(agora);
    const quantidade = Number(ganho);
    const perda = Number(perdaSono);
    if (!Number.isFinite(instante.getTime()) || !Number.isFinite(quantidade) ||
        quantidade <= 0 || !Number.isFinite(perda) || perda < 0) {
      throw new TypeError('Os dados de conclusão do descanso são inválidos.');
    }
    return Filho.findOneAndUpdate(
      { idGrupo, _id: filhoId, descansoAte: { $ne: null, $lte: instante } },
      [{
        $set: {
          sono: {
            $min: [100, {
              $add: [
                { $max: [0, { $subtract: [{ $ifNull: ['$sono', 100] }, perda] }] },
                quantidade,
              ],
            }],
          },
          descansoAte: null,
        },
      }],
      { returnDocument: 'after', runValidators: true, updatePipeline: true }
    );
  }

  async function consumirItemFamilia({ idGrupo, identidades, item } = {}) {
    const ids = normalizarListaJids(identidades);
    if (!garantirGrupo(idGrupo) || !ids.length ||
        typeof item !== 'string' || !/^[a-z0-9]+$/u.test(item)) return null;
    const carteira = await CarteiraGrupo.findOneAndUpdate(
      {
        idWhatsApp: { $in: ids },
        idGrupo,
        ['itensFamilia.' + item]: { $gt: 0 },
      },
      { $inc: { ['itensFamilia.' + item]: -1 } },
      { returnDocument: 'after' }
    );
    return carteira ? { item, carteira, idWhatsApp: carteira.idWhatsApp } : null;
  }

  async function devolverItemFamilia({ idGrupo, identidades, idWhatsApp = null, item } = {}) {
    const ids = normalizarListaJids(identidades);
    if (!garantirGrupo(idGrupo) || (!idWhatsApp && !ids.length) ||
        typeof item !== 'string' || !/^[a-z0-9]+$/u.test(item)) {
      throw new TypeError('Os dados para devolver o item familiar são inválidos.');
    }
    const filtroCarteira = idWhatsApp
      ? { idWhatsApp, idGrupo }
      : { idWhatsApp: { $in: ids }, idGrupo };
    const resultado = await CarteiraGrupo.updateOne(
      filtroCarteira,
      { $inc: { ['itensFamilia.' + item]: 1 } }
    );
    if (resultado?.matchedCount === 0) {
      throw new Error('A carteira do grupo não foi encontrada para devolver o item.');
    }
    return resultado;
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
    aplicarAcaoFamiliaAtomico,
    iniciarDescansoAtomico,
    concluirDescansoAtomico,
    consumirItemFamilia,
    devolverItemFamilia,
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
