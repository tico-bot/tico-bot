'use strict';

const catalogo = require('../../../config/tico-creatures');
const { resolverContextoExplorador } = require('./consultas');
const { formatarCartaoCriatura, formatarFeedbackCriatura, textoSeguro, enviarFichaComArte } = require('./mensagens');
const { resolverInstrumento, resolverHabitat, HABITAT_ESPECIAL, INSTRUMENTOS } = require('../../../utils/games/tico-creatures/regras-encontros');
const { criarServicoKit }=require('../../../utils/games/tico-creatures/kit-captura');
const { criarServicoIncubacao }=require('../../../utils/games/tico-creatures/incubacao');
const { formatarDuracao }=require('../../../utils/tempo');
const { logError }=require('../../../utils/logging');
const { invalidateGrupoConfigCache }=require('../../../services/tico-router/group-config-cache');
const { criarSistemaEncontros } = require('../../../utils/games/tico-creatures/encontros');
const { obterAtivacaoGrupo } = require('../../../utils/games/tico-creatures/ativacao');

const explorationEnabled=groupId=>obterAtivacaoGrupo('exploration',groupId);
const sistemaPadrao = criarSistemaEncontros({
  isEnabled: explorationEnabled,
  kit:criarServicoKit({isEnabled:explorationEnabled,inventoryEnabled:groupId=>obterAtivacaoGrupo('economy',groupId)}),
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

function obterAtivacaoPadrao(groupId, options) {
  return obterAtivacaoGrupo('exploration', groupId, options);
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
    'Use *' + prefixoSeguro(prefixo) + 'sintonizar* ou *!sintonizar iris*.',
    '🎁 !kitcriatura · Esferas diárias',
  ];
  if (especie?.behavior) {
    linhas.splice(4, 0, '✧ ' + textoSeguro(especie.behavior, 110));
  }
  return formatarCartaoCriatura('🧭 EXPLORAÇÃO DE TERALUME', linhas);
}


function criarHandlersExploracao({
  sistemaEncontros = sistemaPadrao,
  resolverContexto = resolverContextoExplorador,
  isEnabled = obterAtivacaoPadrao,
  kit=criarServicoKit({isEnabled}),
  incubacao=criarServicoIncubacao({isEnabled}),
  Config=require('../../../models/GrupoConfig'),
  invalidate=invalidateGrupoConfigCache,
  enviarArte=enviarFichaComArte,
} = {}) {
  async function obterContexto(msg, jid, dependencias) {
    return resolverContexto(msg, jid, dependencias.identityContext || null);
  }

  async function garantirAtivado(groupId) {
    return (await isEnabled(groupId)) === true;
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
      if (!(await garantirAtivado(contexto.groupId))) {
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
      if (!(await garantirAtivado(contexto.groupId))) {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'A exploração ainda não foi activada neste grupo. Nenhum encontro foi criado.',
          'info'
        ));
      }

      const arg=String(dependencias.argumento || '').trim();
      const auto=arg.match(/^auto(?:\s+(on|off|status))?$/iu);
      if(auto) {
        const action=(auto[1]||'status').toLowerCase();
        if(action==='status') {
          const cfg=await Config.findOne({idGrupo:contexto.groupId}).select('ticoCriaturasSpawnAuto').lean();
          return responder(sock,jid,msg,formatarFeedbackCriatura('Encontros automáticos: '+(cfg?.ticoCriaturasSpawnAuto===true?'ATIVOS':'DESATIVADOS')+'. Use !expedicao auto on/off.'));
        }
        await Config.updateOne({idGrupo:contexto.groupId},{$set:{ticoCriaturasSpawnAuto:action==='on'}});
        invalidate(contexto.groupId);
        return responder(sock,jid,msg,formatarFeedbackCriatura(action==='on'?'Encontros automáticos configurados para 09h–22h (Brasília).':'Encontros automáticos desativados.','sucesso'));
      }
      const habitat=arg?resolverHabitat(arg):null;
      if(arg&&!habitat)return responder(sock,jid,msg,formatarFeedbackCriatura('Região desconhecida. Consulte !regioescriatura.','aviso'));
      const resultado = await sistemaEncontros.criarEncontro(contexto.groupId, habitat?{habitatId:habitat.habitatId,source:habitat.habitatId===HABITAT_ESPECIAL?'EVENT':'MANUAL'}:undefined);
      if(resultado.status==='EVENT_COOLDOWN')return responder(sock,jid,msg,formatarFeedbackCriatura('As Ruínas do Eco só podem receber um evento por sete dias.','aviso'));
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
      return enviarArte(sock,jid,msg,resultado.encounter.speciesId,texto);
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
      if (!(await garantirAtivado(contexto.groupId))) {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'A captura de Tico Criaturas ainda não está activada neste grupo.',
          'info'
        ));
      }
      const instrument=resolverInstrumento(argumento);
      if(!instrument)return responder(sock,jid,msg,formatarFeedbackCriatura('Esfera desconhecida. Use !sintonizar, !sintonizar iris, aurora ou eclipse.','aviso'));

      const encontro = await sistemaEncontros.consultarEncontro(contexto.groupId);
      if (!encontro) {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'Não há encontro activo para receber uma tentativa de sintonia.',
          'aviso'
        ));
      }

      const requestId = String(msg?.key?.id || '').trim();
      if (!requestId) return responder(sock, jid, msg, formatarFeedbackCriatura('Não foi possível identificar a mensagem. Envie o comando novamente.', 'aviso'));
      const resultado = await sistemaEncontros.sintonizar({
        encounterId: encontro.encounterId,
        groupId: contexto.groupId,
        ownerKey: contexto.ownerKey,
        requestId,
        instrument,
      });

      if (resultado.status === 'CAPTURED' || (
        resultado.status === 'REPLAYED' && resultado.attempt?.result === 'SUCCESS'
      )) {
        const especie = catalogo.obterEspeciePorId(resultado.encounter?.speciesId || encontro.speciesId);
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
        INSTRUMENT_UNAVAILABLE: 'Esferas temporariamente indisponíveis. A sintonia livre continua disponível.',
        INSUFFICIENT_ITEM: 'Você não possui essa esfera no kit nem no estoque. Use !kitcriatura ou !inventariocriatura.',
        REQUEST_CONFLICT: 'Esta mensagem já pertence a outra tentativa.',
        UNAVAILABLE: 'Este encontro já não aceita tentativas.',
      };
      return responder(sock, jid, msg, formatarFeedbackCriatura(
        mensagens[resultado.status] || 'Não consegui concluir a sintonia. Tente novamente.',
        'aviso'
      ));
    } catch (error) {
      console.error('[TicoCreatures] Falha na sintonia:', error?.message || error);
      return responder(sock, jid, msg, formatarFeedbackCriatura(
        'Ocorreu uma falha técnica. Consulte o encontro e seu kit antes de tentar novamente.',
        'erro'
      ));
    }
  }

  async function handleRegioes(sock,jid,msg) {
    const linhas=['Escolha uma região com !expedicao <número> (administradores).',''];
    catalogo.HABITATS.forEach((habitat,i)=>{
      linhas.push((i+1)+'. *'+habitat.nome+'*'+(habitat.habitatId===HABITAT_ESPECIAL?' · Evento semanal':''), '   '+catalogo.CATALOGO_ESPECIES.filter(e=>e.habitatIds.includes(habitat.habitatId)).map(e=>e.name).join(' · '));
    });
    return responder(sock,jid,msg,formatarCartaoCriatura('🗺️ REGIÕES DE TERALUME',linhas));
  }
  async function handleRecursos(sock,msg,jid,acao,argumento='',dependencias={}) {
    try {
      const contexto=await obterContexto(msg,jid,dependencias);
      if(!contexto||!await garantirAtivado(contexto.groupId))return responder(sock,jid,msg,formatarFeedbackCriatura('Recurso disponível em grupos com exploração habilitada e identidade confirmada.','aviso'));
      if(acao==='kit') {
        const status=String(argumento).trim().toLowerCase()==='status';
        const result=await (status?kit.consultar(contexto):kit.resgatar(contexto));
        if(!result.kit)return responder(sock,jid,msg,formatarFeedbackCriatura('Resgate seu kit gratuito de hoje com !kitcriatura.','info'));
        return responder(sock,jid,msg,formatarCartaoCriatura('🎁 KIT DE CAPTURA',[result.status==='CLAIMED'?'Kit diário resgatado!':'Kit de hoje','',...Object.entries(INSTRUMENTOS).filter(([id])=>id!=='NONE').map(([id,e])=>'• '+e.nome+': '+(result.kit[id.toLowerCase()]||0)+' · +'+e.bonus+' p.p.'),'','Use !sintonizar iris, aurora ou eclipse. O kit não acumula entre dias. O estoque persistente é separado: !inventariocriatura.']));
      }
      const result=await (acao==='incubar'?incubacao.iniciar(contexto):acao==='chocar'?incubacao.chocar(contexto):incubacao.consultar(contexto));
      if(result.status==='HATCHED'){
        const ficha=formatarFeedbackCriatura('O ovo eclodiu! '+catalogo.obterEspeciePorId(result.creature.speciesId)?.name+' agora está na sua coleção.','sucesso');
        return enviarArte(sock,jid,msg,result.creature.speciesId,ficha);
      }
      const remaining=result.remainingMs ?? (result.egg?Math.max(0,new Date(result.egg.readyAt).getTime()-Date.now()):0);
      const msgs={STARTED:'Incubação iniciada! O ovo fica pronto após seis horas.',ACTIVE_EXISTS:'Já existe um ovo em incubação.',OK:'Ovo em incubação.',EMPTY:'Sem ovo ativo. Use !incubarcriatura.',DAILY_LIMIT:'Você já recebeu um ovo neste dia.',NOT_READY:'O ovo ainda não está pronto.',ALREADY_HATCHED:'Esse ovo já eclodiu.',RECOVERY_PENDING:'A eclosão está pendente. Repita !chocarcriatura para recuperar.'};
      const linhas=[msgs[result.status]||'Incubação indisponível.'];
      if(result.egg||result.status==='NOT_READY')linhas.push('Tempo restante: '+(remaining>0?formatarDuracao(remaining):'pronto para chocar'),'!chocarcriatura · Eclodir','!incubadoracriatura · Consultar');
      return responder(sock,jid,msg,formatarCartaoCriatura('🥚 INCUBADORA',linhas));
    }catch(error){logError('TicoCriaturas.recursos',error);return responder(sock,jid,msg,formatarFeedbackCriatura('Não consegui concluir a ação agora. Tente novamente.','erro'));}
  }
  return {
    handleRegioes,
    handleRecursos,
    handleVerEncontro,
    handleCriarExpedicao,
    handleSintonizar,
  };
}

const handlers = criarHandlersExploracao();

module.exports = {
  criarHandlersExploracao,
  formatarPrazo,
  formatarEncontro,
  sistemaPadrao,
  obterAtivacaoPadrao,
  ...handlers,
};
