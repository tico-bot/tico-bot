'use strict';

const {
  normalizarJidUsuario,
  extrairNumero,
  gerarJidsTelefone,
} = require('../utils/identity');

// Usuários autorizados a utilizar todos os comandos do Tico em qualquer grupo,
// mesmo quando o grupo não possui uma assinatura Básica ou VIP ativa.
const TICO_UNRESTRICTED_ACCESS_USERS = Object.freeze([
  '5565993354137@s.whatsapp.net',
]);

function gerarIdentidadesAutorizadas(jid) {
  const normalized = normalizarJidUsuario(jid);
  if (!normalized) return [];

  const ids = new Set([normalized]);
  // A camada central gera variantes brasileiras válidas (com/sem DDI e
  // variações históricas do nono dígito), sem tentar converter um LID em PN.
  if (normalized.endsWith('@s.whatsapp.net')) {
    for (const variant of gerarJidsTelefone(extrairNumero(normalized))) {
      const valid = normalizarJidUsuario(variant);
      if (valid) ids.add(valid);
    }
  }
  return [...ids];
}

const unrestrictedAccessSet = new Set(
  TICO_UNRESTRICTED_ACCESS_USERS.flatMap(gerarIdentidadesAutorizadas)
);

function hasUnrestrictedTicoAccess(identities = []) {
  const candidates = Array.isArray(identities) ? identities : [identities];
  const trustedIds = [];

  for (const identity of candidates) {
    if (typeof identity === 'string') {
      trustedIds.push(identity);
      continue;
    }

    if (!identity || typeof identity !== 'object') continue;

    // O resolvedor só fornece vínculos PN/LID validados pela metadata.
    trustedIds.push(identity.senderJid, identity.canonicalUserId);
    for (const mapping of Array.isArray(identity.verifiedIdentityMappings)
      ? identity.verifiedIdentityMappings
      : []) {
      trustedIds.push(mapping?.pn, mapping?.lid);
    }
    // alternateJids do payload não são aceitos como prova de identidade.
  }

  return trustedIds.some((identity) => {
    const normalized = normalizarJidUsuario(identity);
    return normalized ? unrestrictedAccessSet.has(normalized) : false;
  });
}

module.exports = {
  TICO_UNRESTRICTED_ACCESS_USERS,
  hasUnrestrictedTicoAccess,
};
