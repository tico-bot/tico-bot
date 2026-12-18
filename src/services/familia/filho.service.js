'use strict';

const identidadePadrao = require('./identidade');
const { validarNomeFilho } = require('./estado-filho');
const { criarFilhoRepository } = require('../../repositories/familia/filho.repository');

function criarFilhoService(dependencias = {}) {
  const filhoRepository = dependencias.filhoRepository || criarFilhoRepository();
  const identidade = dependencias.identidade || identidadePadrao;

  if (!filhoRepository ||
      typeof filhoRepository.listarPorResponsavel !== 'function' ||
      typeof filhoRepository.renomearPorResponsavel !== 'function') {
    throw new TypeError('FilhoService precisa de um FilhoRepository válido.');
  }
  if (!identidade || typeof identidade.normalizarListaJids !== 'function') {
    throw new TypeError('FilhoService precisa do adapter central de identidade.');
  }

  async function renomearFilho({
    idGrupo,
    identidades,
    filhoId,
    novoNome,
  } = {}) {
    if (typeof idGrupo !== 'string' || !idGrupo.endsWith('@g.us')) {
      return { status: 'grupo_invalido' };
    }

    const validacao = validarNomeFilho(novoNome);
    if (!validacao.valido) {
      return { status: 'nome_invalido', motivo: validacao.motivo };
    }

    const ids = identidade.normalizarListaJids(identidades);
    if (!ids.length || !filhoId) return { status: 'participante_nao_identificado' };

    const atualizado = await filhoRepository.renomearPorResponsavel({
      idGrupo,
      identidades: ids,
      filhoId,
      nome: validacao.nome,
    });
    return atualizado
      ? { status: 'renomeado', filho: atualizado }
      : { status: 'filho_nao_encontrado' };
  }

  return Object.freeze({
    renomearFilho,
  });
}

module.exports = {
  criarFilhoService,
};
