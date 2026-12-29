'use strict';
const crypto=require('node:crypto');
const {Creature,CreatureExpedition,CreatureRewardLedger}=require('../../../models/games/tico-creatures');
const {ROTAS}=require('../../../config/tico-creatures/economia');
const {normalizarContexto,lerDocumento}=require('./contexto');
const {criarRewardId,criarMotorRecompensas}=require('./recompensas');
const {criarInventario}=require('./inventario');
const {executarTransacao}=require('./transacao');
const {hojeStr}=require('../../tempo');
function criarServicoExpedicoes({ExpeditionModel=CreatureExpedition,CreatureModel=Creature,inventory=criarInventario(),rewards=criarMotorRecompensas({CreatureModel,RewardModel:CreatureRewardLedger}),now=()=>new Date(),uuid=crypto.randomUUID,startSession,reserveOwnership=require('./propriedade').comReservaPropriedade,isEnabled=()=>true}={}){
 const active=c=>lerDocumento(ExpeditionModel.findOne({...c,activeSlot:true}));
 async function consultar(ctx){const c=normalizarContexto(ctx.ownerKey,ctx.groupId);if((await isEnabled(c.groupId))!==true)return {status:'FEATURE_DISABLED'};const expedition=await active(c);return expedition?{status:'OK',expedition,remainingMs:Math.max(0,new Date(expedition.readyAt)-new Date(now()))}:{status:'EMPTY'};}
 async function iniciar(ctx,{routeId,creatureId,requestId}){
  const c=normalizarContexto(ctx.ownerKey,ctx.groupId);if((await isEnabled(c.groupId))!==true)return {status:'FEATURE_DISABLED'};
  if(!Object.hasOwn(ROTAS,routeId)||typeof requestId!=='string'||!requestId.trim()||requestId.length>128||typeof creatureId!=='string'||!creatureId)return {status:'INVALID_ROUTE'};
  const id=criarRewardId({...c,sourceType:'EXPEDITION',sourceId:requestId,creatureId:'mission',rewardType:'START'});
  const prior=await lerDocumento(ExpeditionModel.findOne({...c,requestId:id}));
  if(prior)return prior.routeId===routeId&&prior.creatureId===creatureId?{status:'REPLAYED',expedition:prior}:{status:'REQUEST_CONFLICT'};
  const current=await active(c);if(current)return {status:'ACTIVE_EXISTS',expedition:current};
  const creature=await lerDocumento(CreatureModel.findOne({...c,creatureId}));if(!creature)return {status:'CREATURE_NOT_FOUND'};
  const startedAt=new Date(now()),day=hojeStr(startedAt),route=ROTAS[routeId];
  const previous=await lerDocumento(ExpeditionModel.findOne({...c,day}));if(previous)return previous.activeSlot?{status:'ACTIVE_EXISTS',expedition:previous}:{status:'DAILY_LIMIT'};
  try{const expedition=await reserveOwnership([{...c,creatureId}],async session=>{
    const payload={...c,expeditionId:uuid(),requestId:id,creatureId,day,routeId,itemId:route.itemId,quantity:route.quantidade,xp:route.xp,startedAt,readyAt:new Date(startedAt.getTime()+route.minutos*60000)};
    return session?(await ExpeditionModel.create([payload],{session}))[0]:ExpeditionModel.create(payload);
  });return {status:'STARTED',expedition};}
  catch(error){if(error.code!==11000)throw error;const replay=await lerDocumento(ExpeditionModel.findOne({...c,requestId:id}));if(replay)return replay.routeId===routeId&&replay.creatureId===creatureId?{status:'REPLAYED',expedition:replay}:{status:'REQUEST_CONFLICT'};const current=await active(c);return current?{status:'ACTIVE_EXISTS',expedition:current}:{status:'DAILY_LIMIT'};}
 }
 async function concluirXp(expedition){
  if(expedition.status==='COMPLETED')return {status:'ALREADY_CLAIMED',expedition};
  const {ownerKey,groupId,expeditionId,creatureId,day,xp}=expedition;
  try{
    const reserved=await rewards.reservarSlotExpedicao({sourceId:expeditionId,ownerKey,groupId,creatureId,periodKey:day,amount:xp});
    if(!reserved.reward)return {status:'RECOVERY_PENDING',expedition};
    const applied=await rewards.aplicarRecompensaXp(reserved.reward);if(applied.status!=='APPLIED')return {status:'RECOVERY_PENDING',expedition};
    const changed=await lerDocumento(ExpeditionModel.findOneAndUpdate({ownerKey,groupId,expeditionId,status:'XP_PENDING'},{$set:{status:'COMPLETED',activeSlot:false,completedAt:new Date(now())}},{returnDocument:'after',runValidators:true}));
    return changed?{status:'CLAIMED',expedition:changed}:{status:'ALREADY_CLAIMED',expedition};
  }catch{return {status:'RECOVERY_PENDING',expedition};}
 }
 async function resgatar(ctx,expeditionId){
  const c=normalizarContexto(ctx.ownerKey,ctx.groupId);if((await isEnabled(c.groupId))!==true)return {status:'FEATURE_DISABLED'};
  if(typeof expeditionId!=='string'||!expeditionId||expeditionId.length>80)return {status:'NOT_FOUND'};
  const filter={...c,expeditionId};let expedition=await lerDocumento(ExpeditionModel.findOne(filter));if(!expedition)return {status:'NOT_FOUND'};
  if(expedition.status!=='RUNNING')return concluirXp(expedition);
  if(new Date(expedition.readyAt)>new Date(now()))return {status:'NOT_READY',expedition};
  await inventory.preparar(c);
  try{expedition=await executarTransacao(async session=>{
    const current=await lerDocumento(ExpeditionModel.findOne(filter).session(session));
    if(!current||current.status!=='RUNNING')return current;
    if(new Date(current.readyAt)>new Date(now()))return current;
    const owned=await lerDocumento(CreatureModel.findOne({...c,creatureId:current.creatureId}).session(session));
    if(!owned){const e=Error('Criatura não pertence mais à coleção');e.code='CREATURE_NOT_FOUND';throw e;}
    const changed=await lerDocumento(ExpeditionModel.findOneAndUpdate({...filter,status:'RUNNING',readyAt:{$lte:new Date(now())}},{$set:{status:'XP_PENDING'}},{session,returnDocument:'after',runValidators:true}));
    if(!changed)throw Error('Expedição mudou antes da confirmação');
    await inventory.alterar(c,current.itemId,current.quantity,session);
    return changed;
  },startSession);}catch(error){if(['TRANSACTION_UNAVAILABLE','INVENTORY_FULL','CREATURE_NOT_FOUND'].includes(error.code))return {status:error.code,expedition};throw error;}
  if(!expedition)return {status:'NOT_FOUND'};
  if(expedition.status==='RUNNING')return {status:'NOT_READY',expedition};
  return concluirXp(expedition);
 }
 return {consultar,iniciar,resgatar};
}
module.exports={criarServicoExpedicoes};
