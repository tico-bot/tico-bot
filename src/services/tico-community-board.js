'use strict';
const {randomBytes}=require('node:crypto');
const Entry=require('../models/groups/CommunityBoardEntry'),Config=require('../models/GrupoConfig');
const {digest}=require('./tico-scheduler/agenda-reminders');
const {cleanText,DAY,MIN}=require('./tico-scheduler/agenda-time');
const {authorizeAgendaGroup,fail,samePerson,personInMetadata}=require('./tico-scheduler/agenda-access');
const {resolveVerifiedUserContext}=require('./tico-user-identity-context');
const {normalizarJidUsuario,resolveDisplayName,validarNomeExibicao}=require('../utils/identity');
const {validGroupId,participantFor}=require('./tico-group-panel-access');
const {getCachedGrupoConfig,invalidateGrupoConfigCache}=require('./tico-router/group-config-cache');
const MAX_ENTRIES=60,MAX_VOTERS=300,MAX_REPORTS=50,CACHE_LIMIT=3500,OBSERVE=30*MIN,KEEP=7*DAY;
const REASONS=new Set(['spam','harassment','privacy','inappropriate','other']);
const liveStatuses=['pending','open','accepted','declined'];
const allowedKey=id=>typeof id==='string'&&id.length>0&&id.length<=160;
const codeOk=code=>typeof code==='string'&&/^[a-f0-9]{12}$/u.test(code);
const sourceKey=(group,id)=>digest('board-message',group,id);
const author=row=>({id:row.owner,aliases:row.ownerAliases?.length?row.ownerAliases:[row.owner]});
const personKeys=p=>[...new Set([p.id,...(p.aliases||[])].filter(Boolean))].slice(0,8);
function sameMember(a,b,meta){if(samePerson(a,b))return true;const x=personKeys(a).map(id=>participantFor(meta,id)).find(Boolean);return !!x&&personKeys(b).some(id=>participantFor(meta,id)===x);}
const ephemeral=m=>Number(m?.ephemeralDuration||0)>0;
const positive=text=>['⭐','🌟'].includes(String(text||'').replace(/\uFE0F/gu,''));
function configDto(cfg){return {highlights:cfg?.muralDestaquesAtivo===true,threshold:Math.min(20,Math.max(2,Number(cfg?.muralDestaquesLimiar)||3)),suggestions:cfg?.muralSugestoesAtivo===true};}
function epoch(cfg,kind){return Number(kind==='highlight'?cfg?.muralDestaquesEpoch:cfg?.muralSugestoesEpoch)||0;}
function isEnabled(cfg,kind){return kind==='highlight'?configDto(cfg).highlights:configDto(cfg).suggestions;}
function sanitized(value,max=350){
 if(typeof value!=='string'||value.length<3||value.length>max||/[\u0000-\u001f\u007f]/u.test(value))fail(400,'Use texto simples, sem quebras de linha.');
 if(/(?:https?:\/\/|www\.|wa\.me|chat\.whatsapp\.com|\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b|(?:\+?\d[\s().-]*){8,}|@\w)/iu.test(value))fail(400,'Não inclua links, contatos, menções ou números pessoais.');
 const normalized=cleanText(value,max);
 if(normalized.length<3)fail(400,'Texto muito curto.');
 return normalized;
}
function plainText(message){
 // Do not unwrap ephemeral, view-once, forwarded, edited, ad or media payloads.
 if(!message||typeof message!=='object'||Object.keys(message).some(k=>!['conversation','extendedTextMessage','messageContextInfo'].includes(k)))return null;
 const ext=message.extendedTextMessage,ctx=ext?.contextInfo;
 if(ctx&&(ctx.expiration||ctx.ephemeralSettingTimestamp||ctx.quotedMessage||ctx.externalAdReply||ctx.isForwarded||ctx.forwardingScore||ctx.mentionedJid?.length||ctx.disappearingMode||ctx.remoteJid))return null;
 const value=message.conversation??ext?.text;
 try{return sanitized(value);}catch{return null;}
}
function quotedSource(msg,group){
 const ctx=msg?.message?.extendedTextMessage?.contextInfo;
 if(!ctx||!allowedKey(ctx.stanzaId)||!normalizarJidUsuario(ctx.participant)||(ctx.remoteJid&&ctx.remoteJid!==group))fail(400,'Responda à sua própria mensagem de texto neste grupo.');
 const text=plainText(ctx.quotedMessage);
 if(!text)fail(400,'Somente mensagens simples, não temporárias, sem links ou menções podem ser publicadas.');
 return {source:sourceKey(group,ctx.stanzaId),owner:normalizarJidUsuario(ctx.participant),text};
}
function timeMs(raw){
 const n=Number(raw);return Number.isFinite(n)&&n>0?(n<1e12?n*1000:n):null;
}
function lastByMember(items,meta,owner){
 const table=new Map();
 const own=personKeys(owner).map(id=>participantFor(meta,id)).find(Boolean);
 for(const row of items||[]){
   const members=new Set((row.aliases||[]).map(id=>participantFor(meta,id)).filter(Boolean));
   if(members.size!==1)continue;
   const m=[...members][0];if(m===own)continue;
   const prior=table.get(m);
   if(!prior||row.ts>prior.ts||(row.ts===prior.ts&&String(row.event)>String(prior.event)))table.set(m,row);
 }
 return [...table.values()];
}
function liveVotes(row,metadata){return lastByMember(row.votes,metadata,author(row)).filter(x=>x.active);}
function liveReports(row,metadata){return lastByMember(row.reports,metadata,author(row));}
function mergeVote(rows,person,meta,newRow,limit){
 const member=personKeys(person).map(id=>participantFor(meta,id)).find(Boolean);
 const related=(rows||[]).filter(row=>(row.aliases||[]).some(id=>personKeys(person).includes(id)||member&&participantFor(meta,id)===member));
 const newest=related.sort((a,b)=>b.ts-a.ts||String(b.event).localeCompare(String(a.event)))[0];
 if(newest&&(newest.ts>newRow.ts||newest.ts===newRow.ts&&String(newest.event)>=String(newRow.event)))return null;
 const others=(rows||[]).filter(row=>!related.includes(row));
 if(others.length>=limit)fail(429,'Limite de participações deste item atingido.');
 return [...others,{...newRow,aliases:[...new Set([...personKeys(person),...related.flatMap(x=>x.aliases||[])])].slice(0,8)}];
}
function createCommunityBoard({Model=Entry,GroupConfig=Config,now=()=>Date.now(),identity=resolveVerifiedUserContext,access=authorizeAgendaGroup,displayName=resolveDisplayName,cached=getCachedGrupoConfig,invalidate=invalidateGrupoConfigCache}={}){
 const seen=new Map(),revoked=new Map(),earlyReactions=new Map();let init;
 const indexes=()=>init||(init=Promise.resolve(Model.createIndexes?.()).catch(e=>{init=null;throw e;}));
 const date=()=>new Date(now());
 const trim=map=>{for(const [k,v] of map){if(v.until<=now())map.delete(k);else break;}while(map.size>CACHE_LIMIT)map.delete(map.keys().next().value);};
 function capture(msg,cfg){
   if(!cfg?.muralDestaquesAtivo||cfg.botAtivo===false||msg?.key?.fromMe||!validGroupId(msg?.key?.remoteJid)||!allowedKey(msg?.key?.id))return false;
   const group=msg.key.remoteJid,raw=normalizarJidUsuario(msg.key.participant),text=plainText(msg.message),sentAt=timeMs(msg.messageTimestamp);
   if(!raw||!text||!sentAt||sentAt<now()-5*MIN||sentAt>now()+MIN)return false;
   const key=sourceKey(group,msg.key.id);trim(revoked);if(revoked.has(key))return false;
   if(seen.has(key))return true;
   const salt=randomBytes(16).toString('hex');
   seen.set(key,{owner:raw,group,salt,digest:digest('board-text',salt,text),sentAt,epoch:epoch(cfg,'highlight'),until:now()+OBSERVE});trim(seen);
   return true;
 }
 const fresh=group=>GroupConfig.findOne({idGrupo:group}).lean();
 async function scoped(sock,group,p,kind,{admin=false,cleanup=false,review=false}={}){
   const ctx=await access(sock,group,p,{admin,full:!cleanup,allowInactive:cleanup});
   const cfg=await fresh(group);
   if(!cleanup&&(!isEnabled(cfg,kind)||kind==='highlight'&&ephemeral(ctx.metadata)))fail(403,'Este recurso está desativado ou indisponível neste grupo.');
   return {ctx,cfg,review:review&&['owner','admin'].includes(ctx.role)};
 }
 async function reserve(group,kind,source,fields){
   await indexes();
   for(let attempt=0;attempt<MAX_ENTRIES+2;attempt++){
     const existing=await Model.findOne({group,kind,sourceKey:source}).lean();if(existing&&existing.expiresAt>date())return existing;
     await Model.deleteMany({group,kind,expiresAt:{$lte:date()}});
     const occupied=await Model.find({group,kind}).select('slot').limit(MAX_ENTRIES).lean(),used=new Set(occupied.map(x=>x.slot));
     let slot=0;while(used.has(slot))slot++;
     if(slot>=MAX_ENTRIES)fail(409,'Limite de itens do mural atingido. Aguarde a expiração dos anteriores.');
     try{return (await Model.create({group,kind,sourceKey:source,slot,code:randomBytes(6).toString('hex'),...fields})).toObject();}
     catch(error){if(error.code!==11000)throw error;}
   }
   fail(409,'Muitas alterações simultâneas. Tente novamente.');
 }
 async function change(filter,action){
   for(let i=0;i<15;i++){
     const row=await Model.findOne({...filter,expiresAt:{$gt:date()}}).lean();
     if(!row)fail(404,'Item não encontrado.');
     const patch=await action(row);if(!patch)return row;
     const result=await Model.findOneAndUpdate({_id:row._id,revision:row.revision},{$set:patch,$inc:{revision:1}},{returnDocument:'after'}).lean();
     if(result)return result;
   }
   fail(409,'Muitas alterações simultâneas. Tente novamente.');
 }
 function live(row,cfg,meta){return row.epoch===epoch(cfg,row.kind)&&liveStatuses.includes(row.status)&&personInMetadata(author(row),meta)&&isEnabled(cfg,row.kind)&&!(row.kind==='highlight'&&ephemeral(meta));}
 function visible(row,cfg,meta){return live(row,cfg,meta)&&!row.hidden&&!!row.consentAt&&!!row.text&&(row.kind==='suggestion'||liveVotes(row,meta).length>=configDto(cfg).threshold);}
 async function publicItem(row,cfg,meta,p,sock,review=false,names=null){
   const mine=sameMember(author(row),p,meta),show=visible(row,cfg,meta),ownLive=live(row,cfg,meta);
   if(!ownLive||(!show&&!mine&&!review))return null;
   if(!show&&!mine&&review&&(!row.consentAt||!row.hidden&&!liveReports(row,meta).length))return null; // no pre-threshold disclosure except previously reported items
   const votes=liveVotes(row,meta),reports=liveReports(row,meta);
   let name;try{if(names&&!names.has(row.owner))names.set(row.owner,Promise.resolve(displayName(row.owner,sock,{},{fallback:'Participante'})).catch(()=>null));name=names?await names.get(row.owner):await displayName(row.owner,sock,{},{fallback:'Participante'});}catch{}
   return {code:row.code,kind:row.kind,status:row.kind==='highlight'?(show?'published':row.consentAt?'awaiting-threshold':'awaiting-consent'):row.status,
     text:row.consentAt&&(show||mine||review)?row.text:null,owner:validarNomeExibicao(name,[])||'Participante',mine,visible:show,hidden:row.hidden===true,
     votes:votes.length,myVote:votes.some(v=>samePerson({aliases:v.aliases},p)),createdAt:row.createdAt,expiresAt:row.expiresAt,
     ...(row.kind==='suggestion'?{decision:row.decision}:{}),...(review?{reports:reports.length,reportReasons:[...new Set(reports.map(x=>x.reason))]}:{})};
 }
 async function list(sock,group,p,{review=false}={}){
   const ctx=await access(sock,group,p,{full:true}),cfg=await fresh(group),admin=['owner','admin'].includes(ctx.role),canReview=review&&admin;
   const rows=await Model.find({group,status:{$in:liveStatuses},expiresAt:{$gt:date()}}).sort({createdAt:-1}).limit(MAX_ENTRIES*2).lean();
   const items=[],names=new Map();for(let i=0;i<rows.length;i+=10)items.push(...(await Promise.all(rows.slice(i,i+10).map(r=>publicItem(r,cfg,ctx.metadata,p,sock,canReview,names)))).filter(Boolean));
   return {config:configDto(cfg),ephemeral:ephemeral(ctx.metadata),canConfigure:admin,highlights:items.filter(i=>i.kind==='highlight').sort((a,b)=>b.votes-a.votes),suggestions:items.filter(i=>i.kind==='suggestion').sort((a,b)=>b.votes-a.votes)};
 }
 async function configure(sock,group,p,patch){
   const ctx=await access(sock,group,p,{admin:true,full:true});
   if(patch?.highlights===true&&ephemeral(ctx.metadata))fail(409,'Desative as mensagens temporárias antes de ativar destaques.');
   if(!patch||typeof patch!=='object'||Array.isArray(patch)||!Object.keys(patch).length||Object.keys(patch).some(k=>!['highlights','threshold','suggestions'].includes(k)))fail(400,'Configuração inválida.');
   const $set={},$inc={};
   if(Object.hasOwn(patch,'highlights')){if(typeof patch.highlights!=='boolean')fail(400,'Estado inválido.');$set.muralDestaquesAtivo=patch.highlights;if(!patch.highlights)$inc.muralDestaquesEpoch=1;}
   if(Object.hasOwn(patch,'suggestions')){if(typeof patch.suggestions!=='boolean')fail(400,'Estado inválido.');$set.muralSugestoesAtivo=patch.suggestions;if(!patch.suggestions)$inc.muralSugestoesEpoch=1;}
   if(Object.hasOwn(patch,'threshold')){if(!Number.isInteger(patch.threshold)||patch.threshold<2||patch.threshold>20)fail(400,'Escolha de 2 a 20 reações.');$set.muralDestaquesLimiar=patch.threshold;}
   const current=await GroupConfig.findOneAndUpdate({idGrupo:group},{$set,...(Object.keys($inc).length&&{$inc}),$setOnInsert:{idGrupo:group}},{returnDocument:'after',upsert:true,setDefaultsOnInsert:true}).lean();
   invalidate(group);
   for(const [kind,key] of [['highlight','highlights'],['suggestion','suggestions']])if(patch[key]===false){
     await Model.updateMany({group,kind,epoch:{$lt:epoch(current,kind)},status:{$in:liveStatuses}},{$set:erased('removed'),$inc:{revision:1}});
   }
   return configDto(current);
 }
 function erased(status){return {status,text:null,consentAt:null,digest:null,salt:null,votes:[],events:[],reports:[],hidden:true,decision:null};}
 async function react(sock,key,reaction){
   const group=key?.remoteJid,id=key?.id,k=reaction?.key;
   if(!validGroupId(group)||!allowedKey(id)||key.fromMe===true||k?.remoteJid!==group||k.fromMe===true||!allowedKey(k.id))return false;
   const raw=normalizarJidUsuario(k.participant),ts=timeMs(reaction.senderTimestampMs);
   if(!raw||!ts||ts>now()+MIN||ts<now()-KEEP)return false;
   const quick=await cached(group);if(!quick?.muralDestaquesAtivo||quick.botAtivo===false)return false;
   const source=sourceKey(group,id);trim(seen);trim(revoked);if(revoked.has(source))return false;
   let row=await Model.findOne({group,kind:'highlight',sourceKey:source,expiresAt:{$gt:date()}}).lean();
   const observed=seen.get(source);
   if(!row&&(!observed||observed.until<=now()))return false;
   const p=await identity(raw);let scope;try{scope=await scoped(sock,group,p,'highlight');}catch{return false;}
   const {ctx,cfg}=scope;
   const original=row?author(row):await identity(observed.owner);
   if(sameMember(original,p,ctx.metadata)||!personInMetadata(original,ctx.metadata)||(!row&&observed.epoch!==epoch(cfg,'highlight')))return false;
   const eid=digest('reaction',k.id);
   trim(earlyReactions);
   const earlyKeys=personKeys(p).map(alias=>digest('early-reaction',source,alias));
   const early=earlyKeys.map(key=>earlyReactions.get(key)).filter(Boolean).sort((a,b)=>b.ts-a.ts||String(b.event).localeCompare(String(a.event)))[0];
   if(early&&(early.ts>ts||early.ts===ts&&early.event>=eid))return false;
   if(!row&&!positive(reaction.text)){for(const key of earlyKeys)earlyReactions.set(key,{ts,event:eid,until:now()+OBSERVE});trim(earlyReactions);return false;}
   if(!row)row=await reserve(group,'highlight',source,{epoch:epoch(cfg,'highlight'),owner:original.id,ownerAliases:personKeys(original),sourceAt:new Date(observed.sentAt),digest:observed.digest,salt:observed.salt,status:'pending',expiresAt:new Date(now()+DAY)});
   if(revoked.has(source)){await revoke(group,id);return false;}
   if(ts<Number(row.sourceAt)-1000)return false;
   let changed=false;
   await change({_id:row._id},current=>{
     if(!live(current,cfg,ctx.metadata)||sameMember(author(current),p,ctx.metadata))return null;
     const votes=mergeVote(current.votes,p,ctx.metadata,{ts,event:eid,active:positive(reaction.text)},MAX_VOTERS);
     if(!votes)return null;changed=true;return {votes};
   });
   return changed;
 }
 async function consent(sock,group,p,msg,confirmed){
   if(confirmed!==true)fail(400,'Confirme a publicação: responda à mensagem com /destaque publicar confirmar.');
   const {ctx,cfg}=await scoped(sock,group,p,'highlight'),q=quotedSource(msg,group);
   trim(seen);trim(revoked);if(revoked.has(q.source))fail(409,'Mensagem removida ou editada.');
   let row=await Model.findOne({group,kind:'highlight',sourceKey:q.source,expiresAt:{$gt:date()}}).lean();
   const observation=seen.get(q.source);
   if(!row){
     if(!observation||observation.until<=now()||observation.epoch!==epoch(cfg,'highlight'))fail(404,'Mensagem não observada pelo Tico. Use uma mensagem recente.');
     const owner=await identity(observation.owner);
     if(!samePerson(p,owner)||!samePerson(owner,{id:q.owner})||digest('board-text',observation.salt,q.text)!==observation.digest)fail(403,'Não foi possível confirmar autoria e texto original.');
     row=await reserve(group,'highlight',q.source,{epoch:epoch(cfg,'highlight'),owner:owner.id,ownerAliases:personKeys(owner),sourceAt:new Date(observation.sentAt),digest:observation.digest,salt:observation.salt,status:'pending',expiresAt:new Date(now()+DAY)});
   }
   const result=await change({_id:row._id},r=>{
     if(revoked.has(q.source)||!live(r,cfg,ctx.metadata)||!samePerson(author(r),p)||!samePerson(p,{id:q.owner})||!r.salt||digest('board-text',r.salt,q.text)!==r.digest)fail(403,'Somente o autor da mensagem original pode autorizar.');
     if(r.consentAt)return null;
     return {text:q.text,consentAt:date(),status:'open',expiresAt:new Date(now()+KEEP)};
   });
   if(revoked.has(q.source)){await Model.updateOne({_id:result._id},{$set:erased('removed'),$inc:{revision:1}});fail(409,'Mensagem removida ou editada.');}
   return publicItem(result,cfg,ctx.metadata,p,sock);
 }
 async function suggestion(sock,group,p,{text,consent:confirmed,requestId}={}){
   if(confirmed!==true||!allowedKey(requestId))fail(400,'Confirme a publicação da sugestão para os membros do grupo.');
   const value=sanitized(text);if(value.length<10)fail(400,'Escreva pelo menos 10 caracteres.');
   const {ctx,cfg}=await scoped(sock,group,p,'suggestion');
   const source=digest('board-suggestion',group,requestId),old=await Model.findOne({group,kind:'suggestion',sourceKey:source}).lean();
   if(old){if(!samePerson(author(old),p)||!live(old,cfg,ctx.metadata))fail(409,'Solicitação já utilizada.');return publicItem(old,cfg,ctx.metadata,p,sock);}
   const count=await Model.countDocuments({group,kind:'suggestion',epoch:epoch(cfg,'suggestion'),ownerAliases:{$in:personKeys(p)},status:'open',expiresAt:{$gt:date()}});
   if(count>=3)fail(429,'Você já tem três sugestões abertas neste grupo.');
   const row=await reserve(group,'suggestion',source,{epoch:epoch(cfg,'suggestion'),owner:p.id,ownerAliases:personKeys(p),text:value,consentAt:date(),status:'open',expiresAt:new Date(now()+KEEP)});
   if(!samePerson(author(row),p)||!live(row,cfg,ctx.metadata))fail(409,'Solicitação já utilizada.');
   return publicItem(row,cfg,ctx.metadata,p,sock);
 }
 async function action(sock,group,p,code,params={}){
   if(!codeOk(code)||!['vote','report','withdraw','accept','decline','remove','restore'].includes(params.action))fail(400,'Ação ou código inválido.');
   const type=params.action,moderate=['accept','decline','remove','restore'].includes(type),cleanup=type==='withdraw'||type==='remove';
   const ctx=await access(sock,group,p,{admin:moderate,full:!cleanup,allowInactive:cleanup}),cfg=await fresh(group);
   const row=await change({group,code},r=>{
     const mine=sameMember(author(r),p,ctx.metadata);
     if(type==='withdraw'){
       if(!mine)fail(403,'Somente o autor pode retirar a autorização.');
       if(!liveStatuses.includes(r.status))return null;
       return erased('withdrawn');
     }
     if(type==='remove'){
       if(!liveStatuses.includes(r.status))return null;
       return erased('removed');
     }
     if(!live(r,cfg,ctx.metadata))fail(409,'Item indisponível.');
     if(type==='vote'){
       if(r.kind!=='suggestion'||r.status!=='open'||!visible(r,cfg,ctx.metadata)||mine||typeof params.active!=='boolean'||!allowedKey(params.requestId))fail(400,'Voto indisponível. Você não pode votar na própria sugestão.');
       const event=digest('suggestion-vote',params.requestId);
       if(r.events?.includes(event))return null;
       const related=r.votes.filter(v=>sameMember({aliases:v.aliases},p,ctx.metadata));
       const ts=Math.max(now(),...related.map(v=>v.ts+1));
       const votes=mergeVote(r.votes,p,ctx.metadata,{ts,event,active:params.active},MAX_VOTERS);return votes?{votes,events:[...(r.events||[]),event].slice(-1024)}:null;
     }
     if(type==='report'){
       if(mine||!visible(r,cfg,ctx.metadata)||!REASONS.has(params.reason))fail(400,'Denúncia indisponível ou motivo inválido.');
       if(liveReports(r,ctx.metadata).some(v=>sameMember({aliases:v.aliases},p,ctx.metadata)))return null;
       const reports=mergeVote(r.reports,p,ctx.metadata,{ts:now(),event:randomBytes(8).toString('hex'),reason:params.reason},MAX_REPORTS);
       const total=liveReports({...r,reports},ctx.metadata).length;
       return {reports,hidden:params.reason==='privacy'||total>=2};
     }
     if(type==='restore'){
       if(!r.hidden||!r.consentAt)fail(409,'Item não está em revisão.');
       return {hidden:false,reports:[]};
     }
     if(r.kind!=='suggestion'||r.status!=='open'||r.hidden)fail(409,'Sugestão indisponível para decisão.');
     const decision=params.reason?sanitized(params.reason,200):null;
     return {status:type==='accept'?'accepted':'declined',decision};
   });
   const item=await publicItem(row,cfg,ctx.metadata,p,sock,moderate);
   return {ok:true,item};
 }
 async function withdrawOwn(p,kind,code){
   if(!codeOk(code)||!['highlight','suggestion'].includes(kind))fail(400,'Código inválido.');
   const rows=await Model.find({code,kind,ownerAliases:{$in:personKeys(p)},expiresAt:{$gt:date()}}).select('_id').limit(2).lean();
   if(rows.length!==1)fail(404,'Item próprio não encontrado.');
   await change({_id:rows[0]._id},r=>samePerson(author(r),p)&&liveStatuses.includes(r.status)?erased('withdrawn'):null);
   return {ok:true};
 }
 async function revoke(group,id){
   if(!validGroupId(group)||!allowedKey(id))return false;
   const source=sourceKey(group,id);seen.delete(source);revoked.set(source,{until:now()+KEEP});trim(revoked);
   await Model.updateMany({group,kind:'highlight',sourceKey:source,status:{$in:liveStatuses}},{$set:erased('removed'),$inc:{revision:1}});
   return true;
 }
 async function removeHighlights(group,{disable=false}={}){
   if(!validGroupId(group))return;
   for(const [key,row] of seen)if(row.group===group)seen.delete(key);
   const cfg=await GroupConfig.findOneAndUpdate({idGrupo:group,muralDestaquesAtivo:true},{$inc:{muralDestaquesEpoch:1},...(disable?{$set:{muralDestaquesAtivo:false}}:{})},{returnDocument:'after'}).lean();
   invalidate(group);
   await Model.updateMany({group,kind:'highlight',...(cfg?{epoch:{$lt:epoch(cfg,'highlight')}}:{}),status:{$in:liveStatuses}},{$set:erased('removed'),$inc:{revision:1}});
 }
 async function groupLeave(group,ids,{botLeft=false}={}){
   if(botLeft){for(const [key,r] of seen)if(r.group===group)seen.delete(key);await Model.deleteMany({group});return;}
   if(!ids?.length)return;
   for(const [key,r] of seen)if(r.group===group&&ids.includes(r.owner))seen.delete(key);
   await Model.updateMany({group,ownerAliases:{$in:ids},status:{$in:liveStatuses}},{$set:erased('withdrawn'),$inc:{revision:1}});
   const rows=await Model.find({group,status:{$in:liveStatuses},$or:[{'votes.aliases':{$in:ids}},{'reports.aliases':{$in:ids}}]}).select('_id').limit(MAX_ENTRIES*2).lean();
   for(const r of rows)await change({_id:r._id},row=>({votes:row.votes.filter(v=>!v.aliases.some(a=>ids.includes(a))),reports:row.reports.filter(v=>!v.aliases.some(a=>ids.includes(a)))})).catch(e=>{if(e.status!==404)throw e;});
 }
 return {capture,react,consent,suggestion,list,configure,action,withdrawOwn,revoke,removeHighlights,groupLeave};
}
module.exports={createCommunityBoard,communityBoard:createCommunityBoard(),plainText,quotedSource,sourceKey,mergeVote,liveVotes,configDto,sanitized};
