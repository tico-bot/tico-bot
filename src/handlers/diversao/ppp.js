'use strict';

const { matchCmd, extractArgs } = require('../../utils/prefixos');
const { idsUnicos, responder } = require('./ppp.shared');
const perfis = require('./ppp.perfis');
const interacoes = require('./ppp.interacoes');
const detalhes = require('./ppp.detalhes');

const COMANDOS = [
  'regppp', 'nomeppp', 'bioppp', 'meuppp', 'sairppp', 'ppp',
  'fotoppp', 'sexoppp', 'generoppp',
  'pega', 'pensa', 'passa', 'matchs', 'mepegam',
  'bloquearppp', 'denunciarppp',
];

async function handleCommand(sock, msg, jid, senderJid, senderAliases, author, caption, getPrefix, content) {
  const command = COMANDOS.find(name => matchCmd(caption, name, jid));
  if (!command) return false;

  const aliases = idsUnicos(senderJid, senderAliases);
  if (!senderJid || !aliases.length) {
    await responder(sock, jid, '❌ Não consegui identificar sua conta do WhatsApp.', msg);
    return true;
  }
  const args = extractArgs(caption, command, jid);

  try {
    if (command === 'regppp') await perfis.handleCadastro(sock, msg, jid, senderJid, aliases, author, args);
    else if (command === 'nomeppp' || command === 'bioppp') await perfis.handleEditarPerfil(sock, msg, jid, senderJid, aliases, command, args);
    else if (command === 'meuppp') await perfis.handleVerPerfil(sock, msg, jid, senderJid, aliases, getPrefix);
    else if (command === 'sairppp') await perfis.handleSair(sock, msg, jid, senderJid, aliases);
    else if (command === 'ppp') await perfis.handleDescobrir(sock, msg, jid, senderJid, aliases, getPrefix);
    else if (command === 'fotoppp') await detalhes.handleFotoPPP(sock, msg, jid, senderJid, aliases, args, content);
    else if (command === 'sexoppp') await detalhes.handleSexoPPP(sock, msg, jid, senderJid, aliases, args);
    else if (command === 'generoppp') await detalhes.handleGeneroPPP(sock, msg, jid, senderJid, aliases, args);
    else if (command === 'pega' || command === 'pensa' || command === 'passa') {
      await interacoes.handleEscolha(sock, msg, jid, senderJid, aliases, command, args);
    } else if (command === 'matchs') await interacoes.handleMatches(sock, msg, jid, senderJid, aliases);
    else if (command === 'mepegam') await interacoes.handleInteressesRecebidos(sock, msg, jid, senderJid, aliases);
    else if (command === 'bloquearppp') await interacoes.handleBloqueio(sock, msg, jid, senderJid, aliases, args);
    else if (command === 'denunciarppp') await interacoes.handleDenuncia(sock, msg, jid, senderJid, aliases, args);
  } catch (error) {
    console.error('[PPP] Falha ao processar comando:', error.message);
    await responder(sock, jid, '⚠️ O PPP encontrou um erro ao processar seu pedido. Tente novamente em instantes.', msg).catch(() => {});
  }
  return true;
}

module.exports = { handleCommand };
