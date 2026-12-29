'use strict';

const {resolverMembroCriatura,extrairMencoesCriatura:extrairMencoes}=require('../../../utils/games/tico-creatures/contexto');
const { resolverContextoExplorador } = require('./consultas');
const { criarServicoBatalha } = require('../../../utils/games/tico-creatures/batalha-service');
const { obterAtivacaoGrupo } = require('../../../utils/games/tico-creatures/ativacao');
const { formatarCartaoCriatura, formatarFeedbackCriatura, textoSeguro, mensagemReservaPropriedade } = require('./mensagens');

const { CHEFES }=require('../../../utils/games/tico-creatures/chefes');
const {criarMotorRecompensas}=require('../../../utils/games/tico-creatures/recompensas');
const {Creature,CreatureRewardLedger}=require('../../../models/games/tico-creatures');
const servicoPadrao = criarServicoBatalha({
  rewards:criarMotorRecompensas({CreatureModel:Creature,RewardModel:CreatureRewardLedger}),
  isEnabled: groupId => obterAtivacaoGrupo('battle', groupId),
});

function obterAtivacaoBatalhaPadrao(groupId, options) {
  return obterAtivacaoGrupo('battle', groupId, options);
}

function interpretarBattleId(valor) {
  const texto = String(valor || '').trim();
  return /^[a-z0-9-]{8,80}$/iu.test(texto) ? texto : null;
}

function interpretarPosicao(valor) {
  const texto = String(valor || '').trim();
  if (!/^\d{1,2}$/u.test(texto)) return null;
  const numero = Number(texto);
  return Number.isSafeInteger(numero) && numero >= 1 && numero <= 4 ? numero : null;
}

function formatarEquipa(equipe, titulo) {
  const linhas = [titulo];
  for (const criatura of equipe || []) {
    const estado = criatura.defeated ? '☠️' : criatura.active ? '▶️' : '▫️';
    linhas.push(
      estado + ' ' + criatura.position + '. *' + textoSeguro(criatura.name, 32) +
      '* — Nv. ' + criatura.level + ' · ' + criatura.vigor + '/' + criatura.maxVigor + ' Vigor'
    );
  }
  return linhas;
}

