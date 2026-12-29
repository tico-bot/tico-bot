'use strict';

const {validGroupId}=require('../tico-group-panel-access');
const {DAY}=require('./agenda-time');
const {gameLines,textCard,nativeCard,interactions}=require('../../handlers/diversao/community-games-view');
const {sendNativeFlowMenu}=require('../tico-messages/native-flow');

const TICK_MS=5000, BACKOFF_MS=15000, NOTICE_MAX_AGE=60000, LIMIT=20;

// Same card renderer/prefix as the command path. The notice was already reserved
// durably: never retry or switch transport after an ambiguous send.
async function deliverCommunityNotice(sock,group,result){
 const prefix=require('../../utils/persistence').getPrefix(group);
 const g=result.game,kind=g.kind,lines=gameLines(kind,result,prefix,'automatic');
 const native=nativeCard(kind,lines,g.board,interactions(kind,result,'automatic'));
 if(native)return sendNativeFlowMenu(sock,group,native);
 const message=await sock.sendMessage(group,{text:textCard(kind,lines,g.board)});
 return Boolean(message?.key?.id);
}
function createCommunityGameLifecycle({Model,now,identity,access,prune,dto,active,finishRound,updateAutoDue,allAnswered,indexes,deliver=deliverCommunityNotice}){
 const expiredNotice=(s,time)=>!s.notice||time-s.notice.createdAt>NOTICE_MAX_AGE||s.code!==s.notice.code||
   s.index!==s.notice.targetIndex||s.status!==s.notice.targetStatus||
   (s.status==='playing'&&time>=s.deadline);
 const eligiblePlayers=s=>s.players.filter(p=>!p.left);
 async function authorize(sock,group,state){
  if(!validGroupId(group))return null;
  const players=eligiblePlayers(state),owner=players.find(p=>p.id===state.owner);
  const candidates=[...(owner?[owner]:[]),...players.filter(p=>p!==owner)].slice(0,5);
  for(const candidate of candidates){
   try{
    const person=await identity(candidate.id,{strict:true});
    const context=await access(sock,group,person,{full:true,send:true});
    const checked=structuredClone(state);prune(checked,context.metadata);
    if(checked.players.some(p=>!p.left))return {person,context,checked};
   }catch(error){
    // A departure/plan change may exclude a participant; no send without fresh access.
    if(error?.status!==403&&error?.status!==404)throw error;
   }
  }
  return null;
 }
 function save(row,state,time){
  return Model.updateOne({_id:row._id,revision:row.revision},{$set:{state,purgeAt:new Date(time+DAY)},$inc:{revision:1}});
 }
 function terminal(s,time){
  s.status='expired';s.deadline=time;delete s.autoDueAt;
  if(s.notice?.status==='pending')s.notice.status='skipped';
 }
 async function dueRound(sock,row,isCurrent){
  let time=now(),s=structuredClone(row.state);
  if(!active(s)||!isCurrent())return false;
  if(time>=s.hardEnd||s.status==='lobby'&&time>=s.deadline||!eligiblePlayers(s).length){
   terminal(s,time);return Boolean((await save(row,s,time)).matchedCount);
  }
  if(s.status!=='playing'||time<s.deadline&&!allAnswered(s)){
   // Lazily populate the deadline for active documents from before this release.
   updateAutoDue(s,time);await save(row,s,time);return false;
  }
  let verified;
  try{verified=await authorize(sock,row._id,s);}catch{/* retry with bounded backoff until match expires */}
  if(!isCurrent())return false;
  time=now();
  if(time>=s.hardEnd){terminal(s,time);return Boolean((await save(row,s,time)).matchedCount);}
  if(!verified){s.autoDueAt=Math.min(s.hardEnd,time+BACKOFF_MS);await save(row,s,time);return false;}
  s=verified.checked;
  if(!eligiblePlayers(s).length){terminal(s,time);return Boolean((await save(row,s,time)).matchedCount);}
  if(time<s.deadline&&!allAnswered(s)){updateAutoDue(s,time);await save(row,s,time);return false;}
  const completed=s.index+1,reason=time>=s.deadline?'Tempo encerrado.':'Todos os participantes responderam.';
  finishRound(s,time);updateAutoDue(s,time);
  // Transition and its bounded notice are committed in the same CAS.
  s.notice={id:s.code+':'+completed,code:s.code,completed,targetIndex:s.index,targetStatus:s.status,
   status:'pending',createdAt:time,retryAt:time,reason};
  return Boolean((await save(row,s,time)).matchedCount);
 }
 async function settleNotice(row,status){
  return Model.updateOne({_id:row._id,'state.notice.id':row.state.notice.id,'state.notice.status':'sending'},
   {$set:{'state.notice.status':status,'state.notice.finishedAt':now()},$inc:{revision:1}});
 }
 async function deliverNotice(sock,row,isCurrent){
  if(!isCurrent())return false;
  const s=row.state,n=s.notice;
  if(n?.status!=='pending')return false;
  if(expiredNotice(s,now())){
   await Model.updateOne({_id:row._id,revision:row.revision,'state.notice.status':'pending'},
    {$set:{'state.notice.status':'skipped','state.notice.finishedAt':now()},$inc:{revision:1}});
   return false;
  }
  let verified;
  try{verified=await authorize(sock,row._id,s);}catch{/* temporary authorization failure */}
  if(!isCurrent())return false;
  if(!verified){
   await Model.updateOne({_id:row._id,revision:row.revision,'state.notice.status':'pending'},
    {$set:{'state.notice.retryAt':now()+BACKOFF_MS},$inc:{revision:1}});
   return false;
  }
  const result=await dto(verified.checked,verified.person,sock,verified.context.metadata,
    n.reason+(s.status==='finished'?' Partida concluída.':' Próxima rodada iniciada.'));
  if(!isCurrent()||expiredNotice(s,now()))return false;
  // Claim immediately before the send. A concurrent command changes revision and
  // invalidates this snapshot, while a second scheduler cannot claim it again.
  const claimed=await Model.updateOne({_id:row._id,revision:row.revision,'state.notice.id':n.id,'state.notice.status':'pending'},
   {$set:{'state.notice.status':'sending','state.notice.sendingAt':now()},$inc:{revision:1}});
  if(!claimed.matchedCount)return false;
  if(!isCurrent()){await settleNotice(row,'uncertain');return false;}
  // Recheck after claiming so a cancellation/new match cannot reuse a stale card.
  const fresh=await Model.findById(row._id).lean();
  if(!fresh||fresh.state.notice?.id!==n.id||fresh.state.notice.status!=='sending'||expiredNotice(fresh.state,now())||!isCurrent()){
   await settleNotice(row,'skipped');return false;
  }
  try{
   const sent=await deliver(sock,row._id,result);
   await settleNotice(row,sent?'sent':'uncertain');return sent===true;
  }catch{await settleNotice(row,'uncertain');return false;}
 }
 async function tick(sock,{isCurrent=()=>true}={}){
  if(!sock?.user||typeof sock.sendMessage!=='function'||!isCurrent())return {advanced:0,sent:0};
  await indexes();if(!isCurrent())return {advanced:0,sent:0};const time=now();let advanced=0,sent=0;
  // Never repeat an in-flight send after a crash/reconnect. It may have arrived.
  await Model.updateMany({'state.notice.status':'sending','state.notice.sendingAt':{$lte:time-NOTICE_MAX_AGE}},
   {$set:{'state.notice.status':'uncertain','state.notice.finishedAt':time},$inc:{revision:1}});
  const due=await Model.find({'state.status':{$in:['lobby','playing']},
   $or:[{'state.autoDueAt':{$lte:time}},{'state.autoDueAt':{$exists:false}}]}).sort({'state.autoDueAt':1,_id:1}).limit(LIMIT).lean();
  for(const row of due){
   if(!isCurrent())break;
   try{if(await dueRound(sock,row,isCurrent))advanced++;}catch(error){console.warn('[Jogos comunitários] Transição pendente:',error?.code||error?.name);}
  }
  if(!isCurrent())return {advanced,sent};
  const pending=await Model.find({'state.notice.status':'pending','state.notice.retryAt':{$lte:now()}})
   .sort({'state.notice.retryAt':1,_id:1}).limit(LIMIT).lean();
  for(const row of pending){
   if(!isCurrent())break;
   try{if(await deliverNotice(sock,row,isCurrent))sent++;}catch(error){console.warn('[Jogos comunitários] Aviso pendente:',error?.code||error?.name);}
  }
  return {advanced,sent};
 }
 return {tick};
}
module.exports={TICK_MS,createCommunityGameLifecycle,deliverCommunityNotice};
