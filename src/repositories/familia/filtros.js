'use strict';

const { normalizarJidUsuario } = require('../../utils/identity');

function normalizarListaJids(valores) {
  const lista = Array.isArray(valores) ? valores : [valores];
  return [...new Set(lista
    .map(valor => normalizarJidUsuario(typeof valor === 'string' ? valor.trim() : null))
    .filter(Boolean))];
}

function criarFiltroFilhosDoCasal(idGrupo, identidadesA, identidadesB) {
  const idsA = normalizarListaJids(identidadesA);
  const idsB = normalizarListaJids(identidadesB);

  if (!idGrupo || !idsA.length || !idsB.length) {
    return { idGrupo: idGrupo || null, _id: null };
  }

  return {
    idGrupo,
    $or: [
      { jidA: { $in: idsA }, jidB: { $in: idsB } },
      { jidA: { $in: idsB }, jidB: { $in: idsA } },
    ],
  };
}

function criarFiltroFilhosDoResponsavel(idGrupo, identidadesResponsavel) {
  const ids = normalizarListaJids(identidadesResponsavel);
  if (!idGrupo || !ids.length) return { idGrupo: idGrupo || null, _id: null };

  return {
    idGrupo,
    $or: [
      { jidA: { $in: ids } },
      { jidB: { $in: ids } },
    ],
  };
}

module.exports = {
  normalizarListaJids,
  criarFiltroFilhosDoCasal,
  criarFiltroFilhosDoResponsavel,
};