function formatarEstadoBatalha(batalha) {
  const linhas = [
    '🆔 *Batalha:* ' + batalha.battleId,
    '🎯 *Estado:* ' + ({INVITED:'Convite',WAITING_ACTIONS:'Em andamento',RESOLVING:'Resolvendo',FINISHED:'Concluída',CANCELLED:'Cancelada',EXPIRED:'Expirada'}[batalha.status]||batalha.status),
    '🏟️ *Modalidade:* '+({PVE:'Solo',COOP:'Dupla cooperativa',PVP:'Duelo'}[batalha.mode]||'Duelo'),
  ];

  if (batalha.status === 'INVITED') {
    linhas.push(
      batalha.mode==='COOP'?'🤝 Convite cooperativo enviado. O aliado deve aceitar para começar.':'⚔️ O convite foi enviado. A equipe do desafiante está reservada para esta sessão.',
      'Aceite com *!aceitarbatalha ' + batalha.battleId + '* ou recuse com *!recusarbatalha ' + batalha.battleId + '*.'
    );
    linhas.push(...formatarEquipa(batalha.team, ''));
  } else if (batalha.status === 'WAITING_ACTIONS') {
    linhas.push(
      '🔢 *Turno:* ' + batalha.turnNumber,
      '',
      ...formatarEquipa(batalha.team, '🟦 *Sua equipe*'),
      '',
      ...formatarEquipa(batalha.opponentTeam, '🟥 *Equipa adversária*'),
      ''
    );
    const segundos = batalha.turnDeadline
      ? Math.max(0, Math.ceil((new Date(batalha.turnDeadline).getTime() - Date.now()) / 1000))
      : 0;
    if (batalha.canAct===false) {
      linhas.push('🤝 Seu aliado está em campo. Aguarde a troca ou a entrada automática.', 'Para encerrar a dupla, use *!desistirbatalha*.');
    } else if (batalha.actionSubmitted) {
      linhas.push('🔒 A sua escolha foi registada e permanece oculta até à resolução da ronda.');
      linhas.push('Use *!batalha* para consultar o estado da sessão.');
    } else {
      linhas.push('⏱️ *Tempo restante:* ' + segundos + ' s');
      const ativo=batalha.team.find(c=>c.active);
      if(ativo?.techniques?.length)linhas.push('✨ *Técnicas disponíveis*',...ativo.techniques.map(t=>'• '+t.position+'. '+textoSeguro(t.name,35)+(t.cooldownRemaining?' · espera '+t.cooldownRemaining+' turno(s)':'')));
      linhas.push(
        'Use *!tecnica <posição>* para uma técnica, *!guardar* para proteger, ' +
        '*!trocarcriatura <posição>* para trocar ou *!desistirbatalha* para desistir.'
      );
    }
  } else if (batalha.status === 'FINISHED') {
    if (batalha.outcome === 'DRAW') linhas.push('🤝 *Resultado:* empate.');
    else linhas.push('🏆 *Resultado:* ' + (batalha.mode&&batalha.mode!=='PVP'?(batalha.outcome==='CHALLENGER_WIN'?'chefão derrotado!':'chefão venceu.'):(batalha.winnerKey === batalha.opponentKey ? 'o adversário venceu.' : 'você venceu.')));
    if(batalha.rewardStatus==='APPLIED')linhas.push('✨ Recompensa desta vitória: 15 XP de criatura.');
    if(batalha.rewardStatus==='DAILY_LIMIT')linhas.push('Recompensa diária de batalha já utilizada.');
    if(batalha.rewardStatus==='RECOVERY_PENDING')linhas.push('Recompensa pendente. Consulte a batalha novamente pelo código.');
    linhas.push('✦ *Motivo:* ' + textoSeguro(batalha.endReason || '—', 40));
  } else {
    linhas.push('A sessão não está a aguardar uma acção.');
  }

  if (batalha.lastEvents?.length) {
    linhas.push('', '📜 *Última ronda*', ...batalha.lastEvents.map(item => '• ' + textoSeguro(item, 220)));
  }
  return formatarCartaoCriatura('⚔️ BATALHA TICO CRIATURAS', linhas);
}

