'use strict';
const {randomBytes,createHash,createHmac}=require('node:crypto');
const {proto,generateMessageIDV2,generateWAMessageContent}=require('@whiskeysockets/baileys');
const Model=require('../../models/groups/AgendaPoll');
const {normalizarJidUsuario,resolveIdentityAliases}=require('../../utils/identity');
const {validGroupId}=require('../tico-group-panel-access');
const {fail}=require('./agenda-access');
const {digest}=require('./agenda-reminders');
const {cleanText,DAY,MIN}=require('./agenda-time');
const TTL=DAY,KEEP=7*DAY,MAX_OPTIONS=12,MAX_VOTERS=1200,MAX_OPEN=20;
function pollInput(raw,values,multi=false){
 const question=cleanText(raw,255),options=[],warnings=[],seen=new Set();
 if(values!=null&&!Array.isArray(values))fail(400,'Informe opções válidas.');
 if(values?.length>50)fail(400,'Informe até doze opções.');
 const input=Array.isArray(values)&&values.length?values:['Sim','Não','Talvez'];
 for(const value of input){const option=cleanText(value,100),key=option.toLocaleLowerCase('pt-BR');if(seen.has(key)){warnings.push('Opção duplicada removida: '+option);continue;}seen.add(key);options.push(option);}
 if(options.length<2)fail(400,'A enquete precisa de pelo menos duas opções distintas.');
 if(options.length>MAX_OPTIONS)warnings.push('O WhatsApp aceita até doze opções; as demais foram retiradas.');
 const final=options.slice(0,MAX_OPTIONS);return {question,options:final,selectable:multi?final.length:1,warnings};
}
function pollDto(row){return {code:row.code,question:row.question,options:row.options,counts:(row.counts||[]),participants:row.participants||0,status:row.status,closeAt:row.closeAt,selectable:row.selectable};}
const optionHash=value=>createHash('sha256').update(value).digest('hex');
function choicesFrom(update,poll){
 if(!update?.vote||!Array.isArray(update.vote.selectedOptions))return null;
 const table=new Map(poll.options.map((o,i)=>[optionHash(o),i]));
 const options=update.vote.selectedOptions.map(v=>table.get(Buffer.from(v).toString('hex')));
 if(options.some(v=>v===undefined)||new Set(options).size!==options.length||options.length>poll.selectable)return null;
 return options.sort((a,b)=>a-b);
}
function createPollService({Poll=Model,now=()=>new Date(),resolveAliases=resolveIdentityAliases,makeId=generateMessageIDV2,makeContent=generateWAMessageContent}={}){
 let init;function indexes(){return init||(init=Promise.resolve(Poll.createIndexes?.()).catch(e=>{init=null;throw e;}));}
 async function create(sock,chat,person,fields,{requestId,quoted=null}={}){
   if(!sock?.user?.id||typeof sock.sendMessage!=='function')fail(503,'Tico desconectado.');
   if(!validGroupId(chat)&&!person.aliases.includes(chat))fail(403,'Conversa inválida.');
   if(typeof requestId!=='string'||requestId.length<1||requestId.length>160)fail(400,'Solicitação inválida.');
   const input=pollInput(fields.question,fields.options,fields.multi===true||fields.selectable>1);
   await indexes();await expire();
   const key=digest('poll',chat,person.id,requestId);
   const existing=await Poll.findOne({requestKey:key}).lean();if(existing){if(existing.status==='closed')fail(409,'Esta enquete já foi encerrada.');if(existing.status==='sending'||existing.status==='uncertain')fail(409,'A publicação anterior não foi confirmada. Confira o WhatsApp.');return pollDto(existing);}
   const time=now(),closeAt=new Date(time.getTime()+TTL),secret=randomBytes(32),messageId=makeId(sock.user.id);
   const poll={name:input.question,values:input.options,selectableCount:input.selectable,messageSecret:secret};
   const native=await makeContent({poll},{});
   // Persiste somente a mensagem nativa desta enquete e seu segredo antes do envio.
   const payload=Buffer.from(proto.Message.encode(native).finish());
   let row;
   for(let attempt=0;attempt<=MAX_OPEN;attempt++){
     const opened=await Poll.find({chat,status:{$in:['open','sending','uncertain']},closeAt:{$gt:time}}).select('slot').limit(MAX_OPEN+1).lean();
     if(opened.length>=MAX_OPEN)fail(409,'Há vinte enquetes em acompanhamento neste chat.');
     const used=new Set(opened.map(x=>x.slot));let slot=0;while(used.has(slot))slot++;
     try{row=await Poll.create({chat,messageId,owner:person.id,code:randomBytes(4).toString('hex'),question:input.question,options:input.options,selectable:input.selectable,nativeMessage:payload,salt:randomBytes(32).toString('hex'),closeAt,purgeAt:new Date(closeAt.getTime()+KEEP),status:'sending',counts:input.options.map(()=>0),slot,requestKey:key});break;}
     catch(error){if(error.code!==11000)throw error;if(await Poll.exists({requestKey:key}))fail(409,'Enquete já solicitada. Confira o WhatsApp.');}
   }
   if(!row)fail(409,'Não foi possível reservar a enquete.');
   try{
     const sent=await sock.sendMessage(chat,{poll},{messageId,...(quoted?{quoted}:{})});
     if(sent?.key?.id!==messageId)throw new Error('UNCONFIRMED');
     await Poll.updateOne({_id:row._id,status:'sending'},{$set:{status:'open'}});
     return pollDto({...row.toObject(),status:'open'});
   }catch{
     const current=await Poll.findById(row._id).lean();if(current?.status==='open')return pollDto(current);
     await Poll.updateOne({_id:row._id,status:'sending'},{$set:{status:'uncertain'}});
     fail(502,'Publicação não confirmada. Confira o WhatsApp; não haverá reenvio automático.');
   }
 }
 async function getMessage(key){
   if(key?.fromMe===false||typeof key?.id!=='string'||!key.remoteJid)return undefined;
   const row=await Poll.findOne({chat:key.remoteJid,messageId:key.id,status:{$in:['open','sending','uncertain']},closeAt:{$gt:now()}}).select('+nativeMessage').lean();
   if(!row?.nativeMessage)return undefined;
   const raw=Buffer.isBuffer(row.nativeMessage)?row.nativeMessage:Buffer.from(row.nativeMessage.buffer||row.nativeMessage);
   return proto.Message.decode(raw);
 }
 async function record(key,update,meId){
   if(!key?.remoteJid||!key.id||key.fromMe===false||update?.pollUpdateMessageKey?.remoteJid!==key.remoteJid)return false;
   const voterKey=update.pollUpdateMessageKey;
   if(voterKey.fromMe)return false;
   const actor=normalizarJidUsuario(voterKey.participant||(!validGroupId(key.remoteJid)?voterKey.remoteJid:null));
   if(!actor||normalizarJidUsuario(meId)===actor)return false;
   const ts=Number(update.senderTimestampMs),updateId=String(voterKey.id||'');
   if(!Number.isFinite(ts)||ts<=0||ts>now().getTime()+5*MIN||!updateId||updateId.length>128)return false;
   const aliases=await resolveAliases([actor],{verifiedOnly:true});
   for(let attempt=0;attempt<20;attempt++){
     const row=await Poll.findOne({chat:key.remoteJid,messageId:key.id,status:{$in:['open','sending','uncertain']},closeAt:{$gt:now()}}).select('+salt').lean();
     if(!row||!row.salt||ts<new Date(row.createdAt).getTime()-5*MIN||ts>row.closeAt.getTime())return false;
     const choices=choicesFrom(update,row);if(choices===null)return false;
     const keys=[...new Set([actor,...aliases])].map(a=>createHmac('sha256',row.salt).update(a).digest('hex'));
     const votes=(row.votes||[]).map(v=>({...v,keys:[...v.keys],choices:[...v.choices]}));
     const related=votes.filter(v=>v.keys.some(hash=>keys.includes(hash)));
     const newest=related.sort((a,b)=>b.ts-a.ts||String(b.updateId).localeCompare(String(a.updateId)))[0];
     if(newest&&(newest.ts>ts||(newest.ts===ts&&newest.updateId>=updateId)))return false;
     if(!related.length&&votes.length>=MAX_VOTERS)return false;
     const others=votes.filter(v=>!related.includes(v));
     others.push({keys:[...new Set([...keys,...related.flatMap(v=>v.keys)])].slice(0,8),choices,ts,updateId});
     const counts=row.options.map(()=>0);let participants=0;
     for(const vote of others){if(vote.choices.length)participants++;for(const i of vote.choices)if(counts[i]!=null)counts[i]++;}
     const result=await Poll.updateOne({_id:row._id,revision:row.revision,status:{$in:['open','sending','uncertain']},closeAt:{$gt:now()}},{$set:{votes:others,counts,participants,status:'open'},$inc:{revision:1}});
     if(result.matchedCount)return true;
   }
   return false;
 }
 async function list(chat){const rows=await Poll.find({chat}).sort({createdAt:-1}).limit(30).lean();return rows.map(row=>pollDto({...row,status:row.closeAt<=now()?'closed':row.status}));}
 async function close(chat,code,person,{admin=false}={}){
   if(typeof code!=='string'||!/^[a-f0-9]{8}$/i.test(code))fail(400,'Código de enquete inválido.');
   const filter={chat,code:code.toLowerCase(),status:{$in:['open','sending','uncertain']},...(!admin?{owner:{$in:person.aliases}}:{})};
   const result=await Poll.updateOne(filter,{$set:{status:'closed',votes:[]},$unset:{nativeMessage:1,salt:1,slot:1},$inc:{revision:1}});
   if(!result.matchedCount)fail(404,'Enquete indisponível ou sem permissão.');
 }
 async function expire(){
   const time=now();
   await Poll.updateMany({status:{$in:['open','sending','uncertain']},closeAt:{$lte:time}},{$set:{status:'closed',votes:[]},$unset:{nativeMessage:1,salt:1,slot:1},$inc:{revision:1}});
   await Poll.updateMany({status:'sending',createdAt:{$lte:new Date(time.getTime()-2*MIN)}},{$set:{status:'uncertain'}});
 }
 function register(sock){
   if(sock.__ticoPollHandler)return;
   const handler=async updates=>{for(const {key,update} of updates||[])for(const vote of update?.pollUpdates||[])try{await record(key,vote,sock.user?.id);}catch(e){console.warn('[Agenda] Voto não registrado:',String(e.code||e.name||'error'));}};
   sock.__ticoPollHandler=handler;sock.ev.on('messages.update',handler);
 }
 return {create,getMessage,record,list,close,expire,register};
}
module.exports={pollInput,pollDto,choicesFrom,createPollService,polls:createPollService()};
