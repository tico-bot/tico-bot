'use strict';

const { matchCmd, extractArgs } = require('../../utils/prefixos');
const { idsUnicos, responder, resolverIdentificadoresPPP } = require('./ppp.shared');
const perfis = require('./ppp.perfis');
const interacoes = require('./ppp.interacoes');
const detalhes = require('./ppp.detalhes');
const configuracoes = require('./ppp.configuracoes');
const rankings = require('./ppp.rankings');

const COMANDOS = [
  'pegopensopasso', 'vercontato', 'rankpasso', 'rankpenso',
  'regppp', 'nomeppp', 'idadeppp', 'generoppp', 'sexoppp',
  'interesseppp', 'numeroppp', 'fotoppp', 'pppbio', 'filtroppp',
  'sairppp', 'ppp', 'pego', 'penso', 'passo', 'mepegam', 'matchs',
  'meuppp', 'verppp', 'rankppp', 'denunciar',
];

async function handleCommand(sock, msg, jid, senderJid, senderAliases, author, caption, getPrefix, content, interfaceOptions = {}) {
  const command = COMANDOS.find(name => matchCmd(caption, name, jid));
  if (!command) return false;

  const aliases = await resolverIdentificadoresPPP(idsUnicos(senderJid, senderAliases));
  if (!senderJid || !aliases.length) {
    await responder(sock, jid, 'Não consegui identificar sua conta do WhatsApp.', msg);
    return true;
  }
  const args = extractArgs(caption, command, jid);

  try {
    if (command === 'regppp') await perfis.handleCadastro(sock, msg, jid, senderJid, aliases, author, args);
    else if (command === 'nomeppp') await perfis.handleEditarPerfil(sock, msg, jid, senderJid, aliases, 'nomeppp', args);
    else if (command === 'pppbio') await perfis.handleEditarPerfil(sock, msg, jid, senderJid, aliases, 'bioppp', args);
    else if (command === 'idadeppp') await configuracoes.handleIdade(sock, msg, jid, senderJid, aliases, args);
    else if (command === 'generoppp') await detalhes.handleGeneroPPP(sock, msg, jid, senderJid, aliases, args);
    else if (command === 'sexoppp') await configuracoes.handleOrientacao(sock, msg, jid, senderJid, aliases, args);
    else if (command === 'interesseppp') await configuracoes.handlePreferencia(sock, msg, jid, senderJid, aliases, args);
    else if (command === 'numeroppp') await configuracoes.handleNumero(sock, msg, jid, senderJid, aliases, args);
    else if (command === 'fotoppp') await detalhes.handleFotoPPP(sock, msg, jid, senderJid, aliases, args, content);
    else if (command === 'filtroppp') await configuracoes.handleFiltroFaixa(sock, msg, jid, senderJid, aliases, args);
    else if (command === 'sairppp') await perfis.handleSair(sock, msg, jid, senderJid, aliases);
    else if (command === 'ppp' || command === 'pegopensopasso') await perfis.handleDescobrir(sock, msg, jid, senderJid, aliases, getPrefix, interfaceOptions);
    else if (command === 'pego') await interacoes.handleEscolha(sock, msg, jid, senderJid, aliases, 'pega', args);
    else if (command === 'penso' || command === 'passo') await interacoes.handleEscolha(sock, msg, jid, senderJid, aliases, command === 'penso' ? 'pensa' : 'passa', args);
    else if (command === 'mepegam') await interacoes.handleInteressesRecebidos(sock, msg, jid, senderJid, aliases);
    else if (command === 'matchs') await interacoes.handleMatches(sock, msg, jid, senderJid, aliases);
    else if (command === 'vercontato') await interacoes.handleVerContato(sock, msg, jid, senderJid, aliases, args);
    else if (command === 'meuppp') await perfis.handleVerPerfil(sock, msg, jid, senderJid, aliases, getPrefix);
    else if (command === 'verppp') await rankings.handleVerPerfil(sock, msg, jid, senderJid, aliases, args, typeof getPrefix === 'function' ? getPrefix(jid) : '!');
    else if (command === 'rankppp') await rankings.handleRanking(sock, msg, jid, senderJid, aliases, 'pega', 'Mais pegos');
    else if (command === 'rankpasso') await rankings.handleRanking(sock, msg, jid, senderJid, aliases, 'passa', 'Mais passados');
    else if (command === 'rankpenso') await rankings.handleRanking(sock, msg, jid, senderJid, aliases, 'pensa', 'Mais pensados');
    else if (command === 'denunciar') await interacoes.handleDenuncia(sock, msg, jid, senderJid, aliases, args);
  } catch (error) {
    console.error('[PPP] Falha ao processar comando:', error.message);
    await responder(sock, jid, 'O PPP encontrou um erro ao processar seu pedido. Tente novamente em instantes.', msg).catch(() => {});
  }
  return true;
}

module.exports = { handleCommand };