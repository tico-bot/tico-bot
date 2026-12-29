'use strict';

const {
  getSenderJid,
  getAlternateSenderJids,
  normalizarJidUsuario,
  resolveIdentityMappings,
  resolveCanonicalUserId,
  getParticipantJids,
} = require('./identity');

/**
 * Resolve o remetente usando apenas vínculos PN/LID confirmados pela
 * metadata de grupos. Os aliases da mensagem servem para conferir
 * consistência, nunca como prova isolada.
 *
 * O router persiste o vínculo verificado antes de despachar comandos.
 * A consulta verifiedOnly impede recuperar mapeamentos não verificados.
 */
async function resolveMessageIdentity(msg, { strict = false } = {}) {
  const senderJid = normalizarJidUsuario(getSenderJid(msg));
  if (!senderJid) return null;

  const alternateJids = [...new Set(
    getAlternateSenderJids(msg)
      .map(normalizarJidUsuario)
      .filter(value => value && value !== senderJid)
  )];

  const unavailable = () => ({ senderJid, alternateJids, verifiedIdentityMappings: [], canonicalUserId: null, identityUnavailable: true });
  let identityMappings = [];
  try {
    const candidates = [...new Set([senderJid, ...alternateJids])];
    const verifiedMappings = await resolveIdentityMappings(candidates, { verifiedOnly: true, throwOnError: strict });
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
    if (strict && (alternateJids.length > 0 || mappingsForSender.length > 1) && identityMappings.length !== 1) return unavailable();
  } catch {
    if (strict) return unavailable();
    // Sem disponibilidade do mapeamento, conserva apenas o identificador principal.
  }

  let canonicalUserId = senderJid;
  try {
    canonicalUserId = normalizarJidUsuario(await resolveCanonicalUserId(
      senderJid,
      { identityMappings, strict }
    )) || senderJid;
  } catch {
    if (strict) return unavailable();
    // Falha no perfil/cadastro não apaga a identidade principal da mensagem.
  }

  return {
    senderJid,
    alternateJids,
    verifiedIdentityMappings: identityMappings,
    canonicalUserId,
  };
}

/**
 * Estrutura a identidade de uma mensagem usando um participante que já foi
 * localizado de forma única na metadata actual do grupo.
 *
 * A função não consulta o Mongo nem transforma um LID em telefone por conta
 * própria. O PN/LID devolvido só é considerado confirmado quando aparece no
 * mesmo registo de participante que corresponde ao remetente/alias do evento.
 */
function resolveVerifiedGroupParticipantIdentity({
  senderJid,
  senderAlternateJids = [],
  participant,
} = {}) {
  const primaryJid = normalizarJidUsuario(senderJid);
  const participantJid = normalizarJidUsuario(participant?.id);
  if (!primaryJid || !participantJid) return null;

  const participantJids = getParticipantJids(participant);
  if (!participantJids.includes(participantJid)) return null;

  const candidates = new Set([
    primaryJid,
    ...(Array.isArray(senderAlternateJids) ? senderAlternateJids : [senderAlternateJids]),
  ].map(normalizarJidUsuario).filter(Boolean));

  const matchedIdentifiers = participantJids.filter(value => candidates.has(value));
  if (!matchedIdentifiers.length) return null;

  const pnJids = participantJids.filter(value => value.endsWith('@s.whatsapp.net'));
  const lidJids = participantJids.filter(value => value.endsWith('@lid'));
  const pnJid = pnJids.length === 1 ? pnJids[0] : null;
  const lidJid = lidJids.length === 1 ? lidJids[0] : null;

  return Object.freeze({
    senderJid: primaryJid,
    senderAlternateJids: [...new Set(
      (Array.isArray(senderAlternateJids) ? senderAlternateJids : [senderAlternateJids])
        .map(normalizarJidUsuario)
        .filter(value => value && value !== primaryJid)
    )],
    participantJid,
    participantJids,
    matchedIdentifiers,
    pnJid,
    lidJid,
    canonicalUserId: pnJid || primaryJid,
    source: 'group_metadata',
  });
}

module.exports = {
  resolveMessageIdentity,
  resolveVerifiedGroupParticipantIdentity,
};
