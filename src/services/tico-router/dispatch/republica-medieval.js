'use strict';
const {petsLegadoAtivo,comandoPetLegado,mensagemPetLegado,itemPetLegado}=require('../../../config/tico-creatures/legado');

module.exports = async function dispatchRepublicaMedievalCommands(context, {
  getPrefix,
  diversaoHandler,
  grupoHandler,
  medievalHandler,
  republicaHandler,
  matchCmd,
  matchCmdStart,
}) {
  const {
    sock,
    msg,
    jid,
    content,
    caption,
    isGroup,
    senderJid,
    author,
    senderAlternateJids,
    cmdWord,
    cmd,
  } = context;

  // ── MODO REPÚBLICA ────────────────────────────────────────────
  if (matchCmd(cmdWord, 'republica') || matchCmdStart(cmd, 'republica ')) {
    const mentionsRepublica = content?.extendedTextMessage?.contextInfo?.mentionedJid || [];
    const adminRepublica = isGroup ? await grupoHandler.isAdmin(sock, jid, senderJid, senderAlternateJids) : false;
    await republicaHandler.handleRepublica(
      sock, msg, jid, caption, senderJid, senderAlternateJids,
      mentionsRepublica, adminRepublica, author, getPrefix(jid)
    );
    return true;
  }

  // ── MEDIEVAL ──────────────────────────────────────────────────
  if (matchCmd(cmdWord, 'medieval') || matchCmdStart(cmd, 'medieval '))
    { await medievalHandler.handleMedievalToggle(sock, msg, jid, caption.replace(/^[!.,\/]medieval\s*/i, ''), await grupoHandler.isAdmin(sock, jid, senderJid, senderAlternateJids)); return true; }
  if (matchCmd(cmdWord, 'ficha'))
    { await medievalHandler.handleFicha(sock, msg, jid, senderJid, author); return true; }
  if (matchCmd(cmdWord, 'atacar') || matchCmdStart(cmd, 'atacar ')) {
    const targetAtacar = content?.extendedTextMessage?.contextInfo?.mentionedJid?.[0] || null;
    await medievalHandler.handleAtacar(sock, msg, jid, senderJid, author, targetAtacar); return true;
  }
  if (matchCmd(cmdWord, 'magia') || matchCmdStart(cmd, 'magia ')) {
    const targetMagia = content?.extendedTextMessage?.contextInfo?.mentionedJid?.[0] || null;
    await medievalHandler.handleMagia(sock, msg, jid, senderJid, author, targetMagia); return true;
  }
  if (matchCmd(cmdWord, 'missaomed'))
    { await medievalHandler.handleMissao(sock, msg, jid, senderJid, author); return true; }
  if (matchCmd(cmdWord, 'saquear') || matchCmdStart(cmd, 'saquear ')) {
    const targetSaque = content?.extendedTextMessage?.contextInfo?.mentionedJid?.[0] || null;
    await medievalHandler.handleSaquear(sock, msg, jid, senderJid, targetSaque);
    return true;
  }
  if (matchCmd(cmdWord, 'recargamana'))
    { await medievalHandler.handleRecargaMana(sock, msg, jid, senderJid, author); return true; }
  if (matchCmd(cmdWord, 'historico'))
    { await medievalHandler.handleHistorico(sock, msg, jid, senderJid, author); return true; }
  if (matchCmd(cmdWord, 'lojamedieval') || matchCmdStart(cmd, 'lojamedieval ') ||
      matchCmd(cmdWord, 'lojamed')      || matchCmdStart(cmd, 'lojamed ')) {
    const argsLoja = caption.replace(/^[!.,\/](lojamedieval|lojamed)\s*/i, '').trim();
    await medievalHandler.handleLojaMedieval(sock, msg, jid, senderJid, author, argsLoja);
    return true;
  }
  if (matchCmd(cmdWord, 'comprar') || matchCmdStart(cmd, 'comprar '))
    { await medievalHandler.handleComprarMedieval(sock, msg, jid, senderJid, author, caption.replace(/^[!.,\/]comprar\s*/i, '')); return true; }
  if (matchCmd(cmdWord, 'equipar') || matchCmdStart(cmd, 'equipar '))
    { await medievalHandler.handleEquipar(sock, msg, jid, senderJid, author, caption.replace(/^[!.,\/]equipar\s*/i, '')); return true; }
  if (matchCmd(cmdWord, 'desequipar') || matchCmdStart(cmd, 'desequipar '))
    { await medievalHandler.handleDesequipar(sock, msg, jid, senderJid, author, caption.replace(/^[!.,\/]desequipar\s*/i, '')); return true; }
  if (matchCmd(cmdWord, 'invmed'))
    { await medievalHandler.handleInvMed(sock, msg, jid, senderJid, author); return true; }
  if (matchCmd(cmdWord, 'sellmed') || matchCmdStart(cmd, 'sellmed '))
    { await medievalHandler.handleSellMed(sock, msg, jid, senderJid, author, caption.replace(/^[!.,\/]sellmed\s*/i, '')); return true; }
  if (matchCmd(cmdWord, 'givemed') || matchCmdStart(cmd, 'givemed ')) {
    const targetGive = content?.extendedTextMessage?.contextInfo?.mentionedJid?.[0] || null;
    const argsGive    = caption.replace(/^[!.,\/]givemed\s*/i, '').replace(/@\d+/g, '').trim();
    await medievalHandler.handleGiveMed(sock, msg, jid, senderJid, author, targetGive, argsGive);
    return true;
  }
  if (matchCmd(cmdWord, 'usarpocao') || matchCmdStart(cmd, 'usarpocao '))
    { await medievalHandler.handleUsarPocao(sock, msg, jid, senderJid, author, caption.replace(/^[!.,\/]usarpocao\s*/i, '')); return true; }
  if (matchCmd(cmdWord, 'rankmedieval'))
    { await medievalHandler.handleRankMedieval(sock, msg, jid); return true; }
  if (matchCmd(cmdWord, 'menumediev'))
    { await medievalHandler.handleMenuMedieval(sock, msg, jid, getPrefix); return true; }
  if (matchCmd(cmdWord, 'sistemmedieval') || matchCmd(cmdWord, 'comomediev'))
    { await diversaoHandler.handleSistemaMedieval(sock, msg, jid, getPrefix); return true; }

  // Menus pessoais da coleção de Pets: o token impede que outro participante
  // active um personagem usando o cartão aberto por alguém diferente.
  if (matchCmd(cmdWord, 'ticopet-collection-page') || matchCmd(cmdWord, 'ticopet-collection-activate')) {
    if(!petsLegadoAtivo()){await sock.sendMessage(jid,{text:mensagemPetLegado(cmdWord)},{quoted:msg});return true;}
    const [, tokenColecao, valorColecao] = caption.trim().split(/\s+/);
    const acaoColecao = matchCmd(cmdWord, 'ticopet-collection-page') ? 'page' : 'activate';
    await diversaoHandler.handleInteracaoColecaoPet(sock, msg, jid, acaoColecao, tokenColecao, valorColecao);
    return true;
  }

  return false;
};
