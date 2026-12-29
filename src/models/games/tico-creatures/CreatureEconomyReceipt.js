'use strict';
const mongoose=require('mongoose');
const {ITENS,LIMITE_COMPRA}=require('../../../config/tico-creatures/economia');
const schema=new mongoose.Schema({
  receiptId:{type:String,required:true,unique:true,match:/^[a-f0-9]{64}$/u},
  ownerKey:{type:String,required:true,lowercase:true},groupId:{type:String,required:true,lowercase:true},
  operation:{type:String,required:true,enum:['BUY','USE']},
  itemId:{type:String,required:true,enum:Object.keys(ITENS)},
  quantity:{type:Number,required:true,min:1,max:LIMITE_COMPRA,validate:Number.isSafeInteger},
  total:{type:Number,required:true,min:0,validate:Number.isSafeInteger},
  creatureId:{type:String,default:null},
},{timestamps:true,collection:'tico_creature_economy_receipts'});
schema.index({ownerKey:1,groupId:1,createdAt:-1});
module.exports=mongoose.models.TicoCreatureEconomyReceipt||mongoose.model('TicoCreatureEconomyReceipt',schema);
