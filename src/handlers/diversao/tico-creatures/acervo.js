'use strict';
const {resolverContextoExplorador}=require('./consultas');
const {resolveVerifiedUserContext}=require('../../../services/tico-user-identity-context');
const {resolveMessageIdentity,normalizarJidUsuario,isGroupJid,getSenderJid}=require('../../../utils/identity');
const {criarAcervo}=require('../../../utils/games/tico-creatures/acervo');
const {formatarCartaoCriatura,formatarFeedbackCriatura,textoSeguro}=require('./mensagens');
const {logError}=require('../../../utils/logging');
const acervo=criarAcervo();
function criarHandlersAcervo({service=acervo,identify=resolveVerifiedUserContext,context=resolverContextoExplorador,resolveMessage=resolveMessageIdentity}={}){
 async function handleAcervoCriatura(sock,msg,jid,arg='',dependencies={}){
  const send=text=>sock.sendMessage(jid,{text},{quoted:msg});
  try{
   const group=isGroupJid(jid);
   let ownerKey;
   if(group)ownerKey=(await context(msg,jid,dependencies.identityContext||null))?.ownerKey;
   else {
    const raw=normalizarJidUsuario(getSenderJid(msg));
    if(!raw||normalizarJidUsuario(jid)!==raw||msg?.key?.fromMe)return send(formatarFeedbackCriatura('Identidade indisponível.','aviso'));
    const resolved=await resolveMessage(msg,{strict:true});
    if(resolved&&!resolved.identityUnavailable&&normalizarJidUsuario(resolved.senderJid)===raw)ownerKey=resolved.canonicalUserId;
   }
   if(!ownerKey)return send(formatarFeedbackCriatura('Não consegui confirmar sua identidade.','aviso'));
   const person=await identify(ownerKey,{strict:true});
   if(person.id!==ownerKey)return send(formatarFeedbackCriatura('Identidade divergente.','aviso'));
   const rawPage=String(arg||'').trim(),page=rawPage?Number(rawPage):1;
   if(rawPage&&!/^\d{1,4}$/u.test(rawPage))return send(formatarFeedbackCriatura('Use !acervocriatura [página].','aviso'));
   const result=await service.consultar(person,group?jid:null,page);
   if(result.status==='UNAVAILABLE')return send(formatarFeedbackCriatura('O acervo histórico ainda não foi disponibilizado. Os dados antigos não são convertidos automaticamente.','info'));
   if(result.status!=='OK')return send(formatarFeedbackCriatura('Não consegui consultar esta página.','aviso'));
   const lines=[group?'Acervo histórico deste grupo.':'Acervo histórico global, sem associação automática a grupos.','Registros preservados, sem conversão de espécies ou saldo.',''];
   if(!result.records.length)lines.push('Nenhum registro histórico disponível nesta página.');
   for(const record of result.records){
    for(const p of record.pets)lines.push('• '+textoSeguro(p.name,35)+' · Nv. '+p.level+' · '+p.origin);
    if(record.additionalPets)lines.push('+'+record.additionalPets+' cópias preservadas no arquivo.');
    if(record.items.length)lines.push('Itens: '+record.items.map(x=>textoSeguro(x.key,20)+' × '+x.quantity).join(' · '));
    if(record.globalInventoryCandidates)lines.push('Itens globais antigos preservados para revisão.');
    if(record.training)lines.push('Treinamento antigo preservado.');if(record.shelter)lines.push('Registro de abrigo preservado.');
    lines.push('');
   }
   lines.push('Página '+page+'/'+result.pages,'As cópias antigas podem representar o mesmo indivíduo.','!menucriaturas · Novo sistema');
   return send(formatarCartaoCriatura('📜 ACERVO CLÁSSICO',lines));
  }catch(error){logError('TicoCriaturas.acervo',error);return send(formatarFeedbackCriatura('Não consegui acessar o acervo com segurança.','erro'));}
 }
 return {handleAcervoCriatura};
}
module.exports={criarHandlersAcervo,...criarHandlersAcervo()};
