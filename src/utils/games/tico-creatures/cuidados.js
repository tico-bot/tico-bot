'use strict';
const crypto=require('node:crypto');
const Creature=require('../../../models/games/tico-creatures/Creature');
const {normalizarContexto,filtroRevisao,lerDocumento}=require('./contexto');
const {normalizarJidUsuario}=require('../../identity');
const {hojeStr}=require('../../tempo');
const {criarRewardId}=require('./recompensas');
const {ACOES,COOLDOWN,MAX_DAILY,BOND_OWNER,resumirCuidados}=require('./cuidados-regras');
const {ITENS}=require('../../../config/tico-creatures/economia');
const {obterFormas,obterForma,temperamentoPorId,atributosBaseCriatura}=require('../../../config/tico-creatures/desenvolvimento');
const MAX_CAS=12,TUTOR_LIMIT=2,INVITE_MS=24*60*60*1000,EVOLUTION_MS=10*60*1000;
function criarServicoCuidados({CreatureModel=Creature,now=()=>new Date(),isEnabled=()=>true,token=()=>crypto.randomBytes(6).toString('hex'),session=null}={}){
 const ownerFilter=(ctx,id)=>({...normalizarContexto(ctx.ownerKey,ctx.groupId),creatureId:String(id||'').trim()});
 const tutorFilter=(ctx,code)=>({groupId:normalizarContexto(ctx.ownerKey,ctx.groupId).groupId,careTutors:{$elemMatch:{actorKey:normalizarJidUsuario(ctx.ownerKey),code:String(code)}}});
 const inviteFilter=(ctx,code)=>({groupId:normalizarContexto(ctx.ownerKey,ctx.groupId).groupId,careInvites:{$elemMatch:{actorKey:normalizarJidUsuario(ctx.ownerKey),code:String(code),expiresAt:{$gt:new Date(now())}}}});
 async function mutate(filter,prepare){
  if((await isEnabled(filter.groupId))!==true)return {status:'FEATURE_DISABLED'};
  for(let i=0;i<MAX_CAS;i++){
   const query=CreatureModel.findOne(filter);
   const row=await lerDocumento(session?query.session(session):query);
   if(!row)return {status:'CREATURE_NOT_FOUND'};
   const next=prepare(row,new Date(now()));
   if(!next.set)return next;
   const revision=Number.isSafeInteger(row.progressionRevision)?row.progressionRevision:0;
   const changed=await lerDocumento(CreatureModel.findOneAndUpdate({...filter,creatureId:row.creatureId,ownerKey:row.ownerKey,progressionRevision:filtroRevisao(revision)},{$set:next.set,$inc:{progressionRevision:1}},{returnDocument:'after',runValidators:true,...(session?{session}:{})}));
   if(changed)return {...next.result,status:next.status,creature:changed};
  }
  return {status:'CONFLICT_RETRY'};
 }
 async function consultar(ctx,id){
  const filter=ownerFilter(ctx,id);
  if((await isEnabled(filter.groupId))!==true)return {status:'FEATURE_DISABLED'};
  const creature=await lerDocumento(CreatureModel.findOne(filter));
  return creature?{status:'OK',creature,...resumirCuidados(creature,new Date(now()))}:{status:'CREATURE_NOT_FOUND'};
 }
 async function cuidar(ctx,{creatureId=null,tutorCode=null,action,requestId,itemId=null}){
  if(itemId&&(!session||tutorCode||!Object.hasOwn(ITENS,itemId)||ITENS[itemId].care!==action))return {status:'INVALID_ACTION'};
  if(!Object.hasOwn(ACOES,action)||typeof requestId!=='string'||!requestId)return {status:'INVALID_ACTION'};
  const actor=normalizarJidUsuario(ctx.ownerKey);
  const filter=tutorCode?tutorFilter(ctx,tutorCode):ownerFilter(ctx,creatureId);
  return mutate(filter,(row,date)=>{
   const receipt=criarRewardId({sourceType:'CARE',sourceId:requestId,ownerKey:actor,groupId:row.groupId,creatureId:row.creatureId,rewardType:'CARE'});
   if((row.careReceipts||[]).includes(receipt))return {status:'REPLAYED'};
   const day=hojeStr(date),count=row.careDay===day?(Number(row.careCount)||0):0;
   if(count>=MAX_DAILY)return {status:'DAILY_LIMIT'};
   const last=row.careLastActions instanceof Map?Object.fromEntries(row.careLastActions):{...(row.careLastActions||{})};
   const previous=last[action]?new Date(last[action]).getTime():0;
   if(previous&&date.getTime()-previous<COOLDOWN)return {status:'COOLDOWN',remainingMs:Math.max(0,previous+COOLDOWN-date.getTime())};
   const summary=resumirCuidados(row,date),care=summary.care,rule=ACOES[action];
   if(care[rule.field]>=100)return {status:'NO_CHANGE'};
   if(rule.energyCost && care.energy<rule.energyCost+5)return {status:'LOW_ENERGY'};
   care[rule.field]=Math.min(100,care[rule.field]+rule.amount+(itemId?ITENS[itemId].bonus:0));
   if(rule.energyCost)care.energy-=rule.energyCost;
   const bond=Math.min(100,summary.bond+(actor===row.ownerKey?BOND_OWNER:0));
   return {status:'CARED',set:{careState:care,bond,temperamentId:summary.temperamentId,careDay:day,careCount:count+1,careLastActions:{...last,[action]:date},careReceipts:[...(row.careReceipts||[]),receipt].slice(-128)},result:{bondGain:bond-summary.bond,care}};
  });
 }
 async function apelidar(ctx,id,nome){
  const nick=String(nome||'').normalize('NFC').trim();
  if(nick.length<2||nick.length>20||/[\u0000-\u001f\u007f*_~]/u.test(nick))return {status:'INVALID_NICKNAME'};
  return mutate(ownerFilter(ctx,id),row=>row.nickname===nick?{status:'NO_CHANGE'}:{status:'RENAMED',set:{nickname:nick}});
 }
 async function convidarTutor(ctx,id,target){
  const actorKey=normalizarJidUsuario(target);if(!actorKey||actorKey===normalizarJidUsuario(ctx.ownerKey))return {status:'INVALID_TARGET'};
  return mutate(ownerFilter(ctx,id),(row,date)=>{
   const tutors=row.careTutors||[],invites=(row.careInvites||[]).filter(i=>new Date(i.expiresAt)>date);
   if(tutors.some(x=>x.actorKey===actorKey))return {status:'ALREADY_TUTOR'};
   if(tutors.length>=TUTOR_LIMIT||invites.length>=TUTOR_LIMIT)return {status:'TUTOR_LIMIT'};
   const existing=invites.find(x=>x.actorKey===actorKey);
   if(existing)return {status:'INVITE_EXISTS',code:existing.code};
   const code=token();
   return {status:'INVITED',result:{code},set:{careInvites:[...invites,{actorKey,code,expiresAt:new Date(date.getTime()+INVITE_MS)}]}};
  });
 }
 async function aceitarTutor(ctx,code){
  return mutate(inviteFilter(ctx,code),(row,date)=>{
   const actor=normalizarJidUsuario(ctx.ownerKey);
   const invite=(row.careInvites||[]).find(i=>i.actorKey===actor&&i.code===code&&new Date(i.expiresAt)>date);
   if(!invite)return {status:'INVALID_INVITE'};
   const tutors=row.careTutors||[];
   if(tutors.length>=TUTOR_LIMIT)return {status:'TUTOR_LIMIT'};
   if(tutors.some(t=>t.actorKey===actor))return {status:'ALREADY_TUTOR'};
   return {status:'TUTOR_ACCEPTED',result:{code},set:{careTutors:[...tutors,{actorKey:actor,code,grantedAt:date}],careInvites:(row.careInvites||[]).filter(i=>i.code!==code)}};
  });
 }
 async function removerTutor(ctx,id,code){
  return mutate(ownerFilter(ctx,id),row=>{
   const tutors=(row.careTutors||[]).filter(t=>t.code!==code),invites=(row.careInvites||[]).filter(t=>t.code!==code);
   if(tutors.length===(row.careTutors||[]).length&&invites.length===(row.careInvites||[]).length)return {status:'NOT_FOUND'};
   return {status:'TUTOR_REMOVED',set:{careTutors:tutors,careInvites:invites}};
  });
 }
 async function sairTutor(ctx,code){
  return mutate(tutorFilter(ctx,code),row=>({status:'TUTOR_LEFT',set:{careTutors:(row.careTutors||[]).filter(t=>t.code!==code)}}));
 }
 async function meusTutorados(ctx){
  const c=normalizarContexto(ctx.ownerKey,ctx.groupId);
  if((await isEnabled(c.groupId))!==true)return {status:'FEATURE_DISABLED'};
  const rows=await CreatureModel.find({groupId:c.groupId,'careTutors.actorKey':c.ownerKey}).select('speciesId nickname careTutors').limit(50).lean();
  return {status:'OK',rows:rows.map(r=>({speciesId:r.speciesId,nickname:r.nickname,code:r.careTutors.find(t=>t.actorKey===c.ownerKey)?.code}))};
 }
 const eligible=(row,form)=>!row.currentFormId||row.currentFormId==='base'?Number(row.level)>=form.level&&Number(row.bond)>=form.bond:false;
 async function formas(ctx,id){
  const result=await consultar(ctx,id);if(result.status!=='OK')return result;
  const row=result.creature;
  return {status:'OK',creature:row,formas:obterFormas(row.speciesId).map(f=>({...f,eligible:eligible(row,f)}))};
 }
 async function prepararEvolucao(ctx,id,formId){
  return mutate(ownerFilter(ctx,id),(row,date)=>{
   const form=obterForma(row.speciesId,formId);if(!form)return {status:'FORM_NOT_FOUND'};
   if(!eligible(row,form))return {status:'FORM_LOCKED'};
   const offer={formId:form.id,token:token(),expiresAt:new Date(date.getTime()+EVOLUTION_MS)};
   return {status:'EVOLUTION_PREVIEW',result:{offer,form,stats:atributosBaseCriatura({...row,currentFormId:form.id})},set:{evolutionOffer:offer}};
  });
 }
 async function confirmarEvolucao(ctx,id,code){
  return mutate(ownerFilter(ctx,id),(row,date)=>{
   const offer=row.evolutionOffer;
   if(!offer?.token||offer.token!==code||new Date(offer.expiresAt)<=date)return {status:'INVALID_CONFIRMATION'};
   const form=obterForma(row.speciesId,offer.formId);
   if(!form||!eligible(row,form))return {status:'FORM_LOCKED'};
   return {status:'EVOLVED',result:{form},set:{currentFormId:form.id,evolutionOffer:{},evolutionHistory:[...(row.evolutionHistory||[]),{fromFormId:'base',toFormId:form.id,changedAt:date,source:'PROGRESSION',ownerKey:row.ownerKey}]}};
  });
 }
 return {consultar,cuidar,apelidar,convidarTutor,aceitarTutor,removerTutor,sairTutor,meusTutorados,formas,prepararEvolucao,confirmarEvolucao};
}
module.exports={criarServicoCuidados,MAX_DAILY,TUTOR_LIMIT};
