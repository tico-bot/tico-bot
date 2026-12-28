'use strict';

const { normalizarJidUsuario, normalizarJidComDominio } = require('../identity/jid');

function valuesOf(entry) {
  const attrs = entry?.content?.attrs || entry?.attrs || {};
  return [entry?.jid, entry?.id, entry?.participant, attrs.jid,
    ...[entry?.phoneNumber, entry?.phone_number, entry?.pn, attrs.phone_number]
      .filter(value => typeof value === 'string' && value.trim())
      .map(value => normalizarJidComDominio(value, 's.whatsapp.net') || '[invalid-phone-number]'),
    ...[entry?.lid, attrs.lid].filter(value => typeof value === 'string' && value.trim())
      .map(value => normalizarJidComDominio(value, 'lid') || '[invalid-lid]'),
  ].filter(value => typeof value === 'string' && value.trim());
}

function domainOf(jid) {
  return typeof jid === 'string' ? jid.split('@')[1] : null;
}

/**
 * Correlates each response to exactly one requested participant. Baileys
 * returns a LID in jid for LID groups, plus the PN in phoneNumber and the
 * binary participant node's attrs.phone_number. These server-provided
 * identities describe one participant, not an arbitrary positional match.
 */
function evaluateParticipantResults(response, targets, {
  normalizar = normalizarJidUsuario,
  aliasesByJid = new Map(),
  successStatus = status => status === 200,
} = {}) {
  const input = Array.isArray(response) ? response
    : response && typeof response === 'object' ? [response] : [];
  const normalize = value => normalizar(value);
  const expected = targets.map(target => {
    const aliases = aliasesByJid instanceof Map ? aliasesByJid.get(target) : null;
    return new Set([target, ...(Array.isArray(aliases) ? aliases : [])].map(normalize).filter(Boolean));
  });
  const rows = input.map(entry => {
    const values = valuesOf(entry);
    const ids = [...new Set(values.map(normalize).filter(Boolean))];
    const candidates = expected.flatMap((set, index) =>
      ids.some(id => set.has(id)) ? [index] : []);
    const parseStatus = raw => (typeof raw === 'number' && Number.isInteger(raw)) ||
      (typeof raw === 'string' && /^\d{3}$/u.test(raw)) ? Number(raw) : null;
    const explicit = entry?.status;
    const errors = [entry?.content?.attrs?.error, entry?.attrs?.error]
      .filter(value => value !== null && value !== undefined && value !== '');
    const topStatus = parseStatus(explicit);
    // A binary node can identify an error but a success requires the explicit
    // Baileys status and must not contradict the original participant node.
    const conflict = errors.some(value => parseStatus(value) !== topStatus);
    const failure = errors.find(value => parseStatus(value) !== 200);
    const rawStatus = conflict ? (failure ?? null) : explicit ?? failure ?? null;
    const status = !conflict ? topStatus : null;
    return { entry, ids, hasIds: values.length > 0, candidates, rawStatus, status, diagnosticStatus: parseStatus(rawStatus) };
  });
  return targets.map((jid, index) => {
    const matches = rows.filter(row => row.candidates.includes(index));
    let row = matches.length === 1 && matches[0].candidates.length === 1 ? matches[0] : null;
    // Anonymous status is only attributable to an isolated request/result.
    if (!row && !matches.length && targets.length === 1 && rows.length === 1 && !rows[0].hasIds) row = rows[0];
    // A second value in the same domain cannot contradict a verified identity.
    if (row?.hasIds) {
      const known = expected[index];
      if (row.ids.some(id => !known.has(id) && [...known].some(other => domainOf(other) === domainOf(id)))) row = null;
    }
    const diagnostic = rows.length === 1 && rows[0].hasIds ? rows[0].diagnosticStatus : null;
    return {
      jid,
      confirmed: Boolean(normalize(jid) && row && row.status !== null && successStatus(row.status)),
      status: row?.rawStatus ?? null,
      diagnosticStatus: row?.diagnosticStatus ?? diagnostic,
      identityMatches: row ? (row.hasIds ? true : null) : rows.some(item => item.hasIds) ? false : null,
      response: row?.entry,
    };
  });
}

/** Only aliases from one uniquely identifiable metadata participant are trusted. */
function verifiedAliasesByTarget(metadata, targets) {
  if (!Array.isArray(metadata?.participants)) return new Map();
  const identities = metadata.participants.map(p => [...new Set(valuesOf(p).map(normalizarJidUsuario).filter(Boolean))]);
  return new Map(targets.flatMap(target => {
    const id = normalizarJidUsuario(target);
    const matches = identities.filter(ids => ids.includes(id));
    if (!id || matches.length !== 1) return [];
    const domains = matches[0].map(domainOf);
    if (new Set(domains).size !== domains.length) return [];
    return [[target, matches[0].filter(alias => identities.filter(ids => ids.includes(alias)).length === 1)]];
  }));
}
module.exports = { evaluateParticipantResults, verifiedAliasesByTarget };
