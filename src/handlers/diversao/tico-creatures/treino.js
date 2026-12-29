'use strict';

const { resolverContextoExplorador, criarConsultas } = require('./consultas');
const catalogo = require('../../../config/tico-creatures');
const { criarServicoProgressao } = require('../../../utils/games/tico-creatures/progressao-service');
const { obterAtivacaoGrupo } = require('../../../utils/games/tico-creatures/ativacao');
const {
  DURACAO_TREINO_MS,
  XP_POR_TREINO,
} = require('../../../utils/games/tico-creatures/progressao-service');
const {
  FOCOS_TREINO,
  NOMES_FOCO,
  NOMES_ATRIBUTO,
  interpretarIndice,
  analisarTreino,
  analisarDistribuicao,
  formatarRestante,
} = require('./treino-regras');
const {
  formatarCartaoCriatura,
  formatarFeedbackCriatura,
  mensagemReservaPropriedade,
  textoSeguro,
} = require('./mensagens');

const servicoPadrao = criarServicoProgressao({
  isEnabled: groupId => obterAtivacaoGrupo('progression', groupId),
});
const consultasPadrao = criarConsultas();

function prefixoSeguro() {
  return '!';
}

function obterAtivacaoProgressaoPadrao(groupId, options) {
  return obterAtivacaoGrupo('progression', groupId, options);
}

