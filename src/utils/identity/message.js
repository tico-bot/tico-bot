'use strict';

const {
  getSenderJid,
  getAlternateSenderJids,
  normalizarJidUsuario,
  resolveIdentityMappings,
  resolveCanonicalUserId,
} = require('./identity');

/**
 * Resolve o remetente usando apenas vínculos PN/LID confirmados pela
 * metadata de grupos. Os aliases da mensagem servem para conferir
 * consistência, nunca como prova isolada.
 *
 * O router persiste o vínculo verificado antes de despachar comandos.
 * A consulta verifiedOnly impede recuperar mapeamentos não verificados.
 */
async function resolveMessageIdentity(msg) {
  const senderJid = normalizarJidUsuario(getSenderJid(msg));
  if (!senderJid) return null;

  const alternateJids = [...new Set(
    getAlternateSenderJids(msg)
      .map(normalizarJidUsuario)
      .filter(value => value && value !== senderJid)
  )];

  let identityMappings = [];
  try {
    const candidates = [...new Set([senderJid, ...alternateJids])];
    const verifiedMappings = await resolveIdentityMappings(candidates, { verifiedOnly: true });
    const mappingsForSender = verifiedMappings.filter(mapping =>
      mapping?.lid === senderJid || mapping?.pn === senderJid
    );

    if (mappingsForSender.length === 1) {
      const mapping = mappingsForSender[0];
      const counterpart = mapping.lid === senderJid ? mapping.pn : mapping.lid;
      const alternatesConsistent = alternateJids.every(value =>
        value === senderJid || value === counterpart
      ) && (alternateJids.length === 0 || alternateJids.includes(counterpart));

      if (alternatesConsistent) identityMappings = [{ lid: mapping.lid, pn: mapping.pn }];
    }
  } catch {
    // Sem disponibilidade do mapeamento, conserva apenas o identificador principal.
  }

  let canonicalUserId = senderJid;
  try {
    canonicalUserId = normalizarJidUsuario(await resolveCanonicalUserId(
      senderJid,
      { identityMappings }
    )) || senderJid;
  } catch {
    // Falha no perfil/cadastro não apaga a identidade principal da mensagem.
  }

  return {
    senderJid,
    alternateJids,
    verifiedIdentityMappings: identityMappings,
    canonicalUserId,
  };
}

module.exports = { resolveMessageIdentity };
