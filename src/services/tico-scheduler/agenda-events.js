'use strict';
const {randomBytes}=require('node:crypto');
const AgendaEvento=require('../../models/groups/AgendaEvento');
const {fail,agendaIdentity,authorizeAgendaGroup,samePerson,personInMetadata}=require('./agenda-access');
const {recurrence,cleanText,dueDate,nextFuture,formatWhen,DAY,MIN,TZ}=require('./agenda-time');
const {digest,reminders}=require('./agenda-reminders');
const EVENT_LIMIT=10,MAX_RESPONSES=200;
const validCode=code=>typeof code==='string'&&/^[a-f0-9]{8}$/i.test(code);
function publicEvent(row,person){
 const responses=row.responses||[],yes=responses.filter(x=>x.state==='yes').length,waiting=responses.filter(x=>x.state==='wait').length,no=responses.filter(x=>x.state==='no').length;
 const mine=person?responses.find(x=>samePerson(x,person)):null;
 return {id:String(row._id),code:row.code,title:row.title,description:row.description||'',startsAt:row.startsAt,capacity:row.capacity,yes,waiting,no,status:row.status,recurrence:row.recurrence,remaining:row.remaining,notifyMinutes:row.notifyMinutes,occurrence:row.occurrence,revision:row.revision,timeZone:TZ,mine:mine?.state||null,notify:mine?.notify||false};
}
function promote(rows,capacity){
 let free=capacity-rows.filter(r=>r.state==='yes').length;
 const queue=rows.filter(r=>r.state==='wait').sort((a,b)=>a.order-b.order);
 for(const item of queue)if(free-->0)item.state='yes';
 return rows;
}
function eventFields(body,now){
 const title=cleanText(body.title,100),description=body.description?cleanText(body.description,300):'',startsAt=dueDate(body.startsAt,now,90);
 const capacity=Number(body.capacity??100),notifyMinutes=Number(body.notifyMinutes??0);
 if(!Number.isInteger(capacity)||capacity<1||capacity>100||![0,15,30,60].includes(notifyMinutes))fail(400,'Confira a capacidade e o horário de aviso.');
 if(notifyMinutes>0&&body.groupNoticeConsent!==true)fail(400,'Confirme o aviso para o grupo.');
 return {title,description,startsAt,capacity,notifyMinutes,...recurrence(body.frequency,body.count,8)};
}
function createEventService({Model=AgendaEvento,now=()=>new Date(),identity=agendaIdentity,groupAccess=authorizeAgendaGroup,queue=reminders}={}){
 let init;function indexes(){return init||(init=Promise.resolve(Model.createIndexes?.()).catch(e=>{init=null;throw e;}));}
 async function create(sock,group,person,body){
   await groupAccess(sock,group,person,{admin:true});await indexes();
   const fields=eventFields(body,now());
   if(typeof body.requestId!=='string'||!body.requestId.length||body.requestId.length>160)fail(400,'Solicitação inválida.');
   const key=digest('event',group,person.id,body.requestId);
   const existing=await Model.findOne({requestKey:key}).lean();if(existing){if(existing.status!=='active')fail(409,'Este evento já foi encerrado.');return publicEvent(existing,person);}
   for(let attempt=0;attempt<=EVENT_LIMIT;attempt++){
     const rows=await Model.find({idGrupo:group,status:'active'}).select('slot').limit(EVENT_LIMIT+1).lean();
     if(rows.length>=EVENT_LIMIT)fail(409,'O grupo já tem dez eventos ativos.');
     const slots=new Set(rows.map(r=>r.slot));let slot=0;while(slots.has(slot))slot++;
     if(slot>=EVENT_LIMIT)fail(409,'Limite de eventos atingido.');
     try{return publicEvent(await Model.create({idGrupo:group,owner:person.id,code:randomBytes(4).toString('hex'),requestKey:key,slot,...fields}),person);}
     catch(e){if(e.code!==11000)throw e;const found=await Model.findOne({requestKey:key}).lean();if(found)return publicEvent(found,person);}
   }
   fail(409,'A agenda foi alterada. Tente novamente.');
 }
 async function list(group,person,{history=false}={}){
   const rows=await Model.find({idGrupo:group,...(history?{}:{status:'active',startsAt:{$gt:now()}})}).sort({startsAt:1}).limit(history?30:EVENT_LIMIT).lean();
   return rows.map(row=>publicEvent(row,person));
 }
 async function read(group,code){if(!validCode(code))fail(400,'Código de evento inválido.');const row=await Model.findOne({idGrupo:group,code:code.toLowerCase()}).lean();if(!row)fail(404,'Evento não encontrado.');return row;}
 async function edit(sock,group,person,code,body){
   await groupAccess(sock,group,person,{admin:true});const old=await read(group,code);
   if(old.status!=='active'||old.startsAt<=now())fail(409,'Este evento não pode mais ser editado.');
   if(body.revision!==old.revision)fail(409,'O evento mudou. Atualize a agenda.');
   const fields=eventFields(body,now());
   // Mudança de data/capacidade exige nova confirmação; invalida notificações da ocorrência anterior.
   const changed=old.startsAt.getTime()!==fields.startsAt.getTime()||old.capacity!==fields.capacity||old.notifyMinutes!==fields.notifyMinutes||old.title!==fields.title||old.description!==fields.description||old.recurrence!==fields.recurrence||old.remaining!==fields.remaining;
   if(!changed)return publicEvent(old,person);
   if(body.resetConsent!==true&&(old.responses||[]).length)fail(409,'Confirme a redefinição das presenças.');
   const result=await Model.findOneAndUpdate({_id:old._id,status:'active',revision:old.revision},{$set:{...fields,owner:person.id,responses:[]},$inc:{revision:1,occurrence:1}},{returnDocument:'after'}).lean();
   if(!result)fail(409,'O evento mudou. Atualize a agenda.');return publicEvent(result,person);
 }
 async function cancel(sock,group,person,code){
   await groupAccess(sock,group,person,{admin:true,full:false});
   const old=await read(group,code),result=await Model.updateOne({_id:old._id,status:'active'},{$set:{status:'cancelled',purgeAt:new Date(now().getTime()+30*DAY)},$inc:{revision:1},$unset:{slot:1}});
   if(!result.matchedCount)fail(409,'Evento já encerrado ou cancelado.');
 }
 async function rsvp(sock,group,person,code,response,notify=false,occurrence=null){
   if(!['yes','no','withdraw'].includes(response)||typeof notify!=='boolean')fail(400,'Resposta inválida.');
   const ctx=await groupAccess(sock,group,person,{full:false});
   for(let attempt=0;attempt<15;attempt++){
     const row=await read(group,code);
     if(row.status!=='active'||row.startsAt<=now()||(occurrence!=null&&row.occurrence!==occurrence))fail(409,'A ocorrência não está disponível.');
     const rows=(row.responses||[]).filter(r=>personInMetadata(r,ctx.metadata)).map(r=>({...r,aliases:[...r.aliases]}));
     const matching=rows.filter(r=>samePerson(r,person));let previous=matching.sort((a,b)=>a.order-b.order)[0];
     if(matching.length>1)for(const duplicate of matching.slice(1))rows.splice(rows.indexOf(duplicate),1);
     if(previous&&response==='withdraw')rows.splice(rows.indexOf(previous),1);
     else if(response!=='withdraw'){
       if(!previous){if(rows.length>=MAX_RESPONSES)fail(409,'Limite de respostas atingido.');previous={id:person.id,aliases:person.aliases,state:'no',order:now().getTime(),notify:false};rows.push(previous);}
       previous.aliases=[...new Set([...previous.aliases,...person.aliases])].slice(0,4);previous.id=person.id;
       if(response==='no'){previous.state='no';previous.notify=false;}
       else{
         if(previous.state==='no'){previous.order=now().getTime();previous.state='wait';}
         previous.notify=notify;
       }
     }
     promote(rows,row.capacity);
     const updated=await Model.findOneAndUpdate({_id:row._id,status:'active',revision:row.revision,occurrence:row.occurrence},{$set:{responses:rows},$inc:{revision:1}},{returnDocument:'after'}).lean();
     if(updated)return publicEvent(updated,person);
   }
   fail(409,'Muitas respostas simultâneas. Tente novamente.');
 }
 async function removeParticipants(group,ids,{botLeft=false}={}){
   const time=now();
   if(botLeft){await Model.updateMany({idGrupo:group,status:'active'},{$set:{status:'cancelled',purgeAt:new Date(time.getTime()+30*DAY)},$inc:{revision:1},$unset:{slot:1}});return;}
   const targets=new Set(ids),rows=await Model.find({idGrupo:group,status:'active'}).limit(EVENT_LIMIT).lean();
   for(const row of rows)for(let attempt=0;attempt<6;attempt++){
     const fresh=await Model.findById(row._id).lean();if(!fresh||fresh.status!=='active')break;
     const filtered=(fresh.responses||[]).filter(r=>!(r.aliases||[r.id]).some(id=>targets.has(id)));
     if(filtered.length===(fresh.responses||[]).length)break;
     const result=await Model.updateOne({_id:row._id,status:'active',revision:fresh.revision},{$set:{responses:promote(filtered,fresh.capacity)},$inc:{revision:1}});if(result.matchedCount)break;
   }
 }
 async function tick(sock,{isCurrent=()=>true}={}){
   if(!isCurrent()||!sock?.user)return;
   const time=now(),over=await Model.find({status:'active',startsAt:{$lte:time}}).sort({startsAt:1}).limit(20).lean();
   for(const row of over){
     const next=nextFuture(row.startsAt,row.recurrence,row.remaining,time);
     const summary={startsAt:row.startsAt,yes:(row.responses||[]).filter(r=>r.state==='yes').length,waiting:(row.responses||[]).filter(r=>r.state==='wait').length};
     if(next)await Model.updateOne({_id:row._id,status:'active',revision:row.revision},{$set:{startsAt:next.quando,remaining:next.remaining,recurrence:next.remaining===1?'none':row.recurrence,responses:[],lastSummary:summary},$inc:{revision:1,occurrence:row.remaining-next.remaining}});
     else await Model.updateOne({_id:row._id,status:'active',revision:row.revision},{$set:{status:'finished',lastSummary:summary,responses:[],purgeAt:new Date(time.getTime()+30*DAY)},$inc:{revision:1},$unset:{slot:1}});
   }
   const due=await Model.find({status:'active',startsAt:{$gt:time,$lte:new Date(time.getTime()+60*MIN)}}).sort({startsAt:1}).limit(20).lean();
   for(const event of due){
     if(!isCurrent())break;
     // Enfileira com chave de ocorrência estável; o worker valida a ocorrência e o destino novamente.
     if(event.notifyMinutes>0&&event.startsAt.getTime()-event.notifyMinutes*MIN<=time.getTime())
       await queue.enqueueEvent({event,when:new Date(event.startsAt.getTime()-event.notifyMinutes*MIN)});
     if(event.startsAt.getTime()-30*MIN<=time.getTime())for(const attendee of (event.responses||[]).filter(r=>r.state==='yes'&&r.notify))
       await queue.enqueueEvent({event,recipient:attendee,when:new Date(event.startsAt.getTime()-30*MIN)});
   }
 }
 async function validateDelivery(sock,row,person){
   const event=await Model.findOne({_id:row.eventId,idGrupo:row.eventGroup,status:'active',occurrence:row.eventOccurrence,startsAt:{$gt:now()}}).lean();
   if(!event)fail(404,'Ocorrência cancelada ou encerrada.');
   if(row.kind==='event-group'){
     if(!event.notifyMinutes)fail(404,'Aviso desativado.');
     const owner=await identity(event.owner);await groupAccess(sock,event.idGrupo,owner,{admin:true,send:true});
     return {jid:event.idGrupo,text:'📅 EVENTO DO GRUPO',lines:[event.title,formatWhen(event.startsAt)+' (Brasília)',event.description,'Código: '+event.code].filter(Boolean)};
   }
   if(row.kind!=='event-private'||!person.aliases.includes(row.idChat))fail(403,'Destino inválido.');
   const ctx=await groupAccess(sock,event.idGrupo,person,{full:false});
   if(!personInMetadata(person,ctx.metadata))fail(403,'Participação não confirmada.');
   const response=(event.responses||[]).find(r=>samePerson(r,person)&&r.notify&&r.state==='yes');
   if(!response)fail(404,'Lembrete retirado.');
   return {jid:row.idChat,text:'📅 SEU EVENTO',lines:[event.title,formatWhen(event.startsAt)+' (Brasília)','Você confirmou presença.']};
 }
 return {create,list,read,edit,cancel,rsvp,removeParticipants,tick,validateDelivery};
}
module.exports={EVENT_LIMIT,promote,publicEvent,createEventService,events:createEventService()};
