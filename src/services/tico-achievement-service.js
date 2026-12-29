'use strict';
const mongoose=require('mongoose');
const Usuario=require('../models/Usuario'),CarteiraGrupo=require('../models/CarteiraGrupo'),DailyStreak=require('../models/DailyStreak');
const Creature=require('../models/games/tico-creatures/Creature'),Relacionamento=require('../models/Relacionamento');
const {CreatureBattle,CreatureExpedition}=require('../models/games/tico-creatures');
const {obterEspeciePorId}=require('../config/tico-creatures/catalogo');
const {CONQUISTAS,getAchievement}=require('../config/tico-achievements');
const {calcularTotalAcumulado}=require('../utils/message-count');
const {levelFromXpGlobal}=require('../utils/economy/xp');
const {hojeStr,diffDias}=require('../utils/tempo');
const {resolveVerifiedUserContext}=require('./tico-user-identity-context');
const {GroupPanelError}=require('./tico-group-panel-access');
const fail=(status,message)=>{throw new GroupPanelError(status,message);};
const num=value=>Number.isFinite(Number(value))?Math.max(0,Math.floor(Number(value))):0;
function dateKey(value){return typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/u.test(value)&&!Number.isNaN(Date.parse(value+'T00:00:00Z'))&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value?value:null;}
function mergeStreak(rows,today){
 const valid=rows.filter(row=>dateKey(row.lastClaim)).sort((a,b)=>b.lastClaim.localeCompare(a.lastClaim)||num(b.streak)-num(a.streak));
 const last=valid[0],totalClaims=Math.max(0,...rows.map(r=>num(r.totalClaims))),best=Math.min(totalClaims,Math.max(0,...rows.map(r=>num(r.best))));
 const lastClaim=last?.lastClaim||null,storedStreak=Math.min(totalClaims,num(last?.streak));
 const active=lastClaim&&lastClaim<=today&&diffDias(lastClaim,today)<=1;
 return {lastClaim,storedStreak,streak:active?storedStreak:0,best:Math.max(best,storedStreak),totalClaims,checkedToday:lastClaim===today};
}
function storedAchievements(rows){return new Set(rows.flatMap(r=>Array.isArray(r.achievements)?r.achievements:[]).filter(id=>getAchievement(id)));}
function titleFromRows(rows,{allowExperience=true}={}){
 const active=rows.filter(r=>r.titleUpdatedAt).sort((a,b)=>new Date(b.titleUpdatedAt)-new Date(a.titleUpdatedAt))[0];
 if(!active?.activeTitle)return null;
 const entry=getAchievement(active.activeTitle);
 if(!entry||!storedAchievements(rows).has(entry.id)||(!allowExperience&&entry.category==='experiencia'))return null;
 return {id:entry.id,name:entry.title,emoji:entry.emoji};
}
function earnedOn(rows,id){
 const dates=rows.map(r=>r.earnedAt instanceof Map?r.earnedAt.get(id):r.earnedAt?.[id]).filter(d=>d&&Number.isFinite(new Date(d).getTime())).map(d=>new Date(d).getTime());
 return dates.length?new Date(Math.min(...dates)).toISOString():null;
}
function metricsFrom({users,wallets,creatures,relationship,streak,today}){
 // Alias-linked counters are alternative sources; never add the user's totals to the same wallets.
 const messages=calcularTotalAcumulado({usuarios:users,carteiras:wallets,campo:'mensagens'});
 const quiz=calcularTotalAcumulado({usuarios:users,carteiras:wallets,campo:'quizPoints'});
 const xp=calcularTotalAcumulado({usuarios:users,carteiras:wallets,campo:'xp'});
 const fish=calcularTotalAcumulado({carteiras:wallets.map(w=>({idGrupo:w.idGrupo,fish:w.statsPesca?.totalPescados})),campo:'fish'});
 // Prata pertence ao grupo. Nunca usa Usuario.gold legado ou soma duas carteiras PN/LID.
 const silver=Math.max(0,...wallets.map(w=>num(w.gold)+num(w.banco?.amount)));
 const ids=['xp100','msg50','quiz5','gold500','roubo3'];
 const missions=Math.max(0,...users.filter(u=>u.dailyMissions?.date===today).map(u=>ids.filter(id=>u.dailyMissions?.claimed?.[id]===true).length));
 return {messages:num(messages),quiz:num(quiz),level:Math.max(1,levelFromXpGlobal(xp)),fish:num(fish),silver:num(silver),creatures:num(creatures),relationship:relationship?1:0,missions,checkins:streak.totalClaims,best:streak.best,award:0};
}
function createAchievementService({Streak=DailyStreak,User=Usuario,Wallet=CarteiraGrupo,Creatures=Creature,Relationships=Relacionamento,Battles=CreatureBattle,Expeditions=CreatureExpedition,identity=resolveVerifiedUserContext,now=()=>new Date()}={}){
 let indexes;function init(){return indexes||(indexes=Promise.resolve(Streak.createIndexes?.()).catch(e=>{indexes=null;throw e;}));}
 async function rows(person){return Streak.find({idWhatsApp:{$in:person.aliases}}).lean();}
 async function ensure(person){
   await init();
   try{await Streak.updateOne({idWhatsApp:person.id},{$setOnInsert:{idWhatsApp:person.id}},{upsert:true,setDefaultsOnInsert:true});}
   catch(e){if(e.code!==11000)throw e;}
 }
 async function unlock(person,id){
   if(!getAchievement(id))fail(400,'Conquista inválida.');
   if(storedAchievements(await rows(person)).has(id))return false;
   await ensure(person);
   const result=await Streak.updateOne({idWhatsApp:person.id,achievements:{$ne:id}},{$addToSet:{achievements:id},$set:{['earnedAt.'+id]:now()}});
   return result.modifiedCount===1;
 }
 async function evaluate(person,{persist=true}={}){
   const today=hojeStr(now());
   let saved=await rows(person);
   const own={$in:person.aliases};
   // Uma compra ou doação não equivale a captura original. O primeiro registro de transferência preserva o captor.
   const captures={acquisitionMethod:'CAPTURE',$or:[{ownerKey:own,'transferHistory.0':{$exists:false}},{'transferHistory.0.from':own}]};
   const [users,wallets,creatures,relationship,species,evolved,boss,expedition]=await Promise.all([
     User.find({idWhatsApp:{$in:person.aliases}}).select('idWhatsApp mensagens xp quizPoints dailyMissions').lean(),
     Wallet.find({idWhatsApp:{$in:person.aliases},idGrupo:/@g\.us$/}).select('idGrupo gold banco.amount quizPoints mensagens xp statsPesca.totalPescados').lean(),
     Creatures.countDocuments(captures),
     Relationships.exists({participantes:own}),
     Creatures.distinct('speciesId',captures),
     Creatures.exists({$or:[{evolutionHistory:{$elemMatch:{source:'PROGRESSION',ownerKey:own}}},{ownerKey:own,'transferHistory.0':{$exists:false},evolutionHistory:{$elemMatch:{source:'PROGRESSION'}}}]}),
     Battles.exists({mode:{$in:['PVE','COOP']},status:'FINISHED',endReason:'TEAM_DEFEATED',outcome:'CHALLENGER_WIN',participantKeys:own,contributedKeys:own}),
     Expeditions.exists({ownerKey:own,status:'COMPLETED'}),
   ]);
   const streak=mergeStreak(saved,today),metrics=metricsFrom({users,wallets,creatures,relationship,streak,today});
   Object.assign(metrics,{creatureAffinities:new Set(species.map(id=>obterEspeciePorId(id)?.affinity).filter(Boolean)).size,creatureEvolution:evolved?1:0,creatureBoss:boss?1:0,creatureExpedition:expedition?1:0});
   const unlocked=storedAchievements(saved),newIds=[];
   for(const definition of CONQUISTAS){
     if(definition.metric==='award'||unlocked.has(definition.id)||num(metrics[definition.metric])<definition.target)continue;
     if(persist){if(await unlock(person,definition.id))newIds.push(definition.id);}
     else unlocked.add(definition.id);
   }
   if(persist){saved=await rows(person);for(const id of storedAchievements(saved))unlocked.add(id);}
   const achievements=CONQUISTAS.map(definition=>{
     const earned=unlocked.has(definition.id),current=definition.metric==='award'?(earned?1:0):num(metrics[definition.metric]);
     return {id:definition.id,emoji:definition.emoji,name:definition.name,title:definition.title,category:definition.category,description:definition.description,target:definition.target,progress:Math.min(definition.target,current),unlocked:earned,earnedAt:earnedOn(saved,definition.id)};
   });
   return {achievements,unlocked:achievements.filter(a=>a.unlocked).length,total:achievements.length,newIds,streak:{lastClaim:streak.lastClaim,current:streak.streak,best:streak.best,totalClaims:streak.totalClaims,checkedToday:streak.checkedToday},title:titleFromRows(saved)};
 }
 async function checkIn(person){
   await init();
   const today=hojeStr(now());
   for(let attempt=0;attempt<5;attempt++){
     const list=await rows(person),streak=mergeStreak(list,today);
     if(streak.checkedToday)return {claimed:false,...await evaluate(person)};
     if(streak.lastClaim&&streak.lastClaim>today)fail(409,'O registro possui data futura. Tente novamente após a correção.');
     const next=streak.lastClaim&&diffDias(streak.lastClaim,today)===1?streak.storedStreak+1:1;
     // A chave canônica e o índice único impedem dois registros no mesmo dia (inclui PN/LID).
     const own=list.find(r=>r.idWhatsApp===person.id);
     try{
       const result=await Streak.updateOne({idWhatsApp:person.id,lastClaim:own?.lastClaim??null},{$set:{lastClaim:today,streak:next,totalClaims:streak.totalClaims+1},$max:{best:Math.max(streak.best,next)},$setOnInsert:{idWhatsApp:person.id}},{upsert:!own,setDefaultsOnInsert:false});
       if(result.matchedCount||result.upsertedCount)return {claimed:true,...await evaluate(person)};
     }catch(e){if(e.code!==11000)throw e;}
   }
   fail(409,'O diário foi atualizado em outra sessão. Tente novamente.');
 }
 async function equip(person,id){
   if(id!==null){
     if(typeof id!=='string'||!getAchievement(id))fail(400,'Título inválido.');
     const current=await evaluate(person);
     if(!current.achievements.some(a=>a.id===id&&a.unlocked))fail(403,'Desbloqueie essa conquista antes de equipar o título.');
   }
   await ensure(person);
   await Streak.updateMany({idWhatsApp:{$in:person.aliases}},{$set:{activeTitle:id,titleUpdatedAt:now()}});
   return titleFromRows(await rows(person));
 }
 async function grantSeason(person,id){
   if(!['season_top3','season_champion','creature_league_participant','creature_season_top3','creature_season_champion'].includes(id))fail(400,'Título de temporada inválido.');
   return unlock(person,id);
 }
 async function readTitle(person,opts={}){return titleFromRows(await rows(person),opts);}
 async function publicTitle(raw,opts={}){
   // Perfil e ranking continuam funcionando quando a base não está disponível.
   if(Streak===DailyStreak&&mongoose.connection.readyState!==1)return null;
   try{return await readTitle(await identity(raw),opts);}catch{return null;}
 }
 return {evaluate,checkIn,equip,grantSeason,readTitle,publicTitle};
}
module.exports={CONQUISTAS,mergeStreak,metricsFrom,titleFromRows,createAchievementService,achievements:createAchievementService()};
