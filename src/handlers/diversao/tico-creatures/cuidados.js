'use strict';
const {criarServicoCuidados}=require('../../../utils/games/tico-creatures/cuidados');
const {ACOES,resumirCuidados}=require('../../../utils/games/tico-creatures/cuidados-regras');
const {obterAtivacaoGrupo}=require('../../../utils/games/tico-creatures/ativacao');
const {resolverMembroCriatura,extrairMencoesCriatura}=require('../../../utils/games/tico-creatures/contexto');
const {resolverContextoExplorador,criarConsultas,montarFichaIndividual}=require('./consultas');
const {interpretarIndice}=require('./treino-regras');
const {obterEspeciePorId}=require('../../../config/tico-creatures/catalogo');
const {formatarCartaoCriatura,formatarFeedbackCriatura,textoSeguro,enviarFichaComArte}=require('./mensagens');
const {formatarDuracao}=require('../../../utils/tempo');
const {logError}=require('../../../utils/logging');
const isEnabled=group=>obterAtivacaoGrupo('progression',group);
const padrao=criarServicoCuidados({isEnabled});
const codeValid=value=>/^[a-f0-9]{12}$/iu.test(String(value||''));
const labels={health:'Saúde',energy:'Energia',fullness:'Alimentação',hygiene:'Higiene',happiness:'Felicidade'};
const statuses={
 FEATURE_DISABLED:'O desenvolvimento de criaturas está desativado neste grupo.',
 CREATURE_NOT_FOUND:'Criatura ou permissão não encontrada neste grupo.',
 INVALID_ACTION:'Ação inválida ou mensagem sem identificação.',
 REPLAYED:'Esta ação já foi processada.',
 DAILY_LIMIT:'Limite diário de cinco cuidados por criatura atingido.',
 COOLDOWN:'Aguarde antes de repetir o mesmo cuidado.',
 NO_CHANGE:'Não há necessidade de alterar este estado agora.',
 LOW_ENERGY:'A criatura precisa descansar antes de brincar.',
 INVALID_NICKNAME:'Escolha um apelido de 2 a 20 caracteres, sem controles de formatação.',
 INVALID_TARGET:'Escolha outro membro válido do grupo.',
 ALREADY_TUTOR:'Este membro já é tutor.',
 TUTOR_LIMIT:'Limite de dois tutores ou convites ativos.',
 INVALID_INVITE:'Convite inválido, expirado ou destinado a outra pessoa.',
 NOT_FOUND:'Código não encontrado.',
 FORM_NOT_FOUND:'Forma incompatível com esta criatura.',
 FORM_LOCKED:'Ainda não cumpre os requisitos ou já possui uma forma.',
 INVALID_CONFIRMATION:'Confirmação inválida ou expirada. Abra nova prévia.',
 CONFLICT_RETRY:'A criatura mudou simultaneamente. Tente novamente.',
};
function criarHandlersCuidados({servico=padrao,resolverContexto=resolverContextoExplorador,consultas=criarConsultas(),resolverMembro=resolverMembroCriatura}={}){
 async function handleDesenvolvimento(sock,msg,jid,command,arg='',dependencias={}){
  const responder=(text)=>sock.sendMessage(jid,{text},{quoted:msg});
  const feedback=(result)=>responder(formatarFeedbackCriatura((statuses[result.status]||'Não consegui concluir a ação.')+(result.remainingMs?' '+formatarDuracao(result.remainingMs):''),'aviso'));
  const help=()=>responder(formatarCartaoCriatura('🐾 DESENVOLVIMENTO',['!cuidarcriatura <número> [alimentar/banhar/brincar/descansar/curar]','!apelidocriatura <número> <nome>','!tutorcriatura <número> convidar @membro','!tutorcriatura aceitar <código>','!evoluircriatura <número>','Use !criaturas para ver os números.']));
  try{
   const ctx=await resolverContexto(msg,jid,dependencias.identityContext||null);
   if(!ctx)return feedback({status:'CREATURE_NOT_FOUND'});
   const parts=String(arg||'').trim().split(/\s+/u).filter(Boolean);
   if(command==='tutor'&&parts[0]==='meus'){
    const r=await servico.meusTutorados(ctx);if(r.status!=='OK')return feedback(r);
    return responder(formatarCartaoCriatura('🤝 MEUS TUTORADOS',r.rows.length?r.rows.flatMap(x=>[textoSeguro(x.nickname||obterEspeciePorId(x.speciesId)?.name||'Criatura',40),'!cuidarcriatura tutor '+x.code+' <ação>','!tutorcriatura sair '+x.code,'']):['Você não é tutor de nenhuma criatura neste grupo.']));
   }
   if(command==='tutor'&&['aceitar','sair'].includes(parts[0])){
    if(parts.length!==2||!codeValid(parts[1]))return help();
    const r=await (parts[0]==='aceitar'?servico.aceitarTutor(ctx,parts[1].toLowerCase()):servico.sairTutor(ctx,parts[1].toLowerCase()));
    if(!['TUTOR_ACCEPTED','TUTOR_LEFT'].includes(r.status))return feedback(r);
    return responder(formatarFeedbackCriatura(r.status==='TUTOR_ACCEPTED'?'Tutoria aceita. Use !cuidarcriatura tutor '+r.code+' <ação>.':'Você deixou a tutoria.','sucesso'));
   }
   if(command==='care'&&parts[0]==='tutor'){
    if(parts.length!==3||!codeValid(parts[1]))return help();
    const r=await servico.cuidar(ctx,{tutorCode:parts[1].toLowerCase(),action:parts[2].toLowerCase(),requestId:String(msg?.key?.id||'')});
    return r.status==='CARED'?responder(formatarFeedbackCriatura('Cuidado realizado. O vínculo do proprietário não foi alterado.','sucesso')):feedback(r);
   }
   const index=interpretarIndice(parts[0]);if(!index)return help();
   const creature=(await consultas.consultarCriaturaPorIndice(ctx.ownerKey,ctx.groupId,index)).criatura;
   if(!creature)return feedback({status:'CREATURE_NOT_FOUND'});
   const id=creature.creatureId;
   if(command==='nickname'){
    const r=await servico.apelidar(ctx,id,parts.slice(1).join(' '));
    return r.status==='RENAMED'?responder(formatarFeedbackCriatura('Apelido atualizado para '+textoSeguro(r.creature.nickname,20)+'.','sucesso')):feedback(r);
   }
   if(command==='care'){
    if(parts.length===1){
     const r=await servico.consultar(ctx,id);if(r.status!=='OK')return feedback(r);
     const lines=[textoSeguro(r.creature.nickname||obterEspeciePorId(r.creature.speciesId)?.name,40),r.humor,'Temperamento: '+r.temperamento,'Vínculo: '+r.bond+'%',''];
     for(const [key,label] of Object.entries(labels)){const n=r.care[key];lines.push(label+': '+Math.round(n)+'%','█'.repeat(Math.floor(n/10))+'░'.repeat(10-Math.floor(n/10)));}
     lines.push('','Escolha: '+Object.keys(ACOES).join(' · '),'!cuidarcriatura '+index+' alimentar','Cuidados gratuitos e opcionais.');
     return responder(formatarCartaoCriatura('💚 BEM-ESTAR',lines));
    }
    if(parts.length!==2)return help();
    const r=await servico.cuidar(ctx,{creatureId:id,action:parts[1].toLowerCase(),requestId:String(msg?.key?.id||'')});
    return r.status==='CARED'?responder(formatarFeedbackCriatura('Cuidado realizado! Vínculo +'+r.bondGain+'%. Consulte !cuidarcriatura '+index+'.','sucesso')):feedback(r);
   }
   if(command==='tutor'){
    if(parts.length===1){
     const r=await servico.consultar(ctx,id);if(r.status!=='OK')return feedback(r);
     const tutors=r.creature.careTutors||[],invites=(r.creature.careInvites||[]).filter(x=>new Date(x.expiresAt)>new Date());
     return responder(formatarCartaoCriatura('🤝 TUTORIA',[tutors.length+'/2 tutores ativos',...tutors.map(t=>'Tutor ativo · código '+t.code),...invites.map(t=>'Convite pendente · código '+t.code),'!tutorcriatura '+index+' convidar @membro','!tutorcriatura '+index+' remover <código>']));
    }
    if(parts[1]==='convidar'){
     const mencoes=extrairMencoesCriatura(msg);if(mencoes.length!==1)return feedback({status:'INVALID_TARGET'});
     const target=await resolverMembro(mencoes[0],sock,ctx.groupId);
     const r=await servico.convidarTutor(ctx,id,target);
     return ['INVITED','INVITE_EXISTS'].includes(r.status)?responder(formatarFeedbackCriatura('Convite válido por até 24h. A pessoa marcada deve aceitar com !tutorcriatura aceitar '+r.code+'.','info')):feedback(r);
    }
    if(parts[1]==='remover'&&codeValid(parts[2])){
     const r=await servico.removerTutor(ctx,id,parts[2].toLowerCase());
     return r.status==='TUTOR_REMOVED'?responder(formatarFeedbackCriatura('Tutor ou convite removido.','sucesso')):feedback(r);
    }
    return help();
   }
   if(command==='evolve'){
    if(parts.length===1){
     const r=await servico.formas(ctx,id);if(r.status!=='OK')return feedback(r);
     const lines=['Nível '+r.creature.level+' · Vínculo '+r.creature.bond+'%',''];
     if(!r.formas.length)lines.push('Esta espécie não possui transformação. Ela continua podendo evoluir em nível e técnicas.');
     for(const f of r.formas)lines.push((f.eligible?'✅':'🔒')+' '+f.nome+' · Nv. '+f.level+' / vínculo '+f.bond+'%','!evoluircriatura '+index+' '+f.id);
     return responder(formatarCartaoCriatura('✨ FORMAS EVOLUTIVAS',lines));
    }
    if(parts.length===3&&parts[1]==='confirmar'&&codeValid(parts[2])){
     const r=await servico.confirmarEvolucao(ctx,id,parts[2].toLowerCase());
     if(r.status!=='EVOLVED')return feedback(r);
     const especie=obterEspeciePorId(r.creature.speciesId);
     return enviarFichaComArte(sock,jid,msg,especie.speciesId,montarFichaIndividual(r.creature,especie),{formId:r.form.id});
    }
    if(parts.length!==2)return help();
    const r=await servico.prepararEvolucao(ctx,id,parts[1].toLowerCase());
    if(r.status!=='EVOLUTION_PREVIEW')return feedback(r);
    return responder(formatarCartaoCriatura('✨ PRÉVIA DE EVOLUÇÃO',[r.form.nome,'Atributos-base: vigor '+r.stats.vigor+' · ataque '+r.stats.attack,'Defesa '+r.stats.defense+' · agilidade '+r.stats.agility,'Base total permanece 200. XP, vínculo e identidade preservados.','A escolha é definitiva; validade de 10 minutos.','!evoluircriatura '+index+' confirmar '+r.offer.token]));
   }
   return help();
  }catch(error){logError('TicoCriaturas.desenvolvimento',error);return responder(formatarFeedbackCriatura('Não consegui executar esta ação agora.','erro'));}
 }
 return {handleDesenvolvimento};
}
module.exports={criarHandlersCuidados,...criarHandlersCuidados()};