function criarHandlersBatalha({
  servico = servicoPadrao,
  resolverContexto = resolverContextoExplorador,
  targetResolver = resolverMembroCriatura,
  isEnabled = obterAtivacaoBatalhaPadrao,
} = {}) {
  async function obterContexto(msg, jid, dependencias) {
    return resolverContexto(msg, jid, dependencias.identityContext || null);
  }

  async function responder(sock, jid, msg, texto) {
    return sock.sendMessage(jid, { text: texto }, { quoted: msg });
  }

  async function validarContexto(sock, msg, jid, dependencias) {
    const contexto = await obterContexto(msg, jid, dependencias);
    if (!contexto) {
      await responder(sock, jid, msg, formatarFeedbackCriatura(
        'O combate Tico Criaturas só pode ocorrer dentro de um grupo.',
        'aviso'
      ));
      return null;
    }
    if ((await isEnabled(contexto.groupId)) !== true) {
      await responder(sock, jid, msg, formatarFeedbackCriatura(
        'As batalhas Tico Criaturas ainda não foram activadas neste grupo.',
        'info'
      ));
      return null;
    }
    return contexto;
  }

  async function handleDesafiar(sock, msg, jid, prefixo = '!', dependencias = {}) {
    try {
      const contexto = await validarContexto(sock, msg, jid, dependencias);
      if (!contexto) return;
      const mencoes = extrairMencoes(msg);
      if (mençõesInvalidas(mencoes)) {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'Marque exactamente um adversário. Exemplo: !desafiocriatura @pessoa. Configure a sua equipa com !equipe.',
          'aviso'
        ));
      }
      const opponentKey = await targetResolver(mencoes[0], sock, contexto.groupId);
      if (!opponentKey) {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'Não consegui validar a identidade do adversário mencionado.', 'aviso'
        ));
      }
      const resultado = await servico.criarDesafio({
        groupId: contexto.groupId,
        challengerKey: contexto.ownerKey,
        opponentKey,
        requestId: msg?.key?.id || null,
      });
      const mensagens = {
        SELF_CHALLENGE: 'Você não pode desafiar a si próprio.',
        PARTICIPANT_BUSY: 'Você ou o adversário já participa numa batalha ou convite activo neste grupo.',
        TEAM_EMPTY: 'A sua equipa está vazia. Adicione de uma a três criaturas com !equipe add <número>.',
        TEAM_INVALID: 'A sua equipa possui uma composição inválida. Consulte !equipe.',
        CREATURE_MISSING: 'Uma criatura da equipa já não pertence à sua coleção. Actualize a equipa.',
        TECHNIQUE_NOT_LEARNED: 'Uma técnica equipada não consta como aprendida. Corrija a ficha antes de batalhar.',
        TECHNIQUE_UNSUPPORTED: 'Cada criatura precisa de pelo menos uma técnica de combate suportada.',
        SPECIES_INVALID: 'Uma criatura da equipa aponta para uma espécie inválida.',
        STATS_INVALID: 'Os atributos de uma criatura não podem ser usados no combate.',
      };
      if (!['CREATED', 'EXISTING'].includes(resultado.status)) {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          mensagens[resultado.status] || 'Não foi possível criar o desafio.',
          'aviso'
        ));
      }
      const battle = resultado.battle;
      if(resultado.status==='EXISTING')return responder(sock,jid,msg,formatarEstadoBatalha(battle));
      return responder(sock, jid, msg, formatarCartaoCriatura('⚔️ DESAFIO ENVIADO', [
        'O adversário foi convidado para uma batalha PvP.',
        '📦 *Equipa:* ' + battle.teamSize + ' criatura(s) por jogador',
        '🆔 *Código:* ' + battle.battleId,
        '⏳ *Validade:* 2 minutos',
        '',
        'O adversário deve usar *!aceitarbatalha ' + battle.battleId +
          '* ou *!recusarbatalha ' + battle.battleId + '*.',
        'As duas equipas precisam ter o mesmo tamanho.',
      ]));
    } catch (error) {
      console.error('[TicoCreatures] Falha ao criar desafio:', error?.message || error);
      return responder(sock, jid, msg, formatarFeedbackCriatura(
        mensagemReservaPropriedade(error)||'Não consegui enviar o desafio agora. Nenhuma criatura foi alterada.',
        'erro'
      ));
    }
  }

  async function handleChefe(sock,msg,jid,argumento='',prefixo='!',dependencias={}){
    try{const contexto=await validarContexto(sock,msg,jid,dependencias);if(!contexto)return;
      const bossId=String(argumento).trim().split(/\s+/u)[0].toLowerCase();
      if(!Object.hasOwn(CHEFES,bossId))return responder(sock,jid,msg,formatarCartaoCriatura('🐉 CHEFÕES',Object.entries(CHEFES).map(([id,c])=>'• *'+c.name+'* · '+prefixo+'chefecriatura '+id).concat(['','Solo: use o comando acima.','Dupla: acrescente uma menção ao aliado.','Cada jogador usa sua primeira criatura equipada; a dupla se alterna em campo.','Vitória com participação: 15 XP de criatura, uma vez ao dia.'])));
      const mencoes=extrairMencoes(msg);
      if(String(argumento).trim().split(/\s+/u).length>1&&!mencoes.length)return responder(sock,jid,msg,formatarFeedbackCriatura('Para uma dupla, marque o aliado corretamente.','aviso'));
      if(mencoes.length>1)return responder(sock,jid,msg,formatarFeedbackCriatura('Marque apenas um aliado.','aviso'));
      const aliado=mencoes.length?await targetResolver(mencoes[0],sock,contexto.groupId):null;
      if(mencoes.length&&!aliado)return responder(sock,jid,msg,formatarFeedbackCriatura('Não consegui validar o aliado neste grupo.','aviso'));
      if(!msg?.key?.id)return responder(sock,jid,msg,formatarFeedbackCriatura('Não consegui validar esta mensagem.','aviso'));
      const r=await servico.criarDesafio({...contexto,challengerKey:contexto.ownerKey,opponentKey:aliado,mode:aliado?'COOP':'PVE',bossId,requestId:msg.key.id});
      if(!r.battle)return responder(sock,jid,msg,formatarFeedbackCriatura(({SELF_CHALLENGE:'Escolha outro jogador como aliado.',PARTICIPANT_BUSY:'Um participante já está em batalha.',TEAM_EMPTY:'Configure sua equipe antes de batalhar.'})[r.status]||'Não foi possível preparar o combate.','aviso'));
      return responder(sock,jid,msg,formatarEstadoBatalha(r.battle));
    }catch(error){console.error('[TicoCreatures] Falha no chefão:',error?.message);return responder(sock,jid,msg,formatarFeedbackCriatura(mensagemReservaPropriedade(error)||'Não consegui preparar o chefão agora.','erro'));}
  }
  async function handleAceitar(sock, msg, jid, argumento = '', prefixo = '!', dependencias = {}) {
    try {
      const contexto = await validarContexto(sock, msg, jid, dependencias);
      if (!contexto) return;
      const battleId = interpretarBattleId(argumento);
      if (!battleId) {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'Use !aceitarbatalha <código>.', 'aviso'
        ));
      }
      const resultado = await servico.aceitarDesafio({
        groupId: contexto.groupId,
        ownerKey: contexto.ownerKey,
        battleId,
      });
      const mensagens = {
        INVITE_NOT_FOUND: 'Não encontrei um convite válido destinado a si.',
        INVITE_EXPIRED: 'O convite expirou. Peça um novo desafio.',
        TEAM_EMPTY: 'A sua equipa está vazia. Configure-a com !equipe add <número>.',
        TEAM_INVALID: 'A sua equipa está inválida. Consulte !equipe.',
        TEAM_SIZE_MISMATCH: 'As equipas precisam ter o mesmo tamanho. O desafio tem ' +
          resultado.expected + ' membro(s), mas a sua equipa tem ' + resultado.actual + '.',
        CREATURE_MISSING: 'Uma criatura da sua equipa já não pertence à sua coleção.',
        TECHNIQUE_NOT_LEARNED: 'Uma técnica equipada não consta como aprendida.',
        TECHNIQUE_UNSUPPORTED: 'Uma criatura não tem técnica de combate disponível.',
        SPECIES_INVALID: 'Uma criatura aponta para uma espécie inválida.',
        STATS_INVALID: 'Os atributos de uma criatura não podem ser usados no combate.',
        ALREADY_ACCEPTED: 'Este convite já foi aceite. Consulte !batalha.',
      };
      if (resultado.status !== 'ACCEPTED') {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          mensagens[resultado.status] || 'Não foi possível aceitar o desafio.',
          'aviso'
        ));
      }
      if(resultado.battle?.mode==='COOP')return responder(sock,jid,msg,formatarEstadoBatalha(resultado.battle));
      return responder(sock, jid, msg, formatarCartaoCriatura('✅ BATALHA INICIADA', [
        'As equipas foram confirmadas e a batalha começou.',
        '🔢 *Turno:* 1',
        '⏱️ *Prazo por turno:* 60 segundos',
        '',
        'Consulte com *!batalha*.',
        'Escolha uma acção com *!tecnica 1*, *!guardar* ou *!trocarcriatura 2*.',
        'As escolhas só serão reveladas depois das duas submissões.',
      ]));
    } catch (error) {
      console.error('[TicoCreatures] Falha ao aceitar desafio:', error?.message || error);
      return responder(sock, jid, msg, formatarFeedbackCriatura(
        mensagemReservaPropriedade(error)||'Não consegui aceitar o desafio agora. A sessão será recuperável pelo código.',
        'erro'
      ));
    }
  }

  async function handleRecusar(sock, msg, jid, argumento = '', prefixo = '!', dependencias = {}) {
    try {
      const contexto = await validarContexto(sock, msg, jid, dependencias);
      if (!contexto) return;
      const battleId = interpretarBattleId(argumento);
      if (!battleId) {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'Use !recusarbatalha <código>.', 'aviso'
        ));
      }
      const resultado = await servico.recusarDesafio({
        groupId: contexto.groupId,
        ownerKey: contexto.ownerKey,
        battleId,
      });
      return responder(sock, jid, msg, formatarFeedbackCriatura(
        resultado.status === 'DECLINED'
          ? 'O desafio foi recusado. Nenhum indivíduo ou progresso foi alterado.'
          : 'Não encontrei um convite pendente destinado a si.',
        resultado.status === 'DECLINED' ? 'sucesso' : 'aviso'
      ));
    } catch (error) {
      console.error('[TicoCreatures] Falha ao recusar desafio:', error?.message || error);
      return responder(sock, jid, msg, formatarFeedbackCriatura(
        'Não consegui recusar o desafio agora.', 'erro'
      ));
    }
  }

  async function handleConsultar(sock, msg, jid, argumento = '', prefixo = '!', dependencias = {}) {
    try {
      const contexto = await validarContexto(sock, msg, jid, dependencias);
      if (!contexto) return;
      const battleId = argumento ? interpretarBattleId(argumento) : null;
      if (argumento && !battleId) {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'Código de batalha inválido. Use !batalha ou !batalha <código>.', 'aviso'
        ));
      }
      const resultado = await servico.consultarBatalha({
        groupId: contexto.groupId,
        ownerKey: contexto.ownerKey,
        battleId,
      });
      if (resultado.status !== 'OK') {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'Não encontrei uma batalha activa neste grupo. Use !historicojogos para consultar partidas anteriores.',
          'info'
        ));
      }
      return responder(sock, jid, msg, formatarEstadoBatalha(resultado.battle));
    } catch (error) {
      console.error('[TicoCreatures] Falha ao consultar batalha:', error?.message || error);
      return responder(sock, jid, msg, formatarFeedbackCriatura(
        'Não consegui consultar a batalha agora. A sessão permanece guardada.',
        'erro'
      ));
    }
  }

  async function submeter(sock, msg, jid, type, value, dependencias) {
    try {
      const contexto = await validarContexto(sock, msg, jid, dependencias);
      if (!contexto) return;
      if(!msg?.key?.id)return responder(sock,jid,msg,formatarFeedbackCriatura('Não consegui validar esta mensagem.','aviso'));
      const resultado = await servico.submeterAcao({
        groupId: contexto.groupId,
        ownerKey: contexto.ownerKey,
        type,
        value,
        requestId:msg.key.id,
      });
      const mensagens = {
        ALLY_TURN:'Seu aliado está em campo. Aguarde sua vez.',
        ACTION_REPLAY:'Esta ação já foi registrada. Consulte a batalha.',
        NO_ACTIVE_BATTLE: 'Não existe uma batalha activa neste grupo.',
        BATTLE_NOT_WAITING: 'A batalha não está a aguardar uma acção. Consulte !batalha.',
        NO_ACTIVE_CREATURE: 'Não existe uma criatura activa disponível.',
        TECHNIQUE_NOT_FOUND: 'Essa posição de técnica não existe na criatura activa. Consulte !batalha.',
        TECHNIQUE_COOLDOWN: 'A técnica ainda está em cooldown por ' + resultado.remaining + ' turno(s).',
        SWITCH_TARGET_INVALID: 'Escolha a posição de uma criatura viva da sua equipa que não esteja activa.',
        ACTION_INVALID: 'Essa acção não é válida para o turno actual.',
        NOT_PARTICIPANT: 'Esta batalha não pertence à sua identidade.',
        TURN_EXPIRED: 'O prazo do turno terminou. A sessão foi resolvida com a regra de inactividade.',
        ALREADY_SUBMITTED: 'A sua escolha já foi registada e permanece oculta.',
      };
      if (['ACTION_RECORDED', 'TURN_RESOLVED', 'BATTLE_FINISHED','TURN_RECOVERED'].includes(resultado.status)) {
        return responder(sock, jid, msg, formatarEstadoBatalha(resultado.battle));
      }
      if (resultado.status === 'BATTLE_NOT_WAITING' && resultado.battle) {
        return responder(sock, jid, msg, formatarEstadoBatalha(resultado.battle));
      }
      return responder(sock, jid, msg, formatarFeedbackCriatura(
        mensagens[resultado.status] || 'Não consegui registar a sua acção.',
        ['ALREADY_SUBMITTED', 'TURN_EXPIRED'].includes(resultado.status) ? 'aviso' : 'info'
      ));
    } catch (error) {
      console.error('[TicoCreatures] Falha ao submeter acção:', error?.message || error);
      return responder(sock, jid, msg, formatarFeedbackCriatura(
        'Não consegui registar essa acção. Consulte !batalha antes de tentar novamente.',
        'erro'
      ));
    }
  }

  async function handleTecnica(sock, msg, jid, argumento = '', prefixo = '!', dependencias = {}) {
    const posicao = interpretarPosicao(argumento);
    if (!posicao) {
      return responder(sock, jid, msg, formatarFeedbackCriatura(
        'Use !tecnica <posição> para escolher uma técnica da criatura activa.',
        'aviso'
      ));
    }
    return submeter(sock, msg, jid, 'MOVE', posicao, dependencias);
  }

  async function handleGuardar(sock, msg, jid, prefixo = '!', dependencias = {}) {
    return submeter(sock, msg, jid, 'GUARD', null, dependencias);
  }

  async function handleTrocar(sock, msg, jid, argumento = '', prefixo = '!', dependencias = {}) {
    const posicao = interpretarPosicao(argumento);
    if (!posicao) {
      return responder(sock, jid, msg, formatarFeedbackCriatura(
        'Use !trocarcriatura <posição> para chamar uma reserva da sua equipa.',
        'aviso'
      ));
    }
    return submeter(sock, msg, jid, 'SWITCH', posicao, dependencias);
  }

  async function handleDesistir(sock, msg, jid, prefixo = '!', dependencias = {}) {
    return submeter(sock, msg, jid, 'SURRENDER', null, dependencias);
  }

  async function handleHistorico(sock, msg, jid, prefixo = '!', dependencias = {}) {
    try {
      const contexto = await validarContexto(sock, msg, jid, dependencias);
      if (!contexto) return;
      const historico = await servico.consultarHistorico(contexto);
      const linhas = historico.length
        ? historico.map((item, indice) =>
          (indice + 1) + '. *' + (item.outcome === 'DRAW'
            ? 'Empate'
            : (item.winnerKey === contexto.ownerKey || (item.mode!=='PVP'&&item.outcome==='CHALLENGER_WIN')) ? 'Vitória' : item.status === 'FINISHED' ? 'Derrota' : 'Sem resultado') +
          '* · ' + textoSeguro(item.opponentKey, 32) + ' · ' + item.turns + ' turno(s)'
        )
        : ['Ainda não existem batalhas no seu histórico deste grupo.'];
      return responder(sock, jid, msg, formatarCartaoCriatura('📜 HISTÓRICO DE BATALHAS', linhas));
    } catch (error) {
      console.error('[TicoCreatures] Falha ao consultar histórico:', error?.message || error);
      return responder(sock, jid, msg, formatarFeedbackCriatura(
        'Não consegui consultar o histórico agora.', 'erro'
      ));
    }
  }

  return {
    handleDesafiar,
    handleChefe,
    handleAceitar,
    handleRecusar,
    handleConsultar,
    handleTecnica,
    handleGuardar,
    handleTrocar,
    handleDesistir,
    handleHistorico,
  };
}

function mençõesInvalidas(mencoes) {
  return !Array.isArray(mencoes) || mencoes.length !== 1;
}

const handlers = criarHandlersBatalha();

module.exports = {
  obterAtivacaoBatalhaPadrao,
  extrairMencoes,
  interpretarBattleId,
  interpretarPosicao,
  formatarEstadoBatalha,
  criarHandlersBatalha,
  ...handlers,
};
