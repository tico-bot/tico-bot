'use strict';

// Adaptador de domínio: toda a semântica PN/LID continua em Tico Identity.
const identidadeCentral = require('../../utils/identity');

function criarServicoIdentidade(dependencias = {}) {
  const normalizarJidUsuario = dependencias.normalizarJidUsuario
    || identidadeCentral.normalizarJidUsuario;
  const obterRemetente = dependencias.getSenderJid
    || identidadeCentral.getSenderJid;
  const obterJidsAlternativos = dependencias.getAlternateSenderJids
    || identidadeCentral.getAlternateSenderJids;
  const resolverAliases = dependencias.resolveIdentityAliases
    || identidadeCentral.resolveIdentityAliases;

  for (const [nome, funcao] of Object.entries({
    normalizarJidUsuario,
    obterRemetente,
    obterJidsAlternativos,
    resolverAliases,
  })) {
    if (typeof funcao !== 'function') {
      throw new TypeError('Tico Família: dependência de identidade inválida (' + nome + ').');
    }
  }

  function normalizarListaJids(valores) {
    const lista = Array.isArray(valores) ? valores : [valores];
    return [...new Set(lista
      .map(valor => normalizarJidUsuario(
        typeof valor === 'string' ? valor.trim() : null
      ))
      .filter(Boolean))];
  }

  function identidadesSeSobrepoem(identidadesA, identidadesB) {
    const conjunto = new Set(normalizarListaJids(identidadesA));
    return normalizarListaJids(identidadesB).some(id => conjunto.has(id));
  }

  async function resolverIdentidadesJid(valores, opcoes = {}) {
    const iniciais = normalizarListaJids(valores);
    if (!iniciais.length) return [];

    // A expansão e a validação de pares PN/LID pertencem ao Tico Identity.
    try {
      const resolvidas = await resolverAliases(iniciais, opcoes);
      return normalizarListaJids(resolvidas);
    } catch {
      // A indisponibilidade do mapeamento não apaga o JID principal validado.
      return iniciais;
    }
  }

  async function resolverIdentidadesRemetente(msg, opcoes = {}) {
    const remetente = obterRemetente(msg);
    const alternativos = obterJidsAlternativos(msg);
    return resolverIdentidadesJid(
      [remetente, ...(Array.isArray(alternativos) ? alternativos : [])],
      opcoes
    );
  }

  return Object.freeze({
    normalizarListaJids,
    identidadesSeSobrepoem,
    resolverIdentidadesJid,
    resolverIdentidadesRemetente,
  });
}

const servicoPadrao = criarServicoIdentidade();

module.exports = {
  ...servicoPadrao,
  criarServicoIdentidade,
};
