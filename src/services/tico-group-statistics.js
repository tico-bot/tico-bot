'use strict';
const mongoose=require('mongoose');
const {createHash}=require('node:crypto');
const Model=require('../models/groups/GroupReportBucket');
const {getPublicCommandCatalog}=require('./tico-commands/public-catalog');
const {obterRankingAtividadeGrupo}=require('./tico-group-activity-ranking');
const {GROUP_ACTIVITY_CATEGORIES,normalizarContagemAtividade,totalizarAtividades,agruparAtividadesPorIdentidade,agruparContadoresPorIdentidade}=require('../utils/group-activity');
const {normalizarJidUsuario,getParticipantJids,resolveIdentityMappings,resolveDisplayName,validarNomeExibicao}=require('../utils/identity');
const {validGroupId,participantFor,GroupPanelError}=require('./tico-group-panel-access');
const {agoraLocal,hojeStr,adicionarDiasDataLocal,criarDataNoFuso,TZ}=require('../utils/tempo');
const {FREE_GROUP_INTERNAL_INTERACTIVE_COMMANDS}=require('./tico-group-access-policy');
const HOUR=3600000,DAY=24*HOUR,RETENTION=32,SHARDS=8,MAX_BUCKET=4096,MAX_LATE=15*60000;
const STATES=['dispatched','blocked','error','unhandled'];
const digest=value=>createHash('sha256').update(value).digest('hex');
const UNKNOWN='_unknown',NONPUBLIC='_nonpublic';
const memberKey=id=>Buffer.from(id,'utf8').toString('base64url');
const safeMember=key=>{try{const raw=Buffer.from(key,'base64url').toString('utf8');return normalizarJidUsuario(raw)===raw?raw:null;}catch{return null;}};
const finite=n=>Number.isSafeInteger(Number(n))&&Number(n)>=0?Number(n):0;
const categories=()=>Object.fromEntries(GROUP_ACTIVITY_CATEGORIES.map(k=>[k,0]));
const states=()=>Object.fromEntries(STATES.map(k=>[k,0]));
let registry;
function commandRegistry(){
 if(registry)return registry;
 const names=new Map(),primary=new Map();
 const catalog=getPublicCommandCatalog();
 for(const row of catalog.commands){
   if(row.context==='private'){for(const name of [row.command,...row.aliases])if(!names.has(name))names.set(name,{name:NONPUBLIC,category:'other'});continue;}
   if(!primary.has(row.command))primary.set(row.command,{name:row.command,category:row.category});
   for(const alias of [row.command,...row.aliases])if(!names.has(alias)||names.get(alias).name===NONPUBLIC)names.set(alias,primary.get(row.command));
 }
 registry={names,primary,categories:new Map(catalog.categories.map(c=>[c.id,c.label])),counts:catalog.counts};return registry;
}
function classifyCommand(token,prefixes,{interactive=false}={}){
 const text=String(token||'').toLowerCase(),prefix=(prefixes||[]).find(p=>text.startsWith(p));
 if(!prefix)return null;
 const name=text.slice(prefix.length);
 if(interactive&&(FREE_GROUP_INTERNAL_INTERACTIVE_COMMANDS.has(name)||!commandRegistry().names.has(name)))return null;
 return commandRegistry().names.get(name)||{name:UNKNOWN,category:'other'};
}
function normalizeTimestamp(raw,now){
 const n=Number(raw);if(!Number.isFinite(n)||n<=0)return null;
 const time=n<1e12?n*1000:n;
 if(time<now-MAX_LATE||time>now+60000)return null;
 return time;
}
function metricEvent({group,eventId,time,sender,category,command,counted=false,status='unhandled'},now=Date.now()){
 if(!validGroupId(group)||typeof eventId!=='string'||!eventId.trim()||eventId.length>160)return null;
 const ts=normalizeTimestamp(time,now),member=normalizarJidUsuario(sender);
 if(ts===null||!member)return null;
 if(command&&!commandRegistry().primary.has(command.name)&&![UNKNOWN,NONPUBLIC].includes(command.name))command={name:UNKNOWN,category:'other'};
 if(command&&!STATES.includes(status))status='unhandled';
 if(command?.name===UNKNOWN&&status==='dispatched')status='unhandled';
 const type=GROUP_ACTIVITY_CATEGORIES.includes(category)?category:'other';
 const receipt=digest(JSON.stringify([group,eventId])),bucketStart=Math.floor(ts/HOUR)*HOUR,shard=parseInt(receipt.slice(0,2),16)%SHARDS;
 return {group,receipt,bucketStart,shard,ts,member,category:type,command:command?.name||null,counted:counted===true,status};
}
function makeRouterTracker(fields,{submit=defaultStatistics.enqueue,now=Date.now}={}){
 const command=classifyCommand(fields.token,fields.prefixes,{interactive:fields.interactive===true});
 const state={...fields,command,category:command?'commands':fields.category,counted:false,status:'unhandled'};
 let done=false;
 return {
   counted:()=>{state.counted=true;},
   handled:(anonymous=false)=>{if(state.command){if(state.command.name===UNKNOWN&&anonymous)state.command={name:NONPUBLIC,category:'other'};state.status='dispatched';}},
   blocked:()=>{if(state.command)state.status='blocked';},
   failed:()=>{if(state.command)state.status='error';},
   finish:async()=>{if(done)return false;done=true;try{const event=metricEvent(state,now());return event?await submit(event):false;}catch{return false;}},
 };
}
function period(days,now){
 const n=Number(days??7);if(![7,14,30].includes(n))throw new GroupPanelError(400,'Escolha 7, 14 ou 30 dias.');
 const today=hojeStr(new Date(now)),from=adicionarDiasDataLocal(today,1-n),to=adicionarDiasDataLocal(today,1);
 const midnight=s=>{const [y,m,d]=s.split('-').map(Number);return criarDataNoFuso(y,m,d);};
 return {days:n,from,to,start:midnight(from),end:midnight(to)};
}
function add(a,b,keys){for(const key of keys)a[key]=(a[key]||0)+finite(b?.[key]);}
function sumStates(s){return STATES.reduce((n,k)=>n+finite(s[k]),0);}
function commandLabel(name){return name===UNKNOWN?'Não reconhecido':name===NONPUBLIC?'Não catalogado neste contexto':'/'+name;}
function aggregateRows(rows,p){
 const daily=Array.from({length:p.days},(_,i)=>({day:adicionarDiasDataLocal(p.from,i),observed:0,counted:0,attempts:0,dispatched:0,available:false}));
 const days=new Map(daily.map(d=>[d.day,d])),hourly=Array.from({length:24},(_,hour)=>({hour,counted:0,attempts:0})),categoriesTotal=categories(),commandTotals=new Map(),memberTotals=new Map();
 let observed=0,counted=0,saturated=false,first=null,last=null;
 for(const row of rows){
   const local=agoraLocal(new Date(row.bucketStart)),d=days.get(local.iso);if(!d)continue;
   const o=finite(row.observed),c=finite(row.counted);observed+=o;counted+=c;d.observed+=o;d.counted+=c;d.available=true;hourly[local.hora].counted+=c;
   saturated ||= o>=MAX_BUCKET;
   const f=Number(new Date(row.firstEvent)),l=Number(new Date(row.lastEvent));if(Number.isFinite(f)&&f>0)first=first===null?f:Math.min(first,f);if(Number.isFinite(l)&&l>0)last=last===null?l:Math.max(last,l);
   add(categoriesTotal,row.categories,GROUP_ACTIVITY_CATEGORIES);
   for(const [name,counts] of Object.entries(row.commands||{})){
     // Schema accepts names only from the fixed catalog/anonymous buckets.
     if(!commandRegistry().primary.has(name)&&![UNKNOWN,NONPUBLIC].includes(name))continue;
     if(!commandTotals.has(name))commandTotals.set(name,states());
     add(commandTotals.get(name),counts,STATES);const total=sumStates(counts);
     d.attempts+=total;d.dispatched+=finite(counts.dispatched);hourly[local.hora].attempts+=total;
   }
   for(const [key,counts] of Object.entries(row.members||{})){
     const id=safeMember(key);if(!id)continue;
     if(!memberTotals.has(id))memberTotals.set(id,categories());
     add(memberTotals.get(id),counts,GROUP_ACTIVITY_CATEGORIES);
   }
 }
 const outcomes=states(),commands=[];
 for(const [name,counts] of commandTotals){
   add(outcomes,counts,STATES);
   commands.push({command:commandLabel(name),category:commandRegistry().primary.get(name)?.category||'other',attempts:sumStates(counts),...counts});
 }
 commands.sort((a,b)=>b.dispatched-a.dispatched||b.attempts-a.attempts||a.command.localeCompare(b.command,'pt-BR'));
 const commandCategories=new Map();for(const row of commands){if(!commandCategories.has(row.category))commandCategories.set(row.category,{category:row.category,attempts:0,dispatched:0});const x=commandCategories.get(row.category);x.attempts+=row.attempts;x.dispatched+=row.dispatched;}
 return {observed,counted,attempts:sumStates(outcomes),outcomes,categories:categoriesTotal,commands,commandCategories:[...commandCategories.values()].map(c=>({...c,label:commandRegistry().categories.get(c.category)||'Não identificado'})).sort((a,b)=>b.attempts-a.attempts),daily,hourly,first,last,saturated,memberTotals};
}
async function currentMembers(memberTotals,metadata,sock,{resolveMappings=resolveIdentityMappings,displayName=resolveDisplayName}={}){
 if(!Array.isArray(metadata?.participants))throw new GroupPanelError(503,'Não foi possível verificar os membros do grupo.');
 if(!memberTotals.size)return {activeMembers:0,members:[]};
 const ids=[...new Set(metadata.participants.flatMap(getParticipantJids).map(normalizarJidUsuario).filter(id=>id&&participantFor(metadata,id)))];
 const saved=await resolveMappings([...new Set([...ids,...memberTotals.keys()])],{verifiedOnly:true});
 const local=metadata.participants.flatMap(member=>{
   const keys=getParticipantJids(member).map(normalizarJidUsuario).filter(id=>id&&participantFor(metadata,id)===member);
   const pn=keys.filter(x=>x.endsWith('@s.whatsapp.net')),lid=keys.filter(x=>x.endsWith('@lid'));return pn.length===1&&lid.length===1?[{pn:pn[0],lid:lid[0]}]:[];
 });
 const verifiedSaved=saved.filter(m=>{const pn=participantFor(metadata,m.pn),lid=participantFor(metadata,m.lid);return !pn||!lid||pn===lid;});
 const mappings=[...verifiedSaved,...local],canonical=id=>agruparContadoresPorIdentidade([[id,1]],mappings)[0]?.[0]||id;
 const members=new Set(ids.map(canonical)),grouped=agruparAtividadesPorIdentidade([...memberTotals.entries()],mappings).filter(([id])=>members.has(id));
 const ordered=grouped.map(([id,counts])=>({id,counts:normalizarContagemAtividade(counts),total:totalizarAtividades(counts)})).filter(row=>row.total>0).sort((a,b)=>b.total-a.total||a.id.localeCompare(b.id));
 const top=await Promise.all(ordered.slice(0,20).map(async(row,i)=>{let name;try{name=await displayName(row.id,sock,{},{fallback:'Participante'});}catch{}return {rank:i+1,name:validarNomeExibicao(name,[])||'Participante',total:row.total,categories:row.counts};}));
 return {activeMembers:ordered.length,members:top};
}
function csvCell(value){
 const text=String(value??'');const safe=/^[\s]*[=+\-@\t\r]/u.test(text)?"'"+text:text;
 return '"'+safe.replace(/"/gu,'""')+'"';
}
function reportCsv(report){
 const rows=[['Relatório agregado','Período de '+report.from+' a '+report.through+' (Brasília)'],['Eventos observados',report.observed],['Interações encaminhadas à contagem',report.counted],['Tentativas de comando',report.attempts],['Encaminhados ao handler',report.outcomes.dispatched],['Bloqueados no roteador',report.outcomes.blocked],['Erros não tratados',report.outcomes.error],['Não encaminhados',report.outcomes.unhandled],[],['Dia','Interações','Tentativas','Despachados','Registro disponível'],...report.daily.map(d=>[d.day,d.counted,d.attempts,d.dispatched,d.available?'Sim':'Sem registro']),[],['Hora','Interações','Tentativas'],...report.hourly.map(h=>[h.hour,h.counted,h.attempts]),[],['Categoria de interação','Contagem'],...GROUP_ACTIVITY_CATEGORIES.map(k=>[k,report.categories[k]]),[],['Comando público','Categoria','Tentativas','Despachados','Bloqueados','Erros','Não encaminhados'],...report.commands.map(c=>[c.command,c.category,c.attempts,c.dispatched,c.blocked,c.error,c.unhandled])];
 return '\uFEFF'+rows.map(row=>row.map(csvCell).join(';')).join('\r\n')+'\r\n';
}
function createGroupStatistics({Bucket=Model,now=Date.now,resolveMappings=resolveIdentityMappings,displayName=resolveDisplayName,historical=async(sock,group)=>{const {entradas}=await obterRankingAtividadeGrupo(sock,group,new Map());return {total:entradas.reduce((sum,row)=>sum+finite(row.mensagens),0),members:entradas.length};},connected=()=>mongoose.connection.readyState===1,logger=console}={}){
 let init;const indexes=()=>init||(init=Promise.resolve(Bucket.createIndexes?.()).catch(e=>{init=null;throw e;}));
 // No slow writes in the command response path. Queue is bounded and drained on graceful shutdown.
 const queue=[],waiters=new Set(),losses=new Map();let workers=0,lastWarn=0;
 function loss(group){losses.set(group,(losses.get(group)||0)+1);while(losses.size>256)losses.delete(losses.keys().next().value);}
 async function record(event){
   if(!event||!connected())return false;
   await indexes();
   const id=digest(JSON.stringify([event.group,event.bucketStart,event.shard])),start=new Date(event.bucketStart),time=new Date(event.ts);
   const inc={observed:1};
   if(event.counted){inc.counted=1;inc['categories.'+event.category]=1;if(event.member)inc['members.'+memberKey(event.member)+'.'+event.category]=1;}
   if(event.command)inc['commands.'+event.command+'.'+event.status]=1;
   const filter={_id:id,receipts:{$ne:event.receipt},observed:{$lt:MAX_BUCKET}};
   const update={$setOnInsert:{group:event.group,bucketStart:start,shard:event.shard,expiresAt:new Date(event.bucketStart+RETENTION*DAY)},$inc:inc,$addToSet:{receipts:event.receipt},$min:{firstEvent:time},$max:{lastEvent:time}};
   try{const result=await Bucket.updateOne(filter,update,{upsert:true,setDefaultsOnInsert:false,maxTimeMS:3000});return !!(result.matchedCount||result.upsertedCount);}
   catch(error){if(error.code!==11000)throw error;const result=await Bucket.updateOne(filter,update,{upsert:false,maxTimeMS:3000});return !!result.matchedCount;}
 }
 function pump(){while(workers<4&&queue.length){
   const event=queue.shift();workers++;
   Promise.resolve().then(()=>record(event)).catch(error=>{loss(event.group);if(now()-lastWarn>60000){lastWarn=now();logger.warn('[Estatísticas] Agregado indisponível:',error?.code||error?.name||'erro');}}).finally(()=>{workers--;pump();if(!workers&&!queue.length)for(const done of waiters){waiters.delete(done);done(true);}});
 }}
 function enqueue(event){if(!connected())return false;if(queue.length>=1000){loss(event.group);return false;}queue.push(event);pump();return true;}
 async function flush(timeout=5000){if(!queue.length&&!workers)return true;return new Promise(resolve=>{let timer;const done=value=>{clearTimeout(timer);waiters.delete(done);resolve(value);};waiters.add(done);timer=setTimeout(()=>done(false),timeout);});}
 async function report(group,days,metadata,sock){
   if(!validGroupId(group)||metadata?.id&&metadata.id!==group)throw new GroupPanelError(400,'Grupo inválido.');
   const p=period(days,now());
   const rows=await Bucket.find({group,bucketStart:{$gte:p.start,$lt:p.end},expiresAt:{$gt:new Date(now())}}).select('bucketStart observed counted categories commands members firstEvent lastEvent').sort({bucketStart:1}).lean();
   const result=aggregateRows(rows,p),people=await currentMembers(result.memberTotals,metadata,sock,{resolveMappings,displayName});
   const first=await Bucket.findOne({group,expiresAt:{$gt:new Date(now())}}).select('firstEvent').sort({firstEvent:1}).lean();
   let accumulated=null;try{accumulated=await historical(sock,group);}catch{/* period remains available if the legacy ranking source is unavailable */}
   const {memberTotals,...safe}=result;
   return {...safe,...people,accumulated,catalogCounts:commandRegistry().counts,days:p.days,from:p.from,through:adicionarDiasDataLocal(p.to,-1),timeZone:TZ,firstRecordedAt:first?.firstEvent||null,generatedAt:new Date(now()),retentionDays:RETENTION,partial:result.saturated||!!losses.get(group)};
 }
 async function groupLeave(group,ids,{botLeft=false}={}){
   if(!validGroupId(group))return;
   if(botLeft){for(let i=queue.length-1;i>=0;i--)if(queue[i].group===group)queue.splice(i,1);await flush(3000);await Bucket.deleteMany({group});losses.delete(group);return;}
   const clean=[...new Set((ids||[]).map(normalizarJidUsuario).filter(Boolean))];if(!clean.length)return;
   for(const event of queue)if(event.group===group&&clean.includes(event.member))event.member=null;
   await flush(3000);const $unset=Object.fromEntries(clean.map(id=>['members.'+memberKey(id),'']));await Bucket.updateMany({group},{$unset});
 }
 return {record,enqueue,flush,report,groupLeave};
}
const defaultStatistics=createGroupStatistics();
module.exports={createGroupStatistics,defaultStatistics,makeRouterTracker,classifyCommand,metricEvent,period,aggregateRows,currentMembers,reportCsv,commandRegistry,MAX_BUCKET,RETENTION,UNKNOWN,NONPUBLIC};
