'use strict';

function createFootballCommandDispatcher({
  matchCmd,
  resolveFootballAlias,
  VALID_PREFIXES,
  futebolApiHandler,
  diversaoHandler,
} = {}) {
  if (typeof matchCmd !== 'function' || typeof resolveFootballAlias !== 'function') {
    throw new TypeError('O dispatcher de Futebol precisa das funções de matching e resolução de aliases.');
  }
  if (!futebolApiHandler || !diversaoHandler || !Array.isArray(VALID_PREFIXES)) {
    throw new TypeError('Os handlers e os prefixos válidos são obrigatórios.');
  }

  return async function dispatchFootballCommand(context) {
    const { sock, msg, jid, cmdWord, caption, getPrefix } = context;

    if (matchCmd(cmdWord, 'futebol') || matchCmd(cmdWord, 'menufutebol')) {
      await futebolApiHandler.handleFutebol(sock, msg, jid, getPrefix(jid));
      return true;
    }

    // Mantém os atalhos directos para tabelas e jogos das ligas internacionais.
    const footballAlias = resolveFootballAlias(cmdWord, VALID_PREFIXES);
    if (footballAlias) {
      const aliasArgs = caption.trim().split(/\s+/).slice(1);
      if (footballAlias.action === 'brazilian-standings') {
        await diversaoHandler.handleBrasileirao(sock, msg, jid, aliasArgs);
      } else if (footballAlias.action === 'brazilian-matches') {
        await futebolApiHandler.handleBrazilianRound(sock, msg, jid, aliasArgs);
      } else {
        const competitionArgs = [footballAlias.code, ...aliasArgs];
        if (footballAlias.action === 'matches') {
          await futebolApiHandler.handleMatches(sock, msg, jid, competitionArgs);
        } else {
          await futebolApiHandler.handleClassification(sock, msg, jid, competitionArgs);
        }
      }
      return true;
    }

    const args = caption.trim().split(/\s+/).slice(1);
    if (matchCmd(cmdWord, 'brasileirao') || matchCmd(cmdWord, 'brasileirão')) {
      await diversaoHandler.handleBrasileirao(sock, msg, jid, args);
      return true;
    }
    if (matchCmd(cmdWord, 'rodada') || matchCmd(cmdWord, 'rodadaatual')) {
      await futebolApiHandler.handleBrazilianRound(sock, msg, jid, args);
      return true;
    }
    if (matchCmd(cmdWord, 'campeonato') || matchCmd(cmdWord, 'competicoes') || matchCmd(cmdWord, 'competições')) {
      await futebolApiHandler.handleCompetition(sock, msg, jid, args);
      return true;
    }
    if (matchCmd(cmdWord, 'classificacao') || matchCmd(cmdWord, 'classificação') || matchCmd(cmdWord, 'tabela')) {
      await futebolApiHandler.handleClassification(sock, msg, jid, args);
      return true;
    }
    if (matchCmd(cmdWord, 'jogos') || matchCmd(cmdWord, 'partidas')) {
      await futebolApiHandler.handleMatches(sock, msg, jid, args);
      return true;
    }
    if (matchCmd(cmdWord, 'clubes') || matchCmd(cmdWord, 'times')) {
      await futebolApiHandler.handleTeams(sock, msg, jid, args);
      return true;
    }
    if (matchCmd(cmdWord, 'artilheiros') || matchCmd(cmdWord, 'goleadores')) {
      await futebolApiHandler.handleScorers(sock, msg, jid, args);
      return true;
    }

    return false;
  };
}

module.exports = {
  createFootballCommandDispatcher,
};
