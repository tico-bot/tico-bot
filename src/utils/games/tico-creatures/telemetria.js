'use strict';
// Telemetria operacional agregada; não grava conteúdo, comando individual, ID ou saldo.
const {AsyncLocalStorage}=require('node:async_hooks');
const {performance}=require('node:perf_hooks');
const mongoose=require('mongoose');
const BotLog=require('../../../models/BotLog');
const {FEATURES,listarGruposRollout}=require('./ativacao');
const {avaliarIndicadoresPiloto}=require('./piloto');
const ORIGIN='tico-creatures-metrics',MINUTE=60000,WINDOW=60*MINUTE,STALE=2*MINUTE;
const BINS=Object.freeze([50,100,250,500,1000,1500,3000,5000,10000,30000,60000]);
const ZERO=()=>({samples:0,deliveryErrors:0,validationErrors:0,handlerErrors:0,...Object.fromEntries(BINS.map((_,i)=>['h'+i,0])),overflow:0});
const PROPOSED_LIMITS=Object.freeze({maxPendingRewards:0,maxStuckBattles:0,maxBattleTimeouts:10,maxOperationLatencyMsP95:3000,maxCardDeliveryFailures:3,maxValidationErrors:20,maxEnabledGroups:1});
function validCounter(n){return Number.isSafeInteger(n)&&n>=0;}
function p95(c){
 if(!c.samples)return null;
 const target=Math.ceil(c.samples*.95);let total=0;
 for(let i=0;i<BINS.length;i++){total+=c['h'+i];if(total>=target)return BINS[i];}
 return BINS.at(-1)+1; // overflow nunca passa despercebido.
}
function createPilotTelemetry({Model=BotLog,enabled=()=>process.env.TICO_CREATURES_METRICS_ENABLED==='true'&&mongoose.connection.readyState===1,clock=()=>Date.now(),monotonic=()=>performance.now(),maxPending=16}={}){
 const scope=new AsyncLocalStorage();let pending=0,dropped=0,firstDrop=null,lastDrop=null;
 function feedback(type){const c=scope.getStore();if(!c)return;if(type==='aviso')c.validationErrors++;else if(type==='erro'){c.validationErrors++;c.handlerErrors++;}}
 function markDropped(){dropped++;firstDrop??=clock();lastDrop=clock();}
 async function persist(c,elapsed){
  if(!enabled())return;
  if(pending>=maxPending){markDropped();return;}
  pending++;
  try{
   const timestamp=new Date(Math.floor(clock()/MINUTE)*MINUTE);
   const data=ZERO();data.samples=1;data.deliveryErrors=c.deliveryErrors;data.validationErrors=c.validationErrors;data.handlerErrors=c.handlerErrors;
   const bin=BINS.findIndex(n=>elapsed<=n);if(bin<0)data.overflow=1;else data['h'+bin]=1;
   const $inc=Object.fromEntries(Object.entries(data).filter(([,n])=>n>0).map(([k,n])=>['auditoriaCriaturas.'+k,n]));
   const filter={origem:ORIGIN,timestamp};
   try{await Model.updateOne(filter,{$setOnInsert:{tipo:'info',mensagem:'Indicadores operacionais agregados do Tico Criaturas',origem:ORIGIN,timestamp},$inc},{upsert:true,maxTimeMS:2000});}
   catch(error){if(error?.code!==11000)throw error;await Model.updateOne(filter,{$inc},{maxTimeMS:2000});}
  }catch{markDropped();}finally{pending--;}
 }
 async function run(context,dispatch){
  if(!enabled())return dispatch(context);
  const started=monotonic(),c={deliveryErrors:0,validationErrors:0,handlerErrors:0};
  let handled=false;
  const sock=context.sock;
  const decorated=sock&&typeof sock.sendMessage==='function'?new Proxy(sock,{get(target,key){
   if(key==='sendMessage')return async(...args)=>{try{return await target.sendMessage(...args);}catch(error){c.deliveryErrors++;throw error;}};
   const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
  }}):sock;
  try{return await scope.run(c,async()=>{const result=await dispatch({...context,sock:decorated});handled=result===true;return result;});}
  catch(error){handled=true;c.handlerErrors++;throw error;}
  finally{if(handled)await persist(c,Math.max(0,monotonic()-started));}
 }
 async function read(now=clock()){
  const start=new Date(Math.floor((now-WINDOW)/MINUTE)*MINUTE),end=new Date(Math.floor(now/MINUTE)*MINUTE);
  const rows=await Model.find({origem:ORIGIN,timestamp:{$gte:start,$lte:end}}).select('auditoriaCriaturas').limit(62).lean();
  const counts=ZERO();let invalid=false;
  if(rows.length>61)invalid=true;
  for(const row of rows){for(const k of Object.keys(counts)){const n=row.auditoriaCriaturas?.[k]??0;if(!validCounter(n)||!Number.isSafeInteger(counts[k]+n)){invalid=true;continue;}counts[k]+=n;}}
  const bins=BINS.reduce((sum,_,i)=>sum+counts['h'+i],counts.overflow);
  const loss=lastDrop!==null&&lastDrop>=now-WINDOW;
  return {counts,latencyP95Ms:p95(counts),windowMinutes:60,coverageComplete:!invalid&&!loss&&bins===counts.samples,droppedInProcess:dropped,firstDropAt:firstDrop,lastDropAt:lastDrop};
 }
 return {feedback,run,read};
}
const telemetry=createPilotTelemetry();
let creatureCommands;
function isCreatureCommand(word){
 if(!creatureCommands){const cat=require('../../../services/tico-commands/public-catalog').getPublicCommandCatalog();creatureCommands=new Set(cat.commands.filter(x=>x.category==='creatures').flatMap(x=>[x.command,...x.aliases]).map(x=>x.toLowerCase()));}
 return creatureCommands.has(String(word||'').toLowerCase());
}
async function collectPilotMetrics({env=process.env,now=Date.now(),collector=telemetry,Group=require('../../../models/GrupoConfig'),Battle=require('../../../models/games/tico-creatures/CreatureBattle'),Reward=require('../../../models/games/tico-creatures/CreatureRewardLedger')}={}){
 const configured=[...new Set(Object.keys(FEATURES).flatMap(f=>listarGruposRollout(f,env)))];
 const eligible=configured.length?await Group.find({idGrupo:{$in:configured},ticoCriaturasAtivo:true,botAtivo:{$ne:false}}).select('idGrupo').lean():[];
 const groups=[...new Set(eligible.map(r=>r.idGrupo).filter(id=>configured.includes(id)))];
 const filter={groupId:{$in:groups}},before=new Date(now-STALE);
 const [pendingRewards,stuckBattles,battleTimeouts,operational]=await Promise.all([
  groups.length?Reward.countDocuments({...filter,status:{$in:['PENDING','FAILED_RETRYABLE']},createdAt:{$lt:before}}):0,
  groups.length?Battle.countDocuments({...filter,$or:[{status:'INVITED',invitationExpiresAt:{$lt:before}},{status:{$in:['WAITING_ACTIONS','RESOLVING']},turnDeadline:{$lt:before}}]}):0,
  groups.length?Battle.countDocuments({...filter,status:'FINISHED',finishedAt:{$gte:new Date(now-WINDOW)},endReason:{$in:['INACTIVITY','BOTH_INACTIVE','TURN_LIMIT']}}):0,
  collector.read(now),
 ]);
 const metrics={pendingRewards,stuckBattles,battleTimeouts,enabledGroups:groups.length};
 if(env.TICO_CREATURES_METRICS_ENABLED==='true'&&operational.coverageComplete&&operational.counts.samples>0){metrics.operationLatencyMsP95=operational.latencyP95Ms;metrics.cardDeliveryFailures=operational.counts.deliveryErrors;metrics.validationErrors=operational.counts.validationErrors;}
 // Incidentes críticos exigem auditoria explícita. Não inventar zero nem aprovar limites.
 return {metrics,operational,proposedLimits:PROPOSED_LIMITS,assessment:avaliarIndicadoresPiloto(metrics,{}),requiresManualIntegrityReview:true,configuredGroupCount:configured.length};
}
module.exports={ORIGIN,BINS,PROPOSED_LIMITS,createPilotTelemetry,telemetry,isCreatureCommand,collectPilotMetrics};
