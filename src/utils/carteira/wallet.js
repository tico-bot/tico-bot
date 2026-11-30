'use strict';

const { normalizarJid, gerarJidsTelefone, resolveIdentityMappings } = require('../identity');
const { formatarNumeroBR } = require('../numberFormat');

function normalizeJid(jid) {
  return normalizarJid(jid) || '';
}

function phoneVariants(jid) {
  const normalized = normalizeJid(jid);
  if (!normalized.endsWith('@s.whatsapp.net')) return [];
  return gerarJidsTelefone(normalized.split('@')[0]);
}

async function resolvePhoneJid(jid) {
  const normalized = normalizeJid(jid);
  if (!normalized) return '';
  const mappings = await resolveIdentityMappings([normalized], { includeBrazilianVariants: true });
  if (normalized.endsWith('@lid')) {
    return mappings.find(mapping => mapping.lid === normalized)?.pn || '';
  }
  const variants = new Set(phoneVariants(normalized));
  return mappings.find(mapping => variants.has(mapping.pn))?.pn || normalized;
}

function formatWalletAmount(amount) {
  return `${formatarNumeroBR(amount)} Prata`;
}

function getWalletBalance() { return Promise.resolve({ linked: false }); }
function adjustWallet() { return Promise.resolve({ linked: false }); }
function adjustWalletLocal() { return Promise.resolve({ linked: false }); }
function transferWallet() { return Promise.resolve({ linked: false, recipientLinked: false }); }
function localMinorUnitsToBrlCents(amount) {
  const value = Number(amount);
  if (!Number.isSafeInteger(value)) throw new TypeError('O valor deve ser um inteiro seguro.');
  return value;
}

module.exports = { getWalletBalance, adjustWallet, adjustWalletLocal, transferWallet, formatWalletAmount, localMinorUnitsToBrlCents, normalizeJid, resolvePhoneJid };
