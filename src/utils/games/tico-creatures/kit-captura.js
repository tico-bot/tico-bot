'use strict';
const Collection=require('../../../models/games/tico-creatures/CreatureCollection');
const { hojeStr }=require('../../tempo');
const { INSTRUMENTOS }=require('./regras-encontros');
const {criarInventario}=require('./inventario');
const { normalizarContexto, garantirColecao, lerDocumento }=require('./contexto');
function criarServicoKit({CollectionModel=Collection,agora=()=>new Date(),isEnabled=()=>true,inventoryEnabled=()=>true,inventory=criarInventario({CollectionModel})}={}) {
 async function consultar(contexto) {
  const c=normalizarContexto(contexto.ownerKey,contexto.groupId);
  if ((await isEnabled(c.groupId))!==true) return {status:'FEATURE_DISABLED'};
  const row=await lerDocumento(CollectionModel.findOne(c));
  const day=hojeStr(agora());
  return {status:'OK',day,kit:row?.captureKit?.day===day?row.captureKit:null};
 }
 async function resgatar(contexto) {
  const c=normalizarContexto(contexto.ownerKey,contexto.groupId);
  if ((await isEnabled(c.groupId))!==true) return {status:'FEATURE_DISABLED'};
  await garantirColecao(CollectionModel,c);
  const day=hojeStr(agora());
  const kit={day,iris:INSTRUMENTOS.IRIS.kit,aurora:INSTRUMENTOS.AURORA.kit,eclipse:INSTRUMENTOS.ECLIPSE.kit};
  const row=await lerDocumento(CollectionModel.findOneAndUpdate({...c,'captureKit.day':{$ne:day}},{$set:{captureKit:kit}}, {returnDocument:'after',runValidators:true}));
  if(row)return {status:'CLAIMED',kit:row.captureKit};
  const current=await consultar(c);
  return {status:'ALREADY_CLAIMED',kit:current.kit};
 }
 async function consumir(contexto,instrument,session) {
  const c=normalizarContexto(contexto.ownerKey,contexto.groupId);
  if(!session || instrument==='NONE' || !Object.hasOwn(INSTRUMENTOS,instrument))return false;
  const field='captureKit.'+instrument.toLowerCase();
  const row=await lerDocumento(CollectionModel.findOneAndUpdate({...c,'captureKit.day':hojeStr(agora()),[field]:{$gte:1}},{$inc:{[field]:-1}},{returnDocument:'after',session,runValidators:true}));
  if(row)return true;
  if((await inventoryEnabled(c.groupId))!==true)return false;
  try{await inventory.alterar(c,instrument.toLowerCase(),-1,session);return true;}catch(error){if(error.code==='ITEM_INSUFFICIENT')return false;throw error;}
 }
 return {consultar,resgatar,consumir};
}
module.exports={criarServicoKit};
