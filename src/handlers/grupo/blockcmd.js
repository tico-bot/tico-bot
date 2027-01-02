'use strict';

const governance = require('../../services/tico-group-governance');
const { checkAdmin, somenteGrupo } = require('./helpers');
const { normalizarJidUsuario } = require('../../utils/identity');

function parseBlockCommand(input, prefix = '!') {
  const words = String(input || '').trim().split(/\s+/u).filter(Boolean);
  if (!words.length || (words.length === 1 && /^(lista|listar|status)$/i.test(words[0]))) return { action: 'list' };
  const first = words[0].toLowerCase();
  const actions = { add: 'block', bloquear: 'block', on: 'block', del: 'unblock-command', remover: 'unblock-command', liberar: 'unblock-command', off: 'unblock-command' };
  const action = Object.hasOwn(actions, first) ? actions[first] : 'block';
  const arg = Object.hasOwn(actions, first) ? words.slice(1) : words;
  if (arg.length !== 1) throw new TypeError('Informe um comando por vez.');
  const raw = arg[0].startsWith(prefix) ? arg[0].slice(prefix.length) : arg[0];
  if (!raw) throw new TypeError('Informe um comando.');
  return { action, command: raw };
}

async function handleBlockcmd(sock, msg, jid, input, prefix = '!', deps = {}) {
  const service = deps.service || governance;
  const admin = deps.checkAdmin || checkAdmin;
  const reply = text => sock.sendMessage(jid, { text }, { quoted: msg });
  if (!somenteGrupo(jid)) { await reply('\u26a0\ufe0f Use este comando dentro de um grupo.'); return false; }
  if (!await admin(sock, msg, jid, 'blockcmd', { forceRefresh: true })) return false;
  const actor = normalizarJidUsuario(msg?.key?.participant);
  if (!actor) { await reply('\u26a0\ufe0f N\u00e3o foi poss\u00edvel confirmar sua identidade.'); return false; }
  try {
    const parsed = parseBlockCommand(input, prefix);
    if (parsed.action === 'list') {
      const state = await service.read(jid);
      const global = state.blocks.filter(entry => !entry.ids.length);
      const shown = global.slice(0, 50).map(entry => '\u2022 ' + prefix + entry.command);
      await reply('\ud83d\udee1\ufe0f *BLOQUEIO DE COMANDOS*\n' +
        (shown.length ? '\n' + shown.join('\n') + (global.length > shown.length ? '\n... Total: ' + global.length : '') : '\nNenhum comando bloqueado para todo o grupo.') +
        '\n\n' + prefix + 'blockcmd add <comando>\n' + prefix + 'blockcmd del <comando>\n' +
        'Administradores mant\u00eam o acesso conforme a pol\u00edtica do grupo.');
      return true;
    }
    const command = governance.canonicalCommand(parsed.command);
    if (!command || governance.isProtectedCommand(command)) {
      await reply('\u26a0\ufe0f Comando desconhecido ou protegido para recupera\u00e7\u00e3o.');
      return false;
    }
    const state = await service.configure(jid, actor, { action: parsed.action, command });
    const blocked = state.blocks.some(entry => entry.command === command && !entry.ids.length);
    await reply('\u2705 ' + prefix + command + (blocked
      ? ' bloqueado para membros do grupo.'
      : ' liberado no bloqueio geral do grupo. Restri\u00e7\u00f5es individuais do painel n\u00e3o foram alteradas.'));
    return true;
  } catch (error) {
    console.warn('[Blockcmd] Falha:', error.message);
    await reply('\u274c N\u00e3o consegui alterar/consultar os bloqueios. ' +
      (error instanceof TypeError || error instanceof RangeError ? error.message : 'Tente novamente.'));
    return false;
  }
}
module.exports = { parseBlockCommand, handleBlockcmd };
