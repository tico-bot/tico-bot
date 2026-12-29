'use strict';
const Receipt=require('../../../models/games/tico-creatures/CreatureEconomyReceipt');
const {ITENS,LIMITE_COMPRA}=require('../../../config/tico-creatures/economia');
const {normalizarContexto,lerDocumento}=require('./contexto');
const {criarInventario}=require('./inventario');
const {criarServicoCuidados}=require('./cuidados');
const {criarRewardId}=require('./recompensas');
const {executarTransacao,erroOperacao}=require('./transacao');
const {resolverCarteiraCompra,comprarComGold}=require('../../carteira');
const MAX_REQUEST=128;
function reciboEconomia(ctx,requestId){
 if(typeof requestId!=='string'||!requestId.trim()||requestId.length>MAX_REQUEST)return null;
 return criarRewardId({...ctx,sourceType:'ECONOMY',sourceId:requestId,creatureId:'inventory',rewardType:'ITEM'});
}
const expectedErrors=new Set(['TRANSACTION_UNAVAILABLE','GOLD_INSUFICIENTE','INVENTORY_FULL','ITEM_INSUFFICIENT','WALLET_NOT_FOUND','AMBIGUOUS_WALLET','IDENTITY_CHANGED','INVALID_ITEM']);
function criarServicoEconomia({ReceiptModel=Receipt,inventory=criarInventario(),resolveWallet=resolverCarteiraCompra,comprar=comprarComGold,criarCuidados=criarServicoCuidados,startSession,isEnabled=()=>true,careEnabled=isEnabled}={}){
 async function consultar(ctx){
  const c=normalizarContexto(ctx.ownerKey,ctx.groupId);if((await isEnabled(c.groupId))!==true)return {status:'FEATURE_DISABLED'};
  return {status:'OK',inventory:await inventory.consultar(c)};
 }
 async function operar(ctx,params,work){
  const c=normalizarContexto(ctx.ownerKey,ctx.groupId);
  if((await isEnabled(c.groupId))!==true)return {status:'FEATURE_DISABLED'};
  const receiptId=reciboEconomia(c,params.requestId);if(!receiptId)return {status:'INVALID_REQUEST'};
  const filtro={...c,receiptId};
  const compare=record=>record.operation===params.operation&&record.itemId===params.itemId&&record.quantity===params.quantity&&(record.creatureId||null)===(params.creatureId||null);
  const replay=record=>compare(record)?{status:'REPLAYED',receipt:record}:{status:'REQUEST_CONFLICT'};
  const prior=await lerDocumento(ReceiptModel.findOne(filtro));if(prior)return replay(prior);
  await inventory.preparar(c);
  try{return await executarTransacao(async session=>{
    const old=await lerDocumento(ReceiptModel.findOne(filtro).session(session));if(old)return replay(old);
    // O recibo e todas as mudanças só se tornam visíveis juntos.
    const result=await work(c,session);if(!result.committed)return result;
    const [record]=await ReceiptModel.create([{...filtro,operation:params.operation,itemId:params.itemId,quantity:params.quantity,total:params.total,creatureId:params.creatureId||null}],{session});
    return {...result,receipt:record};
  },startSession);}catch(error){
    if(error?.code===11000){const current=await lerDocumento(ReceiptModel.findOne(filtro));if(current)return replay(current);}
    if(expectedErrors.has(error?.code))return {status:error.code};throw error;
  }
 }
 async function comprarItem(ctx,{itemId,quantity=1,requestId}){
  if(!Object.hasOwn(ITENS,itemId)||!Number.isSafeInteger(quantity)||quantity<1||quantity>LIMITE_COMPRA)return {status:'INVALID_ITEM'};
  const total=ITENS[itemId].preco*quantity;
  return operar(ctx,{operation:'BUY',itemId,quantity,total,requestId},async(c,session)=>{
    const resolved=await resolveWallet(c.ownerKey,c.groupId,{session});
    if(resolved.status!=='OK')throw erroOperacao(resolved.status);
    const result=await comprar({idWhatsApp:resolved.wallet.idWhatsApp,idGrupo:c.groupId,preco:total,descricaoGold:'Tico Criaturas: '+ITENS[itemId].nome+' x'+quantity,quantidade:quantity,transacao:{session,creditarInventario:s=>inventory.alterar(c,itemId,quantity,s)}});
    if(!result.ok)throw erroOperacao(result.motivo||'GOLD_INSUFICIENTE');
    return {status:'PURCHASED',committed:true,inventory:result.inventory,balance:result.carteira.gold,total};
  });
 }
 async function usarItem(ctx,{itemId,creatureId,requestId}){
  if(!Object.hasOwn(ITENS,itemId)||!ITENS[itemId].care||typeof creatureId!=='string'||!creatureId)return {status:'INVALID_ITEM'};
  const c=normalizarContexto(ctx.ownerKey,ctx.groupId);if((await careEnabled(c.groupId))!==true)return {status:'FEATURE_DISABLED'};
  return operar(c,{operation:'USE',itemId,quantity:1,total:0,creatureId,requestId},async(contexto,session)=>{
    const cuidados=criarCuidados({isEnabled:careEnabled,session});
    const result=await cuidados.cuidar(contexto,{creatureId,action:ITENS[itemId].care,itemId,requestId});
    if(result.status!=='CARED')return result;
    const stock=await inventory.alterar(contexto,itemId,-1,session);
    return {status:'USED',committed:true,inventory:stock,care:result.care,bondGain:result.bondGain};
  });
 }
 return {consultar,comprarItem,usarItem};
}
module.exports={criarServicoEconomia,reciboEconomia};
