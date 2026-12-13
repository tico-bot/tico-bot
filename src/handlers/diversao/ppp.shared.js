'use strict';

const crypto = require('node:crypto');
const mongoose = require('mongoose');
const identidade = require('../../utils/identity');
const PPPPerfil = require('../../models/PPPPerfil');
const PPPAcao = require('../../models/PPPAcao');
const PPPMatch = require('../../models/PPPMatch');
const PPPDenuncia = require('../../models/PPPDenuncia');
const { matchCmd, extractArgs } = require('../../utils/prefixos');
const { getParticipantJids } = require('../../utils/identity');
const {
  obterFaixaEtaria,
  sanitizarTexto,
  gerarCodigoPPP,
  gerarChaveMatch,
  idsUnicos,
  formatarPerfilPPP,
  normalizarOpcao,
  obterGeneroPPP,
  perfilAtendePreferenciasPPP,
} = require('../../utils/ppp');


function isGroupJid(jid) {
  return typeof jid === 'string' && jid.endsWith('@g.us');
}

function perfilQuery(grupoId, aliases) {
  const query = {
    ativo: true,
    $or: [
      { userJid: { $in: aliases } },
      { identificadores: { $in: aliases } },
    ],
  };
  if (typeof grupoId === 'string' && grupoId.trim()) query.grupoId = grupoId;
  return query;
}

async function resolverIdentificadoresPPP(identificadores) {
  const ids = idsUnicos(identificadores);
  if (!ids.length || mongoose.connection.readyState !== 1) return ids;
  try {
    const aliases = await identidade.resolveIdentityAliases(ids, { includeBrazilianVariants: true });
    return idsUnicos(ids, aliases);
  } catch {
    return ids;
  }
}

function idsDoPerfil(perfil) {
  return idsUnicos(perfil?.userJid, ...(perfil?.identificadores || []));
}

function temIntersecao(a, b) {
  const set = new Set(Array.isArray(a) ? a : []);
  return (Array.isArray(b) ? b : []).some(value => set.has(value));
}

async function obterMembrosGrupo(sock, grupoId) {
  if (typeof sock?.groupMetadata !== 'function') {
    throw new Error('Não foi possível confirmar os participantes deste grupo.');
  }
  const metadata = await sock.groupMetadata(grupoId);
  if (!Array.isArray(metadata?.participants)) {
    throw new Error('O WhatsApp não retornou a lista de participantes do grupo.');
  }
  const membros = new Set();
  for (const participante of metadata.participants) {
    for (const id of getParticipantJids(participante)) membros.add(id);
  }
  return membros;
}

function membroConfirmado(membros, perfilOuAliases) {
  const ids = Array.isArray(perfilOuAliases)
    ? perfilOuAliases
    : idsDoPerfil(perfilOuAliases);
  return temIntersecao([...membros], ids);
}

async function responder(sock, jid, texto, msg) {
  await sock.sendMessage(jid, { text: texto }, msg ? { quoted: msg } : {});
}

async function responderPrivado(sock, senderJid, texto) {
  if (!senderJid) throw new Error('Não consegui identificar sua conversa privada.');
  await sock.sendMessage(senderJid, { text: texto });
}

async function localizarPerfilDoUsuario(grupoId, aliases) {
  const base = perfilQuery(null, idsUnicos(aliases));
  const buscar = async filtro => {
    const consulta = PPPPerfil.findOne({ ...base, ...filtro });
    if (typeof consulta?.sort === 'function') consulta.sort({ updatedAt: -1, createdAt: -1 });
    return consulta;
  };

  // Os cadastros feitos no site são universais e não possuem grupoId.
  const universal = await buscar({ grupoId: { $in: [null, ''] } });
  if (universal) return universal;

  // Mantém compatibilidade com perfis antigos vinculados a um grupo.
  if (typeof grupoId === 'string' && grupoId.endsWith('@g.us')) {
    const local = await buscar({ grupoId });
    if (local) return local;
  }

  // Se a pessoa ainda tiver um perfil legado em outro grupo, não a trate
  // como alguém sem cadastro: o PPP agora é uma rede universal.
  return buscar({});
}

module.exports = {
  PPPPerfil, PPPAcao, PPPMatch, PPPDenuncia,
  obterFaixaEtaria, sanitizarTexto, gerarCodigoPPP, gerarChaveMatch,
  idsUnicos, formatarPerfilPPP, normalizarOpcao, obterGeneroPPP, perfilAtendePreferenciasPPP,
  isGroupJid, perfilQuery, idsDoPerfil, temIntersecao,
  obterMembrosGrupo, membroConfirmado, responder, responderPrivado,
  localizarPerfilDoUsuario, resolverIdentificadoresPPP,
};