'use strict';
const {creatureSeasons}=require('../../../services/tico-season-service');
const {achievements}=require('../../../services/tico-achievement-service');
const {resolveVerifiedUserContext}=require('../../../services/tico-user-identity-context');
const {authorizeAgendaGroup,checkAgendaBlocked}=require('../../../services/tico-scheduler/agenda-access');
const {resolverContextoExplorador}=require('./consultas');
const {obterAtivacaoGrupo}=require('../../../utils/games/tico-creatures/ativacao');
const {formatarCartaoCriatura,formatarFeedbackCriatura,textoSeguro}=require('./mensagens');
const {DIVISOES,LIMITES,divisaoPorPontos}=require('../../../config/tico-creatures/ligas');
const {getAchievement}=require('../../../config/tico-achievements');
const {formatarDuracao}=require('../../../utils/tempo');
const {logError}=require('../../../utils/logging');
const enabled=group=>obterAtivacaoGrupo('league',group);
const statusLabels={active:'Em andamento',closing:'Encerrando',finalizing:'Finalizando',finished:'Concluída',cancelled:'Cancelada'};
const codeValid=code=>/^[a-f0-9]{8}$/iu.test(String(code||''));
function criarHandlersLiga({service=creatureSeasons,awards=achievements,resolverContexto=resolverContextoExplorador,identify=resolveVerifiedUserContext,access=authorizeAgendaGroup,checkBlocked=checkAgendaBlocked,isEnabled=enabled}={}){
 async function handleLigaCriaturas(sock,msg,jid,command,argument='',dependencies={}){
  const send=text=>sock.sendMessage(jid,{text},{quoted:msg});
  const feedback=(s,t='aviso')=>send(formatarFeedbackCriatura(s,t));
  const help=()=>send(formatarCartaoCriatura('🏆 TEMPORADAS DE CRIATURAS',[
    'Administradores: !temporadacriaturas iniciar <7/14/30> <nome>',
    '!temporadacriaturas cancelar <código>',
    '', 'Participe voluntariamente: !temporadacriaturas entrar <código>',
    '!temporadacriaturas sair <código>',
    '!ligacriaturas · Visão geral','!rankcriaturas · Classificação','!minhaliga · Meu desempenho',
  ]));
  const rules=['PvP: '+LIMITES.pvpPoints+' pontos por vitória elegível, até '+LIMITES.pvpWins+' por dia e 1 por dupla. Mínimo de dois turnos com técnica de ambos.','Chefão: '+LIMITES.bossPoints+' pontos por vitória com participação, uma por dia.','Expedição: '+LIMITES.expeditionPoints+' ponto por resgate completo, um por dia.','Sem pontos por mensagens, compras, trocas, desistências ou resultados não confirmados.','Somente atividades iniciadas depois do opt-in. O ranking é deste grupo; prêmios apenas cosméticos.'];
  try{
   const ctx=await resolverContexto(msg,jid,dependencies.identityContext||null);
   if(!ctx)return feedback('Use este comando em um grupo com sua identidade confirmada.');
   const person=await identify(ctx.ownerKey,{strict:true});
   if(person.id!==ctx.ownerKey)return feedback('Sua identidade mudou; envie o comando novamente.');
   const args=String(argument||'').trim().split(/\s+/u).filter(Boolean);
   const action=String(args[0]||'').toLowerCase();
   const withdrawal=command==='temporadacriaturas'&&['sair','cancelar'].includes(action);
   if(!withdrawal){
    await checkBlocked(person);
    if((await isEnabled(ctx.groupId))!==true)return feedback('A liga de criaturas ainda não está habilitada neste grupo.');
   }
   if(command==='conquistascriatura'||command==='titulocriatura'){
    await access(sock,ctx.groupId,person,{full:false});
    if(command==='titulocriatura'&&args.length===1){
     const id=action==='remover'?null:action;
     if(id&&getAchievement(id)?.category!=='criaturas')return feedback('Escolha um título de Criaturas em !conquistascriatura.');
     const title=await awards.equip(person,id);
     return feedback(title?'Título equipado: '+textoSeguro(title.name,45)+'.':'Título removido.','sucesso');
    }
    const result=await awards.evaluate(person);
    const list=result.achievements.filter(a=>a.category==='criaturas');
    const lines=[list.filter(a=>a.unlocked).length+'/'+list.length+' desbloqueadas','Título atual: '+(result.title?textoSeguro(result.title.name,45):'Nenhum'),''];
    for(const a of list){lines.push((a.unlocked?'✅':'🔒')+' '+a.emoji+' *'+a.name+'* · '+a.progress+'/'+a.target,a.description);if(a.unlocked)lines.push('!titulocriatura '+a.id);}
    lines.push('','Títulos são cosméticos. !titulocriatura remover');
    return send(formatarCartaoCriatura('🎖️ CONQUISTAS DE CRIATURAS',lines));
   }
   if(command==='temporadacriaturas'){
    if(!args.length||action==='ajuda')return help();
    if(action==='iniciar'&&args.length>=3&&['7','14','30'].includes(args[1])){
     if(!msg?.key?.id)return feedback('Mensagem sem identificação.');
     const season=await service.start(sock,ctx.groupId,person,{name:args.slice(2).join(' '),duration:Number(args[1]),requestId:msg.key.id,consent:true});
     return send(formatarCartaoCriatura('🏆 TEMPORADA INICIADA',[textoSeguro(season.name,60),'Validade: '+args[1]+' dias','Código: '+season.code,'','Entrar: !temporadacriaturas entrar '+season.code,'!ligacriaturas · Regras e divisões']));
    }
    if(['entrar','sair','cancelar'].includes(action)&&args.length===2&&codeValid(args[1])){
     const code=args[1].toLowerCase();
     if(action==='entrar'){await service.join(sock,ctx.groupId,person,code,true);return feedback('Participação confirmada! Apenas atividades iniciadas a partir de agora contam.','sucesso');}
     if(action==='sair'){await access(sock,ctx.groupId,person,{full:false,allowInactive:true});await service.leave(ctx.groupId,person,code);return feedback('Você saiu da temporada. Sua posição foi removida do ranking.','sucesso');}
     await service.cancel(sock,ctx.groupId,person,code);return feedback('Temporada cancelada. Nenhum novo título de pódio será concedido.','sucesso');
    }
    return help();
   }
   if(args.length>1||(args.length&&!codeValid(args[0])))return feedback('Informe um código de temporada válido ou deixe vazio.');
   const result=await service.view(sock,ctx.groupId,person,args[0]?.toLowerCase()||null);
   if(!result.season){
    const lines=['Não há uma temporada de Criaturas neste grupo.','!temporadacriaturas · Instruções administrativas','',...rules,'',...DIVISOES.map(d=>'• '+d.nome+' · '+d.min+' pts')];
    return send(formatarCartaoCriatura('🏆 LIGA DE TERALUME',lines));
   }
   const s=result.season,mine=result.mine,division=mine.division||divisaoPorPontos(mine.points||0).nome;
   const lines=[textoSeguro(s.name,60),'Código: '+s.code+' · '+(statusLabels[s.status]||s.status),
    s.status==='active'?'Restam '+formatarDuracao(Math.max(0,new Date(s.endAt)-Date.now())):'Encerramento: '+new Date(s.endAt).toLocaleDateString('pt-BR',{timeZone:'America/Sao_Paulo'}),''];
   if(command!=='rankcriaturas'){
     lines.push('*SEU DESEMPENHO*',mine.joined?'Divisão: '+division+' · '+mine.points+' pts':'Você ainda não participa.',
      mine.joined?'Posição: '+(mine.rank?'#'+mine.rank:'—')+' · '+mine.days+' dia(s) pontuados':'!temporadacriaturas entrar '+s.code);
     if(mine.joined)lines.push('Últimos 7 dias: '+(mine.weekly||0)+' pts','!temporadacriaturas sair '+s.code);
     lines.push('');
   }
   if(command!=='minhaliga'){
     lines.push(s.status==='finished'?'*CLASSIFICAÇÃO FINAL*':'*CLASSIFICAÇÃO DO GRUPO*');
     if(!result.rank.length)lines.push('Ainda não há pontuação elegível.');
     for(const row of result.rank)lines.push((['','🥇','🥈','🥉'][row.rank]||'#'+row.rank)+' '+textoSeguro(row.name,28)+' · '+row.points+' pts','   '+(row.division||divisaoPorPontos(row.points).nome));
     lines.push('');
   }
   if(command==='ligacriaturas')lines.push('*DIVISÕES*',...DIVISOES.map(d=>'• '+d.nome+' · '+d.min+' pts'),'', '*REGRAS*',...rules);
   if(result.history?.length&&command==='ligacriaturas')lines.push('','*TEMPORADAS ANTERIORES*',...result.history.slice(0,3).map(r=>textoSeguro(r.name,35)+' · !rankcriaturas '+r.code));
   return send(formatarCartaoCriatura(command==='rankcriaturas'?'🏆 RANKING DE CRIATURAS':command==='minhaliga'?'🎖️ MINHA LIGA':'🏆 LIGA DE TERALUME',lines));
  }catch(error){
   if(error?.status||error?.statusCode)return feedback(textoSeguro(error.message,180));
   logError('TicoCriaturas.ligas',error);
   return feedback('Não consegui confirmar a operação agora. Tente novamente.','erro');
  }
 }
 return {handleLigaCriaturas};
}
module.exports={criarHandlersLiga,...criarHandlersLiga()};
