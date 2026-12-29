'use strict';
const {createHash,randomUUID}=require('node:crypto');
const Lembrete=require('../../models/Lembrete');
const {validGroupId}=require('../tico-group-panel-access');
const {fail,agendaIdentity,authorizeAgendaGroup,checkAgendaBlocked}=require('./agenda-access');
const {DAY,MIN,cleanText,recurrence,nextFuture,formatWhen}=require('./agenda-time');
const {formatarCartaoTicoOrnamentado}=require('../tico-messages/formatting');
const LIMIT=10,MAX_ATTEMPTS=5,LEASE=2*MIN,KEEP=30*DAY,MAX_LATE=DAY;
const active={$or:[{status:{$in:['pending','claimed','sending']}},{status:{$exists:false},enviado:{$ne:true}}]};
const current={$or:[{status:'pending'},{status:{$exists:false},enviado:{$ne:true}}]};
const personal={$or:[{kind:'personal'},{kind:{$exists:false}}]};
const validId=id=>typeof id==='string'&&/^[a-f0-9]{24}$/i.test(id);
const digest=(...parts)=>createHash('sha256').update(JSON.stringify(parts)).digest('hex');
function stateOf(row){return row.status||(row.enviado?'sent':'pending');}
function scopeQuery(person,chat){
 return {$and:[{idWhatsApp:{$in:person.aliases},idChat:validGroupId(chat)?chat:{$in:person.aliases}},personal]};
}
function dto(row){return {id:String(row._id),code:String(row._id).slice(-8),text:row.texto,when:row.quando,status:stateOf(row),recurrence:row.recurrence||'none',remaining:row.remaining||1,group:validGroupId(row.idChat),error:row.lastError||null};}
function createReminderService({Model=Lembrete,now=()=>new Date(),identity=agendaIdentity,groupAccess=authorizeAgendaGroup,blocked=checkAgendaBlocked}={}){
 let init;function indexes(){return init||(init=Promise.resolve(Model.createIndexes?.()).catch(e=>{init=null;throw e;}));}
 async function list(person,chat,{history=false}={}){
   const scope=scopeQuery(person,chat),filter=history?scope:{$and:[scope,active]};
   const rows=await Model.find(filter).sort(history?{quando:-1,_id:-1}:{quando:1,_id:1}).limit(history?40:LIMIT).lean();return rows.map(dto);
 }
 async function create({person,chat,text,when,frequency='none',count=1,requestId}){
   const time=now(),date=when instanceof Date?when:new Date(when);
   if(!Number.isFinite(date.getTime())||date<new Date(time.getTime()+MIN-1000)||date>new Date(time.getTime()+30*DAY))fail(400,'Escolha um horário de um minuto até 30 dias no futuro.');
   const group=validGroupId(chat),dest=group?chat:person.id;
   if(!group&&!person.aliases.includes(chat))fail(403,'Destino privado inválido.');
   const textValue=cleanText(text,300),repeat=recurrence(frequency,count);
   if(typeof requestId!=='string'||requestId.length<1||requestId.length>160)fail(400,'Identificador da solicitação inválido.');
   await indexes();
   const key=digest('reminder',person.id,dest,requestId);
   const previous=await Model.findOne({requestKey:key,idWhatsApp:{$in:person.aliases}}).lean();if(previous){if(!['pending','claimed','sending'].includes(stateOf(previous)))fail(409,'Este lembrete já foi processado.');return dto(previous);}
   for(let attempt=0;attempt<=LIMIT;attempt++){
     const rows=await Model.find({$and:[{idWhatsApp:{$in:person.aliases}},active,personal]}).select('slot').limit(LIMIT+1).lean();
     if(rows.length>=LIMIT)fail(409,'Você já tem dez lembretes pendentes.');
     const occupied=new Set(rows.map(r=>r.slot)),legacy=rows.filter(r=>!Number.isInteger(r.slot)).length;let slot=legacy;while(occupied.has(slot))slot++;
     if(slot>=LIMIT)fail(409,'Limite de lembretes atingido.');
     try{return dto(await Model.create({idWhatsApp:person.id,idChat:dest,texto:textValue,quando:date,...repeat,slot,requestKey:key,status:'pending',kind:'personal'}));}
     catch(e){if(e.code!==11000)throw e;const repeat=await Model.findOne({requestKey:key}).lean();if(repeat)return dto(repeat);}
   }
   fail(409,'A agenda foi alterada. Tente novamente.');
 }
 async function cancel(person,chat,id){
   if(!validId(id))fail(400,'Identificador inválido.');
   const time=now();
   const result=await Model.updateOne({$and:[scopeQuery(person,chat),{_id:id},{$or:[{status:{$in:['pending','claimed']}},{status:{$exists:false},enviado:{$ne:true}}]}]},
     {$set:{status:'cancelled',enviado:true,finishedAt:time,purgeAt:new Date(time.getTime()+KEEP)},$unset:{slot:1,claimToken:1,leaseUntil:1}});
   if(!result.matchedCount)fail(409,'Lembrete indisponível ou já em envio.');
 }
 async function reschedule(person,chat,id,when){
   if(!validId(id))fail(400,'Identificador inválido.');const time=now();
   if(!(when instanceof Date)||when<new Date(time.getTime()+MIN-1000)||when>new Date(time.getTime()+30*DAY))fail(400,'Escolha um horário válido.');
   const result=await Model.updateOne({$and:[scopeQuery(person,chat),{_id:id},current]},
     {$set:{quando:when,status:'pending',tentativas:0,enviado:false},$unset:{nextAttemptAt:1,lastError:1}});
   if(!result.matchedCount)fail(409,'Lembrete indisponível ou já em processamento.');
 }
 async function enqueueEvent({event,recipient=null,when}){
   await indexes();const kind=recipient?'event-private':'event-group';
   const key=digest(kind,String(event._id),event.occurrence,recipient?.id||event.idGrupo);
   const owner=recipient?.id||event.owner,chat=recipient?.id||event.idGrupo;
   try{await Model.updateOne({requestKey:key},{$setOnInsert:{idWhatsApp:owner,idChat:chat,texto:event.title,quando:when,kind,eventId:String(event._id),eventGroup:event.idGrupo,eventOccurrence:event.occurrence,eventRecipient:recipient?.id||null,status:'pending',enviado:false,requestKey:key}},{upsert:true});}
   catch(e){if(e.code!==11000)throw e;}
 }
 async function terminal(row,status,error,token){
   const time=now();
   await Model.updateOne({_id:row._id,claimToken:token},{$set:{status,enviado:true,finishedAt:time,purgeAt:new Date(time.getTime()+KEEP),lastError:error||null},$unset:{slot:1,claimToken:1,leaseUntil:1,nextAttemptAt:1}});
 }
 async function preflight(sock,row,validateEvent){
   const p=await identity(row.idWhatsApp);
   await blocked(p);
   if(row.kind==='event-group'||row.kind==='event-private'){
     if(typeof validateEvent!=='function')fail(503,'Agenda de eventos indisponível.');
     return validateEvent(sock,row,p);
   }
   if(validGroupId(row.idChat))await groupAccess(sock,row.idChat,p,{admin:true,send:true});
   else if(!p.aliases.includes(row.idChat)&&p.id!==row.idChat)fail(403,'Destino privado não verificado.');
   return {jid:row.idChat,text:'⏰ LEMBRETE',lines:[row.texto,'Agendado para: '+formatWhen(row.quando)]};
 }
 async function processDue(sock,{validateEvent,isCurrent=()=>true}={}){
   if(!sock?.user||typeof sock.sendMessage!=='function'||!isCurrent())return {sent:0};
   const time=now();
   // Envio iniciado não é repetido após crash: não é possível saber se o WhatsApp recebeu.
   await Model.updateMany({status:'sending',sendingAt:{$lte:new Date(time.getTime()-LEASE)}},{$set:{status:'uncertain',enviado:true,finishedAt:time,purgeAt:new Date(time.getTime()+KEEP),lastError:'Envio não confirmado. Confira o WhatsApp.'},$unset:{slot:1,claimToken:1,leaseUntil:1}});
   const eligibility={$and:[{quando:{$lte:time}},{$or:[current,{status:'claimed',leaseUntil:{$lte:time}}]},{$or:[{nextAttemptAt:{$exists:false}},{nextAttemptAt:null},{nextAttemptAt:{$lte:time}}]}]};
   const rows=await Model.find(eligibility).sort({quando:1,_id:1}).limit(20).lean();
   let sent=0;
   for(const row of rows){
     if(!isCurrent())break;
     const token=randomUUID(),claimed=await Model.findOneAndUpdate({$and:[{_id:row._id},eligibility]},{$set:{status:'claimed',claimToken:token,leaseUntil:new Date(now().getTime()+LEASE)}},{returnDocument:'after'}).lean();
     if(!claimed)continue;
     if(now().getTime()-new Date(row.quando).getTime()>MAX_LATE){
       const next=nextFuture(new Date(row.quando),row.recurrence||'none',row.remaining||1,now());
       if(next&&(!row.kind||row.kind==='personal'))await Model.updateOne({_id:row._id,status:'claimed',claimToken:token},{$set:{...next,status:'pending',enviado:false,tentativas:0,lastError:'Ocorrências vencidas foram puladas.'},$unset:{claimToken:1,leaseUntil:1,nextAttemptAt:1}});
       else await terminal(row,'expired','Horário expirado enquanto o Tico estava indisponível.',token);
       continue;
     }
     let delivery;
     try{if((row.tentativas||0)>=MAX_ATTEMPTS)fail(403,'Limite de tentativas atingido.');delivery=await preflight(sock,claimed,validateEvent);}
     catch(e){
       const attempts=(row.tentativas||0)+1;
       if(e.status===403||e.status===404||attempts>=MAX_ATTEMPTS){await terminal(row,e.status===403?'cancelled':'failed',e.status===403?'Autorização de envio indisponível.':'Não foi possível entregar.',token);continue;}
       await Model.updateOne({_id:row._id,status:'claimed',claimToken:token},{$set:{status:'pending',nextAttemptAt:new Date(now().getTime()+Math.min(15,2**attempts)*MIN),lastError:'Envio adiado: autorização indisponível.'},$inc:{tentativas:1},$unset:{claimToken:1,leaseUntil:1}});
       continue;
     }
     if(!isCurrent())continue;
     const reserved=await Model.updateOne({_id:row._id,status:'claimed',claimToken:token,leaseUntil:{$gt:now()}},{$set:{status:'sending',sendingAt:now()}});
     if(!reserved.matchedCount)continue;
     if(!isCurrent()){await terminal(row,'uncertain','Conexão encerrada durante a entrega.',token);continue;}
     try{
       const msg=await sock.sendMessage(delivery.jid,{text:formatarCartaoTicoOrnamentado(delivery.text,delivery.lines)});
       if(!msg?.key?.id)throw new Error('UNCONFIRMED');
     }catch{await terminal(row,'uncertain','Envio não confirmado. Confira o WhatsApp.',token);continue;}
     sent++;
     const next=nextFuture(new Date(row.quando),row.recurrence||'none',row.remaining||1,now());
     if(next&&(!row.kind||row.kind==='personal')){
       await Model.updateOne({_id:row._id,status:'sending',claimToken:token},{$set:{...next,status:'pending',enviado:false,tentativas:0,lastError:null},$unset:{claimToken:1,leaseUntil:1,nextAttemptAt:1,sendingAt:1}});
     }else await terminal(row,'sent',null,token);
   }
   return {sent};
 }
 return {list,create,cancel,reschedule,enqueueEvent,processDue};
}
module.exports={LIMIT,digest,dto,createReminderService,reminders:createReminderService()};