function criarHandlersProgressao({
  servico = servicoPadrao,
  consultas = consultasPadrao,
  resolverContexto = resolverContextoExplorador,
  isEnabled = obterAtivacaoProgressaoPadrao,
} = {}) {
  async function obterContexto(msg, jid, dependencias) {
    return resolverContexto(msg, jid, dependencias.identityContext || null);
  }

  async function obterCriatura(contexto, indice) {
    const resultado = await consultas.consultarCriaturaPorIndice(
      contexto.ownerKey, contexto.groupId, indice
    );
    return resultado.criatura || null;
  }

  async function responder(sock, jid, msg, texto) {
    return sock.sendMessage(jid, { text: texto }, { quoted: msg });
  }

  async function validarContexto(sock, msg, jid, dependencias) {
    const contexto = await obterContexto(msg, jid, dependencias);
    if (!contexto) {
      await responder(sock, jid, msg, formatarFeedbackCriatura(
        'A progressão de Tico Criaturas deve ser utilizada dentro do grupo da coleção.',
        'aviso'
      ));
      return null;
    }
    if ((await isEnabled(contexto.groupId)) !== true) {
      await responder(sock, jid, msg, formatarFeedbackCriatura(
        'A progressão de Tico Criaturas ainda não foi activada neste grupo.',
        'info'
      ));
      return null;
    }
    return contexto;
  }

  async function handleIniciarTreinoCriatura(sock, msg, jid, argumento = '', prefixo = '!', dependencias = {}) {
    try {
      const contexto = await validarContexto(sock, msg, jid, dependencias);
      if (!contexto) return;
      const pedido = analisarTreino(argumento);
      if (!pedido) {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'Use ' + prefixoSeguro(prefixo) + 'treino <número> [potencia|guarda|mobilidade|equilibrio].',
          'aviso'
        ));
      }
      const criatura = await obterCriatura(contexto, pedido.indice);
      if (!criatura) {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'Não encontrei essa criatura na sua coleção deste grupo.', 'aviso'
        ));
      }

      const resultado = await servico.iniciarTreino({
        ...contexto, creatureId: criatura.creatureId, focus: pedido.foco,
      });
      if (resultado.status === 'SESSION_EXISTS') {
        const restante = new Date(resultado.session?.completesAt || Date.now()).getTime() - Date.now();
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'Esta criatura já tem um treino em andamento ou por resgatar. ' +
          (restante > 0 ? 'Tempo restante: ' + formatarRestante(restante) + '. ' : '') +
          'Consulte ' + prefixoSeguro(prefixo) + 'progresso ' + pedido.indice + '.',
          'aviso'
        ));
      }
      if (resultado.status !== 'STARTED') {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'Não consegui iniciar o treino porque a criatura não está disponível.',
          'erro'
        ));
      }
      return responder(sock, jid, msg, formatarCartaoCriatura('🏋️ TREINO INICIADO', [
        '🐾 *Criatura:* ' + textoSeguro(criatura.nickname || catalogo.obterEspeciePorId(criatura.speciesId)?.name, 40),
        '✦ *Foco:* ' + NOMES_FOCO[pedido.foco],
        '⏱️ *Duração:* ' + Math.round(DURACAO_TREINO_MS / 60000) + ' minutos',
        '✨ *Recompensa prevista:* ' + XP_POR_TREINO + ' XP',
        '',
        'O foco regista a orientação do treino, sem bónus ocultos aos atributos.',
        'Quando terminar, use *' + prefixoSeguro(prefixo) + 'treino ' + pedido.indice + ' resgatar' + '*.',
      ]));
    } catch (error) {
      console.error('[TicoCreatures] Falha ao iniciar treino:', error?.message || error);
      return responder(sock, jid, msg, formatarFeedbackCriatura(
        mensagemReservaPropriedade(error)||'Ocorreu uma falha técnica ao iniciar o treino. Nenhum XP foi concedido.', 'erro'
      ));
    }
  }

  async function handleResgatarTreinoCriatura(sock, msg, jid, argumento = '', prefixo = '!', dependencias = {}) {
    try {
      const contexto = await validarContexto(sock, msg, jid, dependencias);
      if (!contexto) return;
      const indice = interpretarIndice(argumento);
      if (!indice) {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'Use ' + prefixoSeguro(prefixo) + 'treino <número> resgatar.', 'aviso'
        ));
      }
      const criatura = await obterCriatura(contexto, indice);
      if (!criatura) {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'Não encontrei essa criatura na sua coleção deste grupo.', 'aviso'
        ));
      }

      const resultado = await servico.resgatarTreino({
        ...contexto, creatureId: criatura.creatureId,
      });
      if (resultado.status === 'NOT_READY') {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'O treino ainda não terminou. Tempo restante: ' +
          formatarRestante(resultado.remainingMs) + '.', 'aviso'
        ));
      }
      if (resultado.status === 'CLAIMED') {
        const xp = resultado.xp || {};
        const nivelAnterior = Number(xp.nivelAnterior) || Number(criatura.level) || 1;
        const nivelAtual = Number(xp.nivelAtual) || nivelAnterior;
        const linhas = [
          '🐾 *Criatura:* ' + textoSeguro(criatura.nickname || catalogo.obterEspeciePorId(criatura.speciesId)?.name, 40),
          '✨ *Experiência recebida:* +' + XP_POR_TREINO + ' XP',
          '📈 *Nível:* ' + nivelAnterior + ' → ' + nivelAtual,
          '◇ *Foco:* ' + NOMES_FOCO[resultado.session?.focus || 'equilibrio'],
        ];
        if (nivelAtual > nivelAnterior) linhas.push('🎉 *A criatura subiu de nível!*');
        linhas.push('', 'O crédito foi registado no ledger e não será repetido por reenviar o comando.');
        return responder(sock, jid, msg, formatarCartaoCriatura('✅ TREINO RESGATADO', linhas));
      }

      const mensagens = {
        NO_SESSION: 'Esta criatura não tem nenhum treino por resgatar.',
        ALREADY_CLAIMED: 'Este treino já foi resgatado. O XP não será concedido novamente.',
        DAILY_LIMIT: 'Esta criatura já recebeu as duas recompensas de treino permitidas hoje. O treino concluído permanece guardado.',
        CREATURE_NOT_FOUND: 'A criatura já não está disponível nesta coleção. Nenhum XP foi concedido.',
        RECOVERY_PENDING: 'O resgate foi registado, mas a recuperação ainda está pendente. Repita o comando mais tarde; o recibo impede crédito duplicado.',
        SESSION_UNAVAILABLE: 'Esta sessão de treino não está disponível para resgate.',
      };
      return responder(sock, jid, msg, formatarFeedbackCriatura(
        mensagens[resultado.status] || 'Não consegui concluir o resgate. Tente novamente.',
        'aviso'
      ));
    } catch (error) {
      console.error('[TicoCreatures] Falha ao resgatar treino:', error?.message || error);
      return responder(sock, jid, msg, formatarFeedbackCriatura(
        'Não consegui concluir o resgate agora. A operação é recuperável e não deve duplicar XP.',
        'erro'
      ));
    }
  }

  async function handleDistribuirPontosCriatura(sock, msg, jid, argumento = '', prefixo = '!', dependencias = {}) {
    try {
      const contexto = await validarContexto(sock, msg, jid, dependencias);
      if (!contexto) return;
      const pedido = analisarDistribuicao(argumento);
      if (!pedido) {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'Use ' + prefixoSeguro(prefixo) + 'atributos <número> <vigor|ataque|defesa|agilidade> [quantidade].',
          'aviso'
        ));
      }
      const criatura = await obterCriatura(contexto, pedido.indice);
      if (!criatura) {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'Não encontrei essa criatura na sua coleção deste grupo.', 'aviso'
        ));
      }

      const resultado = await servico.distribuirPontos({
        ...contexto,
        creatureId: criatura.creatureId,
        attribute: pedido.atributo,
        amount: pedido.quantidade,
      });
      const mensagens = {
        NOT_ENOUGH_POINTS: 'Ainda não tem pontos suficientes. Disponíveis: ' + resultado.available + '.',
        ATTRIBUTE_LIMIT: 'Esse atributo já atingiu o limite de oito pontos adicionais.',
        CREATURE_NOT_FOUND: 'A criatura não está disponível na sua coleção.',
        SPECIES_NOT_FOUND: 'A espécie desta criatura não está no catálogo actual.',
        CONFLICT_RETRY: 'A criatura foi actualizada ao mesmo tempo. Repita o comando para usar o estado mais recente.',
      };
      if (resultado.status !== 'ALLOCATED') {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          mensagens[resultado.status] || 'Não foi possível distribuir os pontos.', 'aviso'
        ));
      }

      return responder(sock, jid, msg, formatarCartaoCriatura('💪 PONTOS DISTRIBUÍDOS', [
        '🐾 *Criatura:* ' + textoSeguro(criatura.nickname || catalogo.obterEspeciePorId(criatura.speciesId)?.name, 40),
        '✦ *Atributo aumentado:* ' + NOMES_ATRIBUTO[pedido.atributo] + ' +' + pedido.quantidade,
        '📊 *Total adicional:* ' + resultado.allocatedStats[pedido.atributo],
        '◇ *Pontos disponíveis:* ' + resultado.pointsRemaining,
        '',
        'Vigor ' + resultado.attributes.vigor +
          ' · Ataque ' + resultado.attributes.attack +
          ' · Defesa ' + resultado.attributes.defense +
          ' · Agilidade ' + resultado.attributes.agility,
      ]));
    } catch (error) {
      console.error('[TicoCreatures] Falha ao distribuir pontos:', error?.message || error);
      return responder(sock, jid, msg, formatarFeedbackCriatura(
        'Não consegui actualizar os atributos agora. Nenhum ponto foi consumido.', 'erro'
      ));
    }
  }

  async function handleProgressoCriatura(sock, msg, jid, argumento = '', prefixo = '!', dependencias = {}) {
    try {
      const contexto = await validarContexto(sock, msg, jid, dependencias);
      if (!contexto) return;
      const indice = interpretarIndice(argumento);
      if (!indice) {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'Use ' + prefixoSeguro(prefixo) + 'progresso <número>.', 'aviso'
        ));
      }
      const criatura = await obterCriatura(contexto, indice);
      if (!criatura) {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'Não encontrei essa criatura na sua coleção deste grupo.', 'aviso'
        ));
      }

      const progresso = servico.consultarProgresso(criatura);
      const treino = await servico.consultarTreino({
        ...contexto, creatureId: criatura.creatureId,
      });
      const linhas = [
        '🐾 *Criatura:* ' + textoSeguro(criatura.nickname || progresso.species, 40),
        '📈 *Nível:* ' + progresso.level + '/' + progresso.maxLevel,
        '✨ *XP:* ' + progresso.xp.xp + ' · ' + progresso.xp.xpRestante + ' para o próximo nível',
        '◇ *Progresso:* ' + progresso.xp.progresso + '%',
        '💪 *Pontos:* ' + progresso.pointsAllocated + '/' + progresso.developmentPoints +
          ' · disponíveis: ' + progresso.pointsAvailable,
        '',
        'Vigor ' + progresso.attributes.vigor +
          ' · Ataque ' + progresso.attributes.attack +
          ' · Defesa ' + progresso.attributes.defense +
          ' · Agilidade ' + progresso.attributes.agility,
      ];
      if (treino && treino.status !== 'CLAIMED') {
        const restante = new Date(treino.completesAt).getTime() - Date.now();
        linhas.push(
          '',
          '🏋️ *Treino:* ' + textoSeguro(NOMES_FOCO[treino.focus] || treino.focus, 25) +
          ' · ' + (restante > 0 ? 'termina em ' + formatarRestante(restante) : 'pronto para resgate'),
          'Use *' + prefixoSeguro(prefixo) + 'treino ' + indice + ' resgatar' + '*.'
        );
      } else {
        linhas.push('', 'Use *' + prefixoSeguro(prefixo) + 'treino ' + indice + ' [foco]* para iniciar um treino de 30 minutos.');
      }
      return responder(sock, jid, msg, formatarCartaoCriatura('📈 PROGRESSO DA CRIATURA', linhas));
    } catch (error) {
      console.error('[TicoCreatures] Falha ao consultar progresso:', error?.message || error);
      return responder(sock, jid, msg, formatarFeedbackCriatura(
        'Não consegui consultar o progresso desta criatura agora.', 'erro'
      ));
    }
  }

  return {
    handleIniciarTreinoCriatura,
    handleResgatarTreinoCriatura,
    handleDistribuirPontosCriatura,
    handleProgressoCriatura,
  };
}

const handlers = criarHandlersProgressao();

module.exports = {
  criarHandlersProgressao,
  obterAtivacaoProgressaoPadrao,
  ...handlers,
};
