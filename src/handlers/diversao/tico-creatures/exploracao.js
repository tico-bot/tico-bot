'use strict';

const catalogo = require('../../../config/tico-creatures');
const { resolverContextoExplorador } = require('./consultas');
const { formatarCartaoCriatura, formatarFeedbackCriatura, textoSeguro } = require('./mensagens');
const { criarSistemaEncontros } = require('../../../utils/games/tico-creatures/encontros');
const { obterAtivacao } = require('../../../utils/games/tico-creatures/ativacao');

const sistemaPadrao = criarSistemaEncontros({
  isEnabled: groupId => obterAtivacao('exploration', groupId),
});

function prefixoSeguro() {
  return '!';
}

function formatarPrazo(data, agora = Date.now()) {
  const restante = Math.max(0, new Date(data).getTime() - agora);
  const minutos = Math.ceil(restante / 60000);
  return minutos <= 0 ? 'a terminar' : minutos < 60
    ? minutos + ' min'
    : Math.floor(minutos / 60) + ' h ' + (minutos % 60) + ' min';
}

function obterAtivacaoPadrao(groupId) {
  return obterAtivacao('exploration', groupId);
}

function criarHandlersExploracao({
  sistemaEncontros = sistemaPadrao,
  resolverContexto = resolverContextoExplorador,
  isEnabled = obterAtivacaoPadrao,
} = {}) {
  async function obterContexto(msg, jid, dependencias) {
    return resolverContexto(msg, jid, dependencias.identityContext || null);
  }

  function garantirAtivado(groupId) {
    return Boolean(isEnabled(groupId));
  }

  function formatarEncontro(encontro, prefixo = '!') {
    const especie = catalogo.obterEspeciePorId(encontro.speciesId);
    const habitat = catalogo.HABITATS.find(item => item.habitatId === encontro.habitatId);
    const prazo = formatarPrazo(encontro.expiresAt);
    const linhas = [
      '🌍 *Habitat:* ' + textoSeguro(habitat?.nome || encontro.habitatId, 45),
      '🐾 *Criatura:* ' + textoSeguro(especie?.name || 'Espécie desconhecida', 35),
      '✦ *Afinidade:* ' + textoSeguro(especie?.affinity || '—', 20),
      '◇ *Raridade:* ' + textoSeguro(especie?.rarity || '—', 20),
      '⏳ *Permanece por:* ' + prazo,
      '🎯 *Tentativas válidas:* ' + (Number(encontro.attemptCount) || 0) + '/3',
      '',
      encontro.status === 'RESERVED'
        ? '⌛ Uma tentativa de sintonia está em andamento. Aguarde a conclusão ou a libertação da reserva.'
        : 'O encontro é partilhado por todo o grupo. Cada membro pode tentar uma vez.',
      '',
      'Use *' + prefixoSeguro(prefixo) + 'sintonizar* para tentar estabelecer o vínculo.',
    ];
    if (especie?.behavior) {
      linhas.splice(4, 0, '✧ ' + textoSeguro(especie.behavior, 110));
    }
    return formatarCartaoCriatura('🧭 EXPLORAÇÃO DE TERALUME', linhas);
  }

  async function responder(sock, jid, msg, texto) {
    return sock.sendMessage(jid, { text: texto }, { quoted: msg });
  }

  async function handleVerEncontro(sock, msg, jid, prefixo = '!', dependencias = {}) {
    try {
      const contexto = await obterContexto(msg, jid, dependencias);
      if (!contexto) {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'A exploração de Teralume acontece em grupos. Envie o comando dentro de um grupo.',
          'aviso'
        ));
      }
      if (!garantirAtivado(contexto.groupId)) {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'A exploração ainda não foi activada neste grupo. O sistema está em fase de implementação controlada.',
          'info'
        ));
      }

      const encontro = await sistemaEncontros.consultarEncontro(contexto.groupId);
      if (!encontro) {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'Não há um encontro activo neste momento. Um administrador poderá iniciar uma expedição com ' +
          prefixoSeguro(prefixo) + 'expedicao quando a funcionalidade estiver autorizada.',
          'info'
        ));
      }
      return responder(sock, jid, msg, formatarEncontro(encontro, prefixo));
    } catch (error) {
      console.error('[TicoCreatures] Falha ao consultar encontro:', error?.message || error);
      return responder(sock, jid, msg, formatarFeedbackCriatura(
        'Não consegui consultar a exploração agora. Tente novamente mais tarde.',
        'erro'
      ));
    }
  }

  async function handleCriarExpedicao(sock, msg, jid, prefixo = '!', dependencias = {}) {
    try {
      const contexto = await obterContexto(msg, jid, dependencias);
      if (!contexto) {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'As expedições só podem ser iniciadas dentro de um grupo.',
          'aviso'
        ));
      }
      if (dependencias.autorizado !== true) {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'Apenas administradores do grupo podem iniciar uma expedição.',
          'aviso'
        ));
      }
      if (!garantirAtivado(contexto.groupId)) {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'A exploração ainda não foi activada neste grupo. Nenhum encontro foi criado.',
          'info'
        ));
      }

      const resultado = await sistemaEncontros.criarEncontro(contexto.groupId);
      if (resultado.status === 'ACTIVE_EXISTS') {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'Já existe um encontro aberto neste grupo. Consulte ' + prefixoSeguro(prefixo) + 'encontro.',
          'aviso'
        ));
      }
      if (resultado.status === 'COOLDOWN') {
        const minutos = Math.ceil(resultado.remainingMs / 60000);
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'A região ainda está a recuperar da última expedição. Tente novamente em cerca de ' +
          minutos + ' minuto(s).',
          'info'
        ));
      }
      if (resultado.status !== 'CREATED' || !resultado.encounter) {
        throw new Error('O sistema não confirmou a criação do encontro.');
      }

      const texto = formatarEncontro(resultado.encounter, prefixo);
      return responder(sock, jid, msg, texto);
    } catch (error) {
      console.error('[TicoCreatures] Falha ao iniciar expedição:', error?.message || error);
      return responder(sock, jid, msg, formatarFeedbackCriatura(
        'Não consegui iniciar a expedição agora. Nenhum item do Tico Pets foi alterado.',
        'erro'
      ));
    }
  }

  async function handleSintonizar(sock, msg, jid, argumento = '', prefixo = '!', dependencias = {}) {
    try {
      const contexto = await obterContexto(msg, jid, dependencias);
      if (!contexto) {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'A sintonia só pode ser tentada dentro do grupo onde o encontro foi anunciado.',
          'aviso'
        ));
      }
      if (!garantirAtivado(contexto.groupId)) {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'A captura de Tico Creatures ainda não está activada neste grupo.',
          'info'
        ));
      }
      if (String(argumento || '').trim()) {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'Nesta versão, a sintonia é feita sem esfera especial. Use apenas ' +
          prefixoSeguro(prefixo) + 'sintonizar. Nenhum item do inventário será consumido.',
          'aviso'
        ));
      }

      const encontro = await sistemaEncontros.consultarEncontro(contexto.groupId);
      if (!encontro) {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'Não há encontro activo para receber uma tentativa de sintonia.',
          'aviso'
        ));
      }

      const requestId = String(msg?.key?.id || '').trim() ||
        [contexto.ownerKey, Date.now(), Math.random()].join(':');
      const resultado = await sistemaEncontros.sintonizar({
        encounterId: encontro.encounterId,
        groupId: contexto.groupId,
        ownerKey: contexto.ownerKey,
        requestId,
        instrument: 'NONE',
      });

      if (resultado.status === 'CAPTURED' || (
        resultado.status === 'REPLAYED' && resultado.attempt?.result === 'SUCCESS'
      )) {
        const especie = catalogo.obterEspeciePorId(encontro.speciesId);
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'A sintonia foi concluída! *' + textoSeguro(especie?.name || 'A criatura', 35) +
          '* agora pertence à sua coleção deste grupo. Consulte ' + prefixoSeguro(prefixo) +
          'criaturas para ver o novo indivíduo.',
          'sucesso'
        ));
      }
      if (resultado.status === 'CAPTURED_PENDING') {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'O encontro confirmou a sua captura, mas a ficha individual ainda não foi materializada. Consulte ' +
          prefixoSeguro(prefixo) + 'encontro novamente para tentar concluir a recuperação.',
          'erro'
        ));
      }
      if (resultado.status === 'FAILED' || (
        resultado.status === 'REPLAYED' && resultado.attempt?.result === 'FAILED'
      )) {
        const restantes = resultado.attemptsRemaining ??
          Math.max(0, 3 - Number(resultado.encounter?.attemptCount || 0));
        const escapou = resultado.encounter?.status === 'ESCAPED';
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          escapou
            ? 'A sintonia falhou pela terceira vez. A criatura retirou-se para o habitat.'
            : 'A criatura resistiu à sintonia. Ainda existem ' + restantes +
              ' tentativa(s) disponíveis neste encontro, por outros membros do grupo.',
          escapou ? 'aviso' : 'info'
        ));
      }

      const mensagens = {
        NOT_FOUND: 'Este encontro não existe ou não pertence a este grupo.',
        ALREADY_TRIED: 'Já utilizou a sua tentativa neste encontro. Aguarde a participação de outro membro.',
        RESERVED: 'Outro membro está a tentar estabelecer sintonia. Aguarde alguns instantes.',
        RESERVED_BY_YOU: 'A sua tentativa já está reservada e está a ser processada.',
        ALREADY_CAPTURED: 'Este encontro já foi capturado por outro membro do grupo.',
        ESCAPED: 'A criatura já se retirou do habitat.',
        EXPIRED: 'O prazo deste encontro terminou.',
        ATTEMPT_LIMIT: 'As três tentativas deste encontro já foram utilizadas.',
        RESERVATION_LOST: 'A reserva expirou antes da confirmação. A tentativa não foi contabilizada.',
        INSTRUMENT_UNAVAILABLE: 'O instrumento escolhido ainda não está disponível.',
        UNAVAILABLE: 'Este encontro já não aceita tentativas.',
      };
      return responder(sock, jid, msg, formatarFeedbackCriatura(
        mensagens[resultado.status] || 'Não consegui concluir a sintonia. Tente novamente.',
        'aviso'
      ));
    } catch (error) {
      console.error('[TicoCreatures] Falha na sintonia:', error?.message || error);
      return responder(sock, jid, msg, formatarFeedbackCriatura(
        'Ocorreu uma falha técnica. A reserva será libertada quando o prazo terminar; a operação não consumiu itens do Tico Pets.',
        'erro'
      ));
    }
  }

  return {
    handleVerEncontro,
    handleCriarExpedicao,
    handleSintonizar,
  };
}

const handlers = criarHandlersExploracao();

module.exports = {
  criarHandlersExploracao,
  formatarPrazo,
  obterAtivacaoPadrao,
  ...handlers,
};
