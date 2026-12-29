'use strict';
const crypto=require('node:crypto');
const Egg=require('../../../models/games/tico-creatures/CreatureEgg');
const Creature=require('../../../models/games/tico-creatures/Creature');
const { normalizarContexto, lerDocumento }=require('./contexto');
const { hojeStr }=require('../../tempo');
const { selecionarEspecieParaHabitat,HABITATS_REGULARES,numeroAleatorio }=require('./regras-encontros');
const { criarMaterializadorCriaturas }=require('./persistencia-criaturas');
const INCUBACAO_MS=6*60*60*1000;
function criarServicoIncubacao({EggModel=Egg,CreatureModel=Creature,agora=()=>new Date(),random=Math.random,uuid=crypto.randomUUID,isEnabled=()=>true}={}) {
 const materializador=criarMaterializadorCriaturas({CreatureModel});
 const active=c=>lerDocumento(EggModel.findOne({...c,activeSlot:true}));
 async function consultar(contexto) {
  const c=normalizarContexto(contexto.ownerKey,contexto.groupId);
  if((await isEnabled(c.groupId))!==true)return {status:'FEATURE_DISABLED'};
  const egg=await active(c);
  if(!egg)return {status:'EMPTY'};
  return {status:'OK',egg,remainingMs:Math.max(0,new Date(egg.readyAt).getTime()-new Date(agora()).getTime())};
 }
 async function iniciar(contexto) {
  const c=normalizarContexto(contexto.ownerKey,contexto.groupId);
  if((await isEnabled(c.groupId))!==true)return {status:'FEATURE_DISABLED'};
  const existing=await active(c);if(existing)return {status:'ACTIVE_EXISTS',egg:existing};
  const startedAt=new Date(agora()),day=hojeStr(startedAt);
  const hoje=await lerDocumento(EggModel.findOne({...c,day}));
  if(hoje)return hoje.activeSlot?{status:'ACTIVE_EXISTS',egg:hoje}:{status:'DAILY_LIMIT'};
  const habitat=HABITATS_REGULARES[Math.floor(numeroAleatorio(random)*HABITATS_REGULARES.length)];
  const especie=selecionarEspecieParaHabitat(habitat.habitatId,random);
  try {
   const egg=await EggModel.create({...c,day,eggId:uuid(),creatureId:uuid(),speciesId:especie.speciesId,habitatId:habitat.habitatId,startedAt,readyAt:new Date(startedAt.getTime()+INCUBACAO_MS)});
   return {status:'STARTED',egg};
  }catch(error){
   if(error?.code!==11000)throw error;
   const egg=await active(c);return egg?{status:'ACTIVE_EXISTS',egg}:{status:'DAILY_LIMIT'};
  }
 }
 async function chocar(contexto) {
  const c=normalizarContexto(contexto.ownerKey,contexto.groupId);
  if((await isEnabled(c.groupId))!==true)return {status:'FEATURE_DISABLED'};
  let egg=await active(c);if(!egg)return {status:'EMPTY'};
  const now=new Date(agora());
  if(new Date(egg.readyAt)>now)return {status:'NOT_READY',remainingMs:new Date(egg.readyAt)-now};
  if(egg.status==='INCUBATING'){
   const id=egg.eggId;
   egg=await lerDocumento(EggModel.findOneAndUpdate({...c,eggId:id,status:'INCUBATING',activeSlot:true,readyAt:{$lte:now}},{$set:{status:'HATCHING'}},{returnDocument:'after',runValidators:true})) ||
    await lerDocumento(EggModel.findOne({...c,eggId:id}));
  }
  if(!egg)return {status:'EMPTY'};
  if(egg.status==='HATCHED')return {status:'ALREADY_HATCHED'};
  if(egg.status!=='HATCHING')return {status:'NOT_READY'};
  try{
   const creature=await materializador.garantir({creatureId:egg.creatureId},{...c,creatureId:egg.creatureId,speciesId:egg.speciesId,habitatId:egg.habitatId,acquisitionMethod:'INCUBATION',capturedAt:egg.readyAt});
   const completed=await lerDocumento(EggModel.findOneAndUpdate({...c,eggId:egg.eggId,status:'HATCHING',activeSlot:true},{$set:{status:'HATCHED',activeSlot:false,hatchedAt:now}},{returnDocument:'after',runValidators:true}));
   return completed?{status:'HATCHED',creature}:{status:'ALREADY_HATCHED'};
  }catch(error){return {status:'RECOVERY_PENDING'};}
 }
 return {consultar,iniciar,chocar};
}
module.exports={criarServicoIncubacao,INCUBACAO_MS};
