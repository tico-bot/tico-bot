'use strict';

module.exports = async function dispatchMenusCommands(context, {
  matchPrefixCmd,
  extractPrefixArgs,
  getPrefix,
  menuHandler,
  figurinhaHandler,
  diversaoHandler,
  pppHandler,
  grupoHandler,
  imagemHandler,
  utilidadeHandler,
  aniversarioHandler,
  matchCmd,
  matchCmdStart,
}) {
  const {
    sock,
    msg,
    jid,
    jidType,
    content,
    caption,
    isPrivate,
    senderJid,
    author,
    senderAlternateJids,
    cmdWord,
    cmd,
    modoInterfaceAtual,
  } = context;

  // ── MENUS ─────────────────────────────────────────────────────
  if (matchCmd(cmdWord, 'menu') || matchCmdStart(cmd, 'menu ')) {
    console.log(`[Router] A executar /menu — jidType=${jidType} privado=${isPrivate}`);
    await utilidadeHandler.handleMenu(sock, msg, jid, caption, getPrefix, author, { modoInterface: modoInterfaceAtual });
    console.log(`[Router] /menu concluído — jidType=${jidType}`);
    return true;
  }
  if (matchCmd(cmdWord, 'menuutil'))
    { await utilidadeHandler.handleMenuUtil(sock, msg, jid, getPrefix); return true; }
  if (matchCmd(cmdWord, 'menujogos'))
    { await utilidadeHandler.handleMenuJogos(sock, msg, jid, getPrefix); return true; }
  if (matchCmd(cmdWord, 'menubaixar'))
    { await utilidadeHandler.handleMenuBaixar(sock, msg, jid, getPrefix); return true; }
  if (matchCmd(cmdWord, 'menucasal') || matchCmd(cmdWord, 'menurelacionamento') || matchCmd(cmdWord, 'menurelacionamentos'))
    { await utilidadeHandler.handleMenuRelacionamento(sock, msg, jid, getPrefix); return true; }
  if (matchCmd(cmdWord, 'menufilho'))
    { await utilidadeHandler.handleMenuFilho(sock, msg, jid, getPrefix); return true; }
  if (matchCmd(cmdWord, 'menuadm'))
    { await grupoHandler.handleMenuAdm(sock, msg, jid, getPrefix); return true; }
  if (matchCmd(cmdWord, 'menuvip'))
    { await menuHandler.handleMenuVip(sock, msg, jid, getPrefix); return true; }
  if (matchCmd(cmdWord, 'menufig'))
    { await figurinhaHandler.handleMenuFig(sock, msg, jid, getPrefix); return true; }
  if (matchCmd(cmdWord, 'menuefeitos'))
    { await imagemHandler.handleMenuEfeitos(sock, msg, jid, getPrefix(jid)); return true; }
  if (matchPrefixCmd(caption, 'gimage', jid)) {
    await utilidadeHandler.handleGoogleImageSearch(sock, msg, jid, extractPrefixArgs(caption, 'gimage', jid));
    return true;
  }

  if (matchPrefixCmd(caption, 'sfundo', jid)) {
    await imagemHandler.handleSfundo(sock, msg, content, jid);
    return true;
  }
  const imageCommandAliases = { espelho: 'espelho', cinemaimg: 'cinema' };
  // 'cinema' pertence ao menu de casal; o filtro de imagem é chamado como 'cinemaimg'.
  // Excluir a chave interna 'cinema' evita que o filtro capture o comando romântico antes do handler de relacionamento.
  const imageCommand = Object.keys(imagemHandler.FILTROS).filter(name => name !== 'cinema').find(name => matchPrefixCmd(caption, name, jid))
    || Object.keys(imageCommandAliases).find(name => matchPrefixCmd(caption, name, jid));
  if (imageCommand && imageCommand !== 'cinema') {
    const filterName = imageCommandAliases[imageCommand] || imageCommand;
    await imagemHandler.handleImageFilter(sock, msg, content, jid, filterName, getPrefix(jid));
    return true;
  }
  if (matchCmd(cmdWord, 'menuaniversario'))
    { await aniversarioHandler.handleMenuAniversario(sock, msg, jid, getPrefix); return true; }
  // Compatibilidade: /brincadeiras agora abre o menu completo consolidado.
  if (matchCmd(cmdWord, 'brincadeiras'))
    { await utilidadeHandler.handleMenuJogos(sock, msg, jid, getPrefix); return true; }
  if (matchCmd(cmdWord, 'sistemaprata') || matchCmd(cmdWord, 'sistemprata') || matchCmd(cmdWord, 'sistemgold'))
    { await diversaoHandler.handleSistemaPrata(sock, msg, jid, getPrefix); return true; }
  if (matchCmd(cmdWord, 'sistempet'))
  { await diversaoHandler.handleSistemaPet(sock, msg, jid, getPrefix); return true; }
  if (matchCmd(cmdWord, 'menuprata') || matchCmd(cmdWord, 'menugold'))
    { await diversaoHandler.handleMenuPrata(sock, msg, jid, getPrefix); return true; }
  if (matchCmd(cmdWord, 'menucriaturas')) {
    await menuHandler.handleMenuCriaturas(sock, msg, jid, extractPrefixArgs(caption, 'menucriaturas', jid));
    return true;
  }
  if (matchCmd(cmdWord, 'menupet'))
    {
      const opcaoMenuPet = caption.trim().split(/\s+/).slice(1)[0] || '';
      await diversaoHandler.handleMenuPet(
        sock, msg, jid, getPrefix, opcaoMenuPet,
        { modoInterface: modoInterfaceAtual }
      );
      return true;
    }
  if (matchPrefixCmd(caption, 'menuppp', jid))
    { await menuHandler.handleMenuPPP(sock, msg, jid, getPrefix, extractPrefixArgs(caption, 'menuppp', jid), { modoInterface: modoInterfaceAtual }); return true; }
  if (await pppHandler.handleCommand(sock, msg, jid, senderJid, senderAlternateJids, author, caption, getPrefix, content, { modoInterface: modoInterfaceAtual })) return true;

  // ── Benefícios exclusivos do Tico VIP ──────────────────────────
  const vipGroupCommandHandled = await require('../../../handlers/tico-vip').handleGroupCommand(
    sock, msg, jid, caption, senderJid, senderAlternateJids
  );
  if (vipGroupCommandHandled) return true;

  return false;
};
