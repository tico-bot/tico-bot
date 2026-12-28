'use strict';

module.exports = async function dispatchAtividadeCommands(context, {
  path,
  groupActivityCount,
  getPrefix,
  grupoHandler,
  atividadeSemanalHandler,
  contactNames,
  matchCmd,
}) {
  const { sock, msg, jid, caption, senderJid, senderAlternateJids, cmdWord, modoInterfaceAtual } = context;

  // ── ACESSÓRIOS DE CASAL ───────────────────────────────────────
  const CMDS_MEDIEVAIS = ['invmed', 'sellmed', 'givemed', 'saquear', 'lojamedieval', 'lojamed', 'ficha', 'atacar', 'magia', 'missaomed', 'recargamana', 'historico', 'rankmedieval', 'menumediev', 'comprar', 'equipar', 'desequipar', 'usarpocao', 'medieval', 'sistemmedieval', 'republica'];
  if (!CMDS_MEDIEVAIS.includes(cmdWord.slice(1)) && cmdWord.startsWith('.')) {
    const itemKey = cmdWord.slice(1);
    const { handleEquiparAcessorio } = require(path.join(__dirname, '..', '..', '..', 'handlers', 'diversao', 'acessoriosCasal'));
    const tratado = await handleEquiparAcessorio(sock, msg, jid, senderJid, itemKey);
    if (tratado) return true;
  }

  // ── ACTIVIDADE SEMANAL E DECISÕES ADMINISTRATIVAS ────────────────
  const comandoDecisaoAtividade = matchCmd(cmdWord, 'remover') || matchCmd(cmdWord, 'manter');
  const comandoPendenciaAtividade = matchCmd(cmdWord, 'atvpendente');
  const comandoVerificarAtividade = matchCmd(cmdWord, 'atvverificar') || matchCmd(cmdWord, 'atverificar');
  const comandoMetaAtividade = matchCmd(cmdWord, 'atvmeta');
  const comandoConsultaAtividade = matchCmd(cmdWord, 'atividade') || matchCmd(cmdWord, 'actividade');
  const argumentosComandoAtividade = caption.trim().split(/\s+/u).slice(1).join(' ').trim();
  if (comandoConsultaAtividade && !argumentosComandoAtividade) {
    await grupoHandler.handleMinhaAtividade(
      sock, msg, jid, groupActivityCount, senderJid, senderAlternateJids, contactNames,
    );
    return true;
  }
  if (comandoConsultaAtividade || comandoDecisaoAtividade || comandoPendenciaAtividade || comandoVerificarAtividade || comandoMetaAtividade) {
    const argumentos = caption.trim().split(/\s+/u).slice(1).join(' ');
    const argumentosAtividade = comandoPendenciaAtividade
      ? 'pendente' + (argumentos ? ' ' + argumentos : '')
      : comandoVerificarAtividade
        ? 'verificar' + (argumentos ? ' ' + argumentos : '')
        : comandoMetaAtividade
          ? 'meta' + (argumentos ? ' ' + argumentos : '')
          : comandoDecisaoAtividade
        ? cmdWord.replace(/^[^a-z0-9]+/iu, '').toLowerCase() + (argumentos ? ' ' + argumentos : '')
        : argumentos;
    await atividadeSemanalHandler.handleAtividade(
      sock, msg, jid, senderJid, argumentosAtividade,
      getPrefix(jid), contactNames, modoInterfaceAtual,
    );
    return true;
  }

  return false;
};
