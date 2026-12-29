'use strict';
const mongoose=require('mongoose');
const {randomBytes,createHash}=require('node:crypto');
const Season=require('../models/groups/TicoSeason'),Participant=require('../models/groups/TicoSeasonParticipant'),GrupoConfig=require('../models/GrupoConfig');
const {resolveVerifiedUserContext}=require('./tico-user-identity-context');
const {authorizeAgendaGroup}=require('./tico-scheduler/agenda-access');
const {GroupPanelError,participantFor,validGroupId}=require('./tico-group-panel-access');
const {getGroupAccessStatus}=require('./tico-group-access-policy');
const {getParticipantJids,normalizarJidUsuario,resolveIdentityMappings,resolveDisplayName,validarNomeExibicao}=require('../utils/identity');
const {hojeStr,agoraLocal,adicionarDiasDataLocal,criarDataNoFuso}=require('../utils/tempo');
const {invalidateGrupoConfigCache}=require('./tico-router/group-config-cache');
const {achievements}=require('./tico-achievement-service');
const {createAsyncTtlCache}=require('./tico-cache');
const DAY=86400000,MIN=60000,MAX_DAY=10,WINDOW_MIN=30,MAX_PARTICIPANTS=500,KEEP=90*DAY,MIN_AWARD_DAYS=3;
const fail=(status,message)=>{throw new GroupPanelError(status,message);};
const validId=id=>typeof id==='string'&&/^[a-f0-9]{24}$/i.test(id);
const validCode=code=>typeof code==='string'&&/^[a-f0-9]{8}$/i.test(code);
function seasonEnd(date,days){
 const local=agoraLocal(date),[y,m,d]=adicionarDiasDataLocal(local.iso,days).split('-').map(Number);
 return criarDataNoFuso(y,m,d,local.hora,local.minuto,local.segundo);
}
function normalizeDays(rows){
 const byDay=new Map();
 for(const row of rows)for(const day of row.days||[]){
   if(!/^\d{4}-\d{2}-\d{2}$/u.test(day.day))continue;
   if(!byDay.has(day.day))byDay.set(day.day,new Set());
   for(const slot of day.slots||[])if(Number.isInteger(slot)&&slot>=0&&slot<48)byDay.get(day.day).add(slot);
 }
 return [...byDay.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([day,slots])=>({day,slots:[...slots].sort((a,b)=>a-b).slice(0,MAX_DAY)})).filter(r=>r.slots.length).slice(0,31);
}
function seasonStats(rows,now=new Date()){
 const days=normalizeDays(rows),today=hojeStr(now),since=adicionarDiasDataLocal(today,-6);
 let weekly=0,points=0;
 for(const day of days){points+=day.slots.length;if(day.day>=since&&day.day<=today)weekly+=day.slots.length;}
 const last=Math.max(0,...rows.map(r=>new Date(r.lastScoreAt||0).getTime()||0));
 return {points,days:days.length,weekly,lastScoreAt:last};
}
function scoreWindow({time,category,text,isCommand},now){
 if(isCommand||!['text','messages','stickers','images','videos','audios','documents'].includes(category))return null;
 if(['text','messages'].includes(category)&&String(text||'').trim().replace(/\s+/gu,' ').length<5)return null;
 let raw=Number(time);if(!Number.isFinite(raw)||raw<=0)return null;if(raw<1e12)raw*=1000;
 if(raw>now.getTime()+MIN||raw<now.getTime()-5*MIN)return null;
 const moment=new Date(raw),local=agoraLocal(moment);
 return {time:moment,day:local.iso,slot:Math.floor((local.hora*60+local.minuto)/WINDOW_MIN)};
}
function seasonDto(row,now){if(!row)return null;return {code:row.code,name:row.name,startAt:row.startAt,endAt:row.endAt,status:row.status==='active'&&row.endAt<=now?'closing':row.status};}
function createSeasonService({Seasons=Season,Participants=Participant,Config=GrupoConfig,identity=resolveVerifiedUserContext,groupAccess=authorizeAgendaGroup,getPlan=getGroupAccessStatus,resolveMappings=resolveIdentityMappings,displayName=resolveDisplayName,awards=achievements,now=()=>new Date(),invalidate=invalidateGrupoConfigCache,
 scope='community',scorePolicy=null,divisionFor=null,graceMs=0,isEnabled=()=>true}={}){
 const creatureScope=scope==='creatures';
 if(!creatureScope&&scope!=='community')throw Error('Escopo de temporada inválido');
 const scopeFilter=creatureScope?{scope:'creatures'}:{scope:{$ne:'creatures'}};
 const activeSlot=creatureScope?2:1,flag=creatureScope?'temporadaCriaturasAtivaId':'temporadaAtivaId';
 async function assertEnabled(group){if((await isEnabled(group))!==true)fail(403,'Liga de criaturas ainda não habilitada neste grupo.');}
 let indexes;function init(){return indexes||(indexes=Promise.all([Seasons.createIndexes?.(),Participants.createIndexes?.()]).catch(e=>{indexes=null;throw e;}));}
 const scoredWindows=new Map();
 const identityCache=new Map(),cachedIdentity=createAsyncTtlCache({ttlMs:60_000,cache:identityCache,shouldCache:()=>identityCache.size<3000});
 // A camada de cache apenas reduz consultas de identidade; a elegibilidade da temporada é persistente.
 function identify(raw){if(identityCache.size>=3000)cachedIdentity.clear();return cachedIdentity.getOrLoad(raw,()=>identity(raw));}
 async function assertPlan(group){const plan=await getPlan(group,{skipCache:true});if(plan==='unavailable')fail(503,'Não foi possível confirmar o plano do grupo.');if(plan!=='full')fail(403,'Temporadas exigem acesso completo do Tico no grupo.');}
 async function setFlag(group,id){await Config.updateOne({idGrupo:group},{$set:{[flag]:String(id)}},{upsert:true});invalidate(group);}
 async function clearFlag(group,id){await Config.updateOne({idGrupo:group,[flag]:String(id)},{$set:{[flag]:null}});invalidate(group);}
 async function current(group){return Seasons.findOne({...scopeFilter,idGrupo:group,status:{$in:['active','finalizing']}}).lean();}
 async function start(sock,group,person,{name,duration,requestId,consent}){
   await groupAccess(sock,group,person,{admin:true});await assertPlan(group);await assertEnabled(group);
   if(consent!==true||typeof name!=='string'||!name.trim()||name.length>80||/[\u0000-\u001f\u007f]/u.test(name)||![7,14,30].includes(Number(duration))||typeof requestId!=='string'||!requestId.length||requestId.length>160)fail(400,'Informe nome, duração e autorização da temporada.');
   await init();const key=createHash('sha256').update(JSON.stringify([creatureScope?'creature_season':'season',group,person.id,requestId])).digest('hex');
   const previous=await Seasons.findOne({...scopeFilter,requestKey:key,idGrupo:group}).lean();
   if(previous){if(previous.status==='active'&&previous.endAt>now())await setFlag(group,previous._id);else fail(409,'Esta temporada já foi processada.');return seasonDto(previous,now());}
   if(await current(group))fail(409,'Já existe uma temporada ativa ou aguardando encerramento.');
   const time=now(),endAt=seasonEnd(time,Number(duration));
   let row;try{row=await Seasons.create({scope,idGrupo:group,code:randomBytes(4).toString('hex'),name:name.trim(),owner:person.id,startAt:time,endAt,activeSlot,requestKey:key,status:'active'});}
   catch(e){if(e.code===11000)fail(409,'Outra temporada foi iniciada neste grupo. Atualize.');throw e;}
   await setFlag(group,row._id);return seasonDto(row,now());
 }
 async function cancel(sock,group,person,code){
   await groupAccess(sock,group,person,{admin:true,full:false,allowInactive:true});
   if(!validCode(code))fail(400,'Código inválido.');
   const row=await Seasons.findOneAndUpdate({...scopeFilter,idGrupo:group,code:code.toLowerCase(),status:'active'},{$set:{status:'cancelled',finishedAt:now(),purgeAt:new Date(now().getTime()+KEEP)},$unset:{activeSlot:1}},{returnDocument:'after'}).lean();
   if(!row)fail(409,'A temporada já foi encerrada ou está em finalização.');
   await clearFlag(group,row._id);return seasonDto(row,now());
 }
 async function join(sock,group,person,code,consent){
   await groupAccess(sock,group,person,{full:true});await assertPlan(group);await assertEnabled(group);
   if(consent!==true||!validCode(code))fail(400,'Confirme a participação nesta temporada.');
   await init();const season=await Seasons.findOne({...scopeFilter,idGrupo:group,code:code.toLowerCase(),status:'active',endAt:{$gt:now()}}).lean();
   if(!season)fail(404,'Temporada indisponível.');
   for(let attempt=0;attempt<15;attempt++){
     const own=await Participants.find({season:season._id,owner:{$in:person.aliases},optedIn:true}).lean();
     if(own.length){if(creatureScope)await awards.grantSeason(person,'creature_league_participant');return {joined:true,...seasonStats(own,now())};}
     const active=await Participants.find({season:season._id,optedIn:true}).select('slot').limit(MAX_PARTICIPANTS+1).lean();
     if(active.length>=MAX_PARTICIPANTS)fail(409,'Limite de participantes atingido.');
     const used=new Set(active.map(r=>r.slot));let slot=0;while(used.has(slot))slot++;
     if(slot>=MAX_PARTICIPANTS)fail(409,'Limite de participantes atingido.');
     try{await Participants.create({scope,season:season._id,owner:person.id,aliases:person.aliases,optedIn:true,joinedAt:now(),stateAt:now(),slot,purgeAt:new Date(season.endAt.getTime()+KEEP)});if(creatureScope)await awards.grantSeason(person,'creature_league_participant');return {joined:true,points:0,days:0,weekly:0};}
     catch(e){if(e.code!==11000)throw e;}
   }
   fail(409,'A temporada foi atualizada. Tente novamente.');
 }
 async function leave(group,person,code){
   if(!validCode(code))fail(400,'Código inválido.');
   const season=await Seasons.findOne({...scopeFilter,idGrupo:group,code:code.toLowerCase()}).lean();if(!season)fail(404,'Temporada indisponível.');
   await Participants.deleteMany({season:season._id,owner:{$in:person.aliases}});
   return {joined:false};
 }
 async function record({group,seasonId,actor,time,category,text,isCommand=false}){
   if(creatureScope||!validGroupId(group)||!validId(seasonId)||!normalizarJidUsuario(actor))return false;
   const window=scoreWindow({time,category,text,isCommand},now());if(!window)return false;
   const cacheKey=seasonId+':'+actor,cacheWindow=window.day+':'+window.slot;
   if(scoredWindows.get(cacheKey)===cacheWindow)return false;
   const rememberWindow=()=>{if(scoredWindows.size>=10000)scoredWindows.clear();scoredWindows.set(cacheKey,cacheWindow);};
   const season=await Seasons.findOne({...scopeFilter,_id:seasonId,idGrupo:group,status:'active',startAt:{$lte:window.time},endAt:{$gt:now()}}).lean();
   if(!season||window.time>=season.endAt)return false;
   if(await getPlan(group)!=='full')return false;
   const person=await identify(actor);
   // Não cria participante no momento do score: opt-in explícito obrigatório.
   for(let attempt=0;attempt<10;attempt++){
     const rows=await Participants.find({season:season._id,owner:{$in:person.aliases},optedIn:true}).lean();
     if(!rows.length)return false;
     const eligible=rows.filter(r=>r.joinedAt<=window.time);if(!eligible.length)return false;
     const merged=normalizeDays(eligible),day=merged.find(r=>r.day===window.day);
     if(day&&(day.slots.includes(window.slot)||day.slots.length>=MAX_DAY)){rememberWindow();return false;}
     if(day)day.slots.push(window.slot);else merged.push({day:window.day,slots:[window.slot]});
     const row=eligible.find(r=>r.owner===person.id)||eligible.sort((a,b)=>String(a.owner).localeCompare(String(b.owner)))[0];
     const update=await Participants.updateOne({_id:row._id,revision:row.revision,optedIn:true,joinedAt:{$lte:window.time}},{$set:{days:normalizeDays([{days:merged}])},$max:{lastScoreAt:window.time},$inc:{revision:1}});
     if(update.matchedCount){rememberWindow();return true;}
   }
   return false;
 }
 async function rankRows(season,metadata){
   const rows=await Participants.find({season:season._id,optedIn:true}).limit(MAX_PARTICIPANTS).lean();
   const ids=[...new Set([...rows.map(r=>r.owner),...(metadata.participants||[]).flatMap(getParticipantJids)].filter(Boolean))];
   const mappings=ids.length?await resolveMappings(ids,{verifiedOnly:true,...(creatureScope?{throwOnError:true}:{})}):[];
   const map=new Map();for(const id of ids)map.set(id,new Set([id]));
   for(const m of mappings){if(!map.has(m.pn))map.set(m.pn,new Set([m.pn]));if(!map.has(m.lid))map.set(m.lid,new Set([m.lid]));map.get(m.pn).add(m.lid);map.get(m.lid).add(m.pn);}
   const byParticipant=new Map();
   for(const row of rows){
     const aliases=[...(map.get(row.owner)||[row.owner])],matches=new Set(aliases.map(id=>participantFor(metadata,id)).filter(Boolean));
     if(matches.size!==1)continue;
     const p=[...matches][0];if(!byParticipant.has(p))byParticipant.set(p,{rows:[],aliases:new Set(),participant:p});
     const entry=byParticipant.get(p);entry.rows.push(row);for(const id of [...aliases,...getParticipantJids(p)])if(participantFor(metadata,id)===p)entry.aliases.add(id);
   }
   const entries=[...byParticipant.values()].map(entry=>({...entry,owner:entry.rows[0].owner}));
   if(creatureScope&&['finalizing','finished'].includes(season.status)){
     return entries.flatMap(entry=>{const snapshots=(season.finalRanks||[]).filter(r=>[r.owner,...(r.aliases||[])].some(id=>entry.aliases.has(id)));if(snapshots.length!==1)return [];const r=snapshots[0];return [{...entry,points:r.points,days:r.days,weekly:r.weekly,lastScoreAt:r.lastScoreAt,rank:r.rank}];}).sort((a,b)=>a.rank-b.rank);
   }
   const cutoff=new Date(Math.min(now().getTime(),season.endAt.getTime()));
   const scores=creatureScope?await scorePolicy({season,entries,now:cutoff}):null;
   const list=entries.map(entry=>({...entry,...(creatureScope?(scores.get(entry.owner)||{points:0,days:0,weekly:0,lastScoreAt:0}):seasonStats(entry.rows,cutoff))}))
     .filter(row=>row.points>0).sort((a,b)=>b.points-a.points||b.days-a.days||a.lastScoreAt-b.lastScoreAt||a.owner.localeCompare(b.owner));
   return list.map((r,i)=>({...r,rank:i+1}));
 }
 async function publicRank(sock,entries,weekly=false){
   const list=weekly?[...entries].filter(r=>r.weekly>0).sort((a,b)=>b.weekly-a.weekly||b.days-a.days||a.lastScoreAt-b.lastScoreAt||a.owner.localeCompare(b.owner)).slice(0,3):entries.slice(0,10);
   return Promise.all(list.map(async(row,i)=>{
     let name;try{name=await displayName(row.owner,sock,{},{fallback:'Participante'});}catch{}
     return {rank:weekly?i+1:row.rank,name:validarNomeExibicao(name,[...row.aliases])||'Participante',points:weekly?row.weekly:row.points,days:row.days,...(creatureScope?{division:divisionFor(row.points).nome}:{})};
   }));
 }
 async function view(sock,group,person,code=null){
   if(code&&!validCode(code))fail(400,'Código inválido.');
   const ctx=await groupAccess(sock,group,person,{full:false,allowInactive:true});
   const active=await current(group);
   const season=code?await Seasons.findOne({...scopeFilter,idGrupo:group,code:code.toLowerCase()}).lean():active||await Seasons.findOne({...scopeFilter,idGrupo:group,status:'finished'}).sort({endAt:-1}).lean();
   const history=await Seasons.find({...scopeFilter,idGrupo:group,status:{$in:['finished','cancelled']}}).sort({endAt:-1}).limit(5).lean();
   if(!season&&code)fail(404,'Temporada não encontrada.');
   if(!season)return {season:null,rank:[],highlights:[],history:history.map(r=>seasonDto(r,now())),mine:{joined:false,points:0,days:0}};
   const joined=await Participants.find({season:season._id,owner:{$in:person.aliases},optedIn:true}).lean();
   const entries=season.status==='cancelled'?[]:await rankRows(season,ctx.metadata);
   const mine=entries.find(r=>person.aliases.some(id=>r.aliases.has(id)));
   const [rank,highlights]=await Promise.all([publicRank(sock,entries),publicRank(sock,entries,true)]);
   return {season:seasonDto(season,now()),hasActiveSeason:Boolean(active),rank,highlights,mine:{joined:joined.length>0,points:mine?.points||0,days:mine?.days||0,rank:mine?.rank||null,...(creatureScope?{division:divisionFor(mine?.points||0).nome,weekly:mine?.weekly||0}:{})},history:history.map(r=>seasonDto(r,now()))};
 }
 async function mine(person){
   const rows=await Participants.find({...scopeFilter,owner:{$in:person.aliases},optedIn:true}).select('season days lastScoreAt').sort({createdAt:-1}).limit(60).lean();
   const seasons=await Seasons.find({...scopeFilter,_id:{$in:rows.map(r=>r.season)},status:{$ne:'cancelled'}}).select('code name idGrupo startAt endAt status').sort({endAt:-1}).limit(30).lean();
   const configs=await Config.find({idGrupo:{$in:[...new Set(seasons.map(r=>r.idGrupo))]}}).select('idGrupo nomeGrupo nomeCustom').lean();const names=new Map(configs.map(c=>[c.idGrupo,c.nomeCustom||c.nomeGrupo||'Grupo participante']));
   return seasons.map(season=>({...seasonDto(season,now()),id:String(season._id),groupName:String(names.get(season.idGrupo)||'Grupo participante').slice(0,100),...seasonStats(rows.filter(r=>String(r.season)===String(season._id)),now())}));
 }
 async function available(sock,person){
   if(!sock?.user||typeof sock.groupFetchAllParticipating!=='function')return {available:false,items:[]};
   let groups;try{groups=await sock.groupFetchAllParticipating();}catch{return {available:false,items:[]};}
   const ids=Object.entries(groups||{}).filter(([id,m])=>validGroupId(id)&&person.aliases.some(alias=>participantFor(m,alias))).map(([id])=>id);
   const active=await Seasons.find({...scopeFilter,idGrupo:{$in:ids},status:'active',endAt:{$gt:now()}}).sort({endAt:1}).limit(30).lean(),items=[];
   for(const item of active){try{const ctx=await groupAccess(sock,item.idGrupo,person,{full:false,allowInactive:true});const plan=await getPlan(item.idGrupo);const joined=await Participants.exists({season:item._id,owner:{$in:person.aliases},optedIn:true});items.push({...seasonDto(item,now()),id:String(item._id),groupName:String(ctx.metadata.subject||'Grupo participante').slice(0,100),joined:Boolean(joined),canJoin:plan==='full'});}catch{}}
   return {available:true,items};
 }
 async function joinOwn(sock,person,id,consent){if(!validId(id))fail(400,'Temporada inválida.');const row=await Seasons.findOne({...scopeFilter,_id:id}).lean();if(!row)fail(404,'Temporada indisponível.');return join(sock,row.idGrupo,person,row.code,consent);}
 async function viewOwn(sock,person,id){if(!validId(id))fail(400,'Temporada inválida.');const row=await Seasons.findOne({...scopeFilter,_id:id}).lean();if(!row)fail(404,'Temporada indisponível.');return view(sock,row.idGrupo,person,row.code);}
 async function leaveOwn(person,id){if(!validId(id))fail(400,'Temporada inválida.');const row=await Seasons.findOne({...scopeFilter,_id:id}).lean();if(!row)fail(404,'Temporada indisponível.');await Participants.deleteMany({season:id,owner:{$in:person.aliases}});return {joined:false};}
 async function finalize(sock,season,isCurrent=()=>true){
   if(!isCurrent())return false;
   let row=season;
   if((row.scope==='creatures')!==creatureScope)return false;
   if(creatureScope&&(await isEnabled(row.idGrupo))!==true)return false;
   if(row.status==='active'){
     if(new Date(row.endAt).getTime()>now().getTime()-graceMs)return false;
     let metadata;try{metadata=await sock.groupMetadata(row.idGrupo);}catch{
       // Sem prova da participação após sete dias, não concede títulos nem inventa vencedores.
       if(now().getTime()-row.endAt.getTime()>7*DAY){const result=await Seasons.updateOne({_id:row._id,status:'active'},{$set:{status:'cancelled',finishedAt:now(),purgeAt:new Date(now().getTime()+KEEP)},$unset:{activeSlot:1}});if(result.matchedCount)await clearFlag(row.idGrupo,row._id);}
       return false;
     }
     if(!Array.isArray(metadata?.participants)||(metadata.id&&metadata.id!==row.idGrupo)||!(participantFor(metadata,sock.user?.id)||participantFor(metadata,sock.user?.lid)))return false;
     const entries=await rankRows(row,metadata),winners=entries.slice(0,3).filter(r=>r.days>=MIN_AWARD_DAYS).map(r=>({owner:r.owner,aliases:[...r.aliases],rank:r.rank,points:r.points,days:r.days,awarded:false}));
     const finalRanks=creatureScope?entries.map(r=>({owner:r.owner,aliases:[...r.aliases],rank:r.rank,points:r.points,days:r.days,weekly:r.weekly,lastScoreAt:r.lastScoreAt})):null;
     row=await Seasons.findOneAndUpdate({...scopeFilter,_id:row._id,status:'active',endAt:{$lte:new Date(now().getTime()-graceMs)}},{$set:{status:'finalizing',winners,...(creatureScope?{finalRanks}:{})}},{returnDocument:'after'}).lean();
     if(!row)return false;
   }
   for(const winner of row.winners||[]){
     if(winner.awarded||!isCurrent())continue;
     const person=await identity(winner.owner);
     if(await Participants.exists({season:row._id,owner:{$in:person.aliases},optedIn:true})){
       await awards.grantSeason(person,creatureScope?'creature_season_top3':'season_top3');if(winner.rank===1)await awards.grantSeason(person,creatureScope?'creature_season_champion':'season_champion');
     }
     await Seasons.updateOne({_id:row._id,status:'finalizing','winners.owner':winner.owner},{$set:{'winners.$.awarded':true}});
   }
   const result=await Seasons.updateOne({_id:row._id,status:'finalizing',winners:{$not:{$elemMatch:{awarded:false}}}},{$set:{status:'finished',finishedAt:now(),purgeAt:new Date(now().getTime()+KEEP)},$unset:{activeSlot:1}});
   if(result.matchedCount)await clearFlag(row.idGrupo,row._id);
   return Boolean(result.matchedCount);
 }
 async function tick(sock,{isCurrent=()=>true}={}){
   if(!sock?.user||!isCurrent())return;
   const due=await Seasons.find({...scopeFilter,$or:[{status:'active',endAt:{$lte:new Date(now().getTime()-graceMs)}},{status:'finalizing'}]}).sort({endAt:1}).limit(15).lean();
   for(const row of due){if(!isCurrent())break;await finalize(sock,row,isCurrent).catch(e=>console.warn('[Temporada] Finalização pendente:',e.code||e.name));}
 }
 async function groupLeave(group,ids,{botLeft=false}={}){
   const rows=await Seasons.find({...scopeFilter,idGrupo:group,status:{$in:['active','finalizing','finished']}}).limit(50).lean();
   if(botLeft)for(const row of rows.filter(r=>r.status==='active')){
     await Seasons.updateOne({_id:row._id,status:'active'},{$set:{status:'cancelled',purgeAt:new Date(now().getTime()+KEEP),finishedAt:now()},$unset:{activeSlot:1}});await clearFlag(group,row._id);
   }
   if(ids.length)await Participants.deleteMany({season:{$in:rows.map(r=>r._id)},owner:{$in:ids}});
 }
 return {start,cancel,join,leave,record,view,mine,available,joinOwn,viewOwn,leaveOwn,tick,finalize,groupLeave};
}
const seasons=createSeasonService();
const {criarPontuacaoCriaturas,divisaoPorPontos}=require('../utils/games/tico-creatures/ligas');
const {LIMITES}=require('../config/tico-creatures/ligas');
const createCreatureSeasonService=(options={})=>createSeasonService({scope:'creatures',scorePolicy:criarPontuacaoCriaturas(),divisionFor:divisaoPorPontos,graceMs:LIMITES.graceMs,isEnabled:group=>require('../utils/games/tico-creatures/ativacao').obterAtivacaoGrupo('league',group),identity:raw=>resolveVerifiedUserContext(raw,{strict:true}),...options});
const creatureSeasons=createCreatureSeasonService();
const seasonLifecycle={
 async tick(sock,options){await Promise.all([seasons.tick(sock,options),creatureSeasons.tick(sock,options)]);},
 async groupLeave(group,ids,options){await Promise.all([seasons.groupLeave(group,ids,options),creatureSeasons.groupLeave(group,ids,options)]);},
};
module.exports={MAX_DAY,WINDOW_MIN,MIN_AWARD_DAYS,normalizeDays,seasonStats,scoreWindow,createSeasonService,createCreatureSeasonService,seasons,creatureSeasons,seasonLifecycle};
