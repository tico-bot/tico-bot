'use strict';

const { getGroupMetadataCached } = require('../grupo/helpers');
const {
  getParticipantJids,
  normalizarJidUsuario,
  resolveIdentityAliases,
} = require('../../utils/identity');

async function criarContextoParticipantesGrupo(sock, idGrupo, dependencias = {}) {
  const obterMetadata = dependencias.getGroupMetadataCached || getGroupMetadataCached;
  const obterJidsParticipante = dependencias.getParticipantJids || getParticipantJids;
  const normalizarJid = dependencias.normalizarJidUsuario || normalizarJidUsuario;
  const resolverAliases = dependencias.resolveIdentityAliases || resolveIdentityAliases;

  if (typeof idGrupo !== 'string' || !idGrupo.endsWith('@g.us')) {
    throw new TypeError('O contexto de participantes exige um idGrupo válido.');
  }
  if (!sock || typeof obterMetadata !== 'function' ||
      typeof obterJidsParticipante !== 'function' ||
      typeof normalizarJid !== 'function' ||
      typeof resolverAliases !== 'function') {
    throw new TypeError('Dependências inválidas para resolver participantes do grupo.');
  }

  // A metadata é carregada uma única vez por consulta. O refresh evita que
  // menções dependam apenas de uma lista antiga de participantes.
  const metadata = await obterMetadata(sock, idGrupo, true);
  if (!Array.isArray(metadata?.participants)) {
    throw new Error('Não foi possível confirmar os participantes actuais do grupo.');
  }

  const indice = new Map();
  const ambiguos = new Set();

  function registarAlias(alias, jidMencao) {
    const id = normalizarJid(alias);
    if (!id || ambiguos.has(id)) return;

    const existente = indice.get(id);
    if (existente && existente !== jidMencao) {
      indice.delete(id);
      ambiguos.add(id);
      return;
    }
    indice.set(id, jidMencao);
  }

  for (const participante of metadata.participants) {
    const identidades = [...new Set(
      obterJidsParticipante(participante)
        .map(normalizarJid)
        .filter(Boolean)
    )];
    if (!identidades.length) continue;

    const jidMencao = identidades.find(id => id.endsWith('@s.whatsapp.net'))
      || identidades[0];

    for (const identidade of identidades) {
      registarAlias(identidade, jidMencao);
    }
  }

  async function resolverJidMencao(jid) {
    const inicial = normalizarJid(jid);
    if (!inicial) return null;

    let aliases;
    try {
      aliases = await resolverAliases([inicial], {
        includeBrazilianVariants: true,
      });
    } catch {
      aliases = [inicial];
    }

    const candidatos = [...new Set([inicial, ...(Array.isArray(aliases) ? aliases : [])]
      .map(normalizarJid)
      .filter(Boolean))];

    const mencoes = new Set();
    for (const alias of candidatos) {
      if (ambiguos.has(alias)) continue;
      const jidMencao = indice.get(alias);
      if (jidMencao) mencoes.add(jidMencao);
    }

    return mencoes.size === 1 ? [...mencoes][0] : null;
  }

  async function estaNoGrupo(jid) {
    return Boolean(await resolverJidMencao(jid));
  }

  async function obterNomeParticipante(jid) {
    const jidMencao = await resolverJidMencao(jid);
    if (!jidMencao) return null;

    const participante = metadata.participants.find(item =>
      obterJidsParticipante(item)
        .map(normalizarJid)
        .filter(Boolean)
        .includes(jidMencao)
    );
    return participante?.notify ||
      participante?.name ||
      participante?.pushName ||
      null;
  }

  return Object.freeze({
    idGrupo,
    totalParticipantes: metadata.participants.length,
    resolverJidMencao,
    estaNoGrupo,
    obterNomeParticipante,
  });
}

module.exports = {
  criarContextoParticipantesGrupo,
};
