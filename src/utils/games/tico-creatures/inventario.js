'use strict';
const Collection=require('../../../models/games/tico-creatures/CreatureCollection');
const {ITENS,LIMITE_ESTOQUE}=require('../../../config/tico-creatures/economia');
const {normalizarContexto,lerDocumento,garantirColecao}=require('./contexto');
const {erroOperacao}=require('./transacao');
function quantidades(row){return Object.fromEntries(Object.keys(ITENS).map(id=>[id,Number(row?.inventory?.[id])||0]));}
function criarInventario({CollectionModel=Collection}={}){
 async function consultar(ctx){const c=normalizarContexto(ctx.ownerKey,ctx.groupId);return quantidades(await lerDocumento(CollectionModel.findOne(c)));}
 async function preparar(ctx){return garantirColecao(CollectionModel,normalizarContexto(ctx.ownerKey,ctx.groupId));}
 async function alterar(ctx,itemId,delta,session){
  const c=normalizarContexto(ctx.ownerKey,ctx.groupId);
  if(!session||!Object.hasOwn(ITENS,itemId)||!Number.isSafeInteger(delta)||!delta||Math.abs(delta)>LIMITE_ESTOQUE)throw erroOperacao('INVALID_ITEM');
  const field='inventory.'+itemId;
  const limite=delta<0?{[field]:{$gte:-delta}}:{$or:[{[field]:{$exists:false}},{[field]:{$lte:LIMITE_ESTOQUE-delta}}]};
  const row=await lerDocumento(CollectionModel.findOneAndUpdate({...c,...limite},{$inc:{[field]:delta}},{returnDocument:'after',session,runValidators:true}));
  if(!row)throw erroOperacao(delta<0?'ITEM_INSUFFICIENT':'INVENTORY_FULL');
  return quantidades(row);
 }
 return {consultar,preparar,alterar};
}
module.exports={criarInventario,quantidades};
