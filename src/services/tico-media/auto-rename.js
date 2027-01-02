'use strict';

const Usuario = require('../../models/Usuario');
const { resolveVerifiedUserContext } = require('../tico-user-identity-context');

function parseAutoRename(input) {
  const text = String(input || '').trim();
  if (!text || /^status$/i.test(text)) return { action: 'status' };
  if (/^(off|desativar)$/i.test(text)) return { action: 'off' };
  const parts = text.split(/\s+\/\s+|\s*\|\s*/u);
  if (parts.length > 2) throw new TypeError('Use nome do pacote / autor.');
  const [packName, packPublisher = ''] = parts.map(value => value.trim());
  if (!packName || packName.length > 120 || packPublisher.length > 48 ||
      parts.some(value => /[\u0000-\u001f\u007f]/u.test(value))) {
    throw new TypeError('Informe um pacote de at\u00e9 120 caracteres e autor de at\u00e9 48 caracteres.');
  }
  return { action: 'set', packName, packPublisher };
}

function createAutoRenameService({ User = Usuario, identity = resolveVerifiedUserContext,
  ready = () => User !== Usuario || Usuario.db.readyState === 1 } = {}) {
  async function owner(raw) {
    if (!ready()) throw new Error('Banco de dados indispon\u00edvel.');
    const result = await identity(raw, { strict: true });
    if (!result?.id) throw new Error('Identidade indispon\u00edvel.');
    return result.id;
  }
  async function read(raw) {
    const idWhatsApp = await owner(raw);
    const row = await User.findOne({ idWhatsApp }).select('autoRenameSticker').lean();
    const pref = row?.autoRenameSticker;
    return pref?.packName ? { packName: pref.packName, packPublisher: pref.packPublisher || '' } : null;
  }
  async function set(raw, input) {
    const pref = parseAutoRename(input);
    if (pref.action !== 'set') throw new TypeError('Configura\u00e7\u00e3o inv\u00e1lida.');
    const idWhatsApp = await owner(raw);
    const value = { packName: pref.packName, packPublisher: pref.packPublisher };
    await User.updateOne({ idWhatsApp }, { $set: { autoRenameSticker: value } },
      { upsert: true, runValidators: true, setDefaultsOnInsert: true });
    return value;
  }
  async function clear(raw) {
    const idWhatsApp = await owner(raw);
    await User.updateOne({ idWhatsApp }, { $unset: { autoRenameSticker: 1 } });
  }
  async function optional(raw) {
    if (!raw || !ready()) return null;
    try { return await read(raw); }
    catch (error) {
      console.warn('[AutoRename] N\u00e3o foi poss\u00edvel consultar a prefer\u00eancia:', error.message);
      return null;
    }
  }
  return { read, set, clear, optional };
}
const service = createAutoRenameService();

async function handleAutoRename(sock, msg, jid, sender, input, prefix = '/', deps = {}) {
  const preference = deps.service || service;
  const reply = text => sock.sendMessage(jid, { text }, { quoted: msg });
  let parsed;
  try { parsed = parseAutoRename(input); }
  catch (error) { await reply('\u26a0\ufe0f ' + error.message); return false; }
  try {
    if (parsed.action === 'off') {
      await preference.clear(sender);
      await reply('\u2705 Personaliza\u00e7\u00e3o autom\u00e1tica desativada. As novas figurinhas voltam ao padr\u00e3o do Tico.');
      return true;
    }
    const current = parsed.action === 'set' ? await preference.set(sender, input) : await preference.read(sender);
    const usage = '\n\n' + prefix + 'autorename <pacote> / <autor opcional>\n' +
      prefix + 'autorename off \u2014 desativar\n' +
      prefix + 'rename \u2014 responda a uma figurinha para aplicar a configura\u00e7\u00e3o.';
    if (!current) {
      await reply('\ud83c\udff7\ufe0f *AUTORENAME*\nNenhuma configura\u00e7\u00e3o salva.' + usage);
      return true;
    }
    await reply('\ud83c\udff7\ufe0f *AUTORENAME*\n' +
      (parsed.action === 'set' ? 'Configura\u00e7\u00e3o salva!\n' : '') +
      '\nPacote: ' + current.packName + '\nAutor: ' + (current.packPublisher || '(nenhum)') +
      '\nAs novas figurinhas criadas pelo Tico usar\u00e3o esta configura\u00e7\u00e3o.' + usage);
    return true;
  } catch (error) {
    console.warn('[AutoRename] Falha:', error.message);
    await reply('\u274c N\u00e3o consegui consultar/salvar a prefer\u00eancia. Tente novamente.');
    return false;
  }
}
module.exports = { parseAutoRename, createAutoRenameService, handleAutoRename, getAutoRename: service.optional };
