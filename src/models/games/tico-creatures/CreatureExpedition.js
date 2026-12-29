'use strict';
const mongoose=require('mongoose');
const {ROTAS,ITENS}=require('../../../config/tico-creatures/economia');
const schema=new mongoose.Schema({
  expeditionId:{type:String,required:true,unique:true},
  requestId:{type:String,required:true,unique:true,match:/^[a-f0-9]{64}$/u},
  ownerKey:{type:String,required:true,lowercase:true},groupId:{type:String,required:true,lowercase:true},
  creatureId:{type:String,required:true},
  day:{type:String,required:true},routeId:{type:String,required:true,enum:Object.keys(ROTAS)},
  itemId:{type:String,required:true,enum:Object.keys(ITENS)},
  quantity:{type:Number,required:true,min:1,max:2,validate:Number.isSafeInteger},
  xp:{type:Number,required:true,min:1,max:20,validate:Number.isSafeInteger},
  startedAt:{type:Date,required:true},readyAt:{type:Date,required:true},
  status:{type:String,enum:['RUNNING','XP_PENDING','COMPLETED'],default:'RUNNING'},
  activeSlot:{type:Boolean,default:true},completedAt:{type:Date,default:null},
},{timestamps:true,collection:'tico_creature_expeditions'});
schema.index({ownerKey:1,groupId:1,day:1},{unique:true,name:'expedition_daily_slot'});
schema.index({ownerKey:1,groupId:1},{unique:true,partialFilterExpression:{activeSlot:true},name:'one_active_expedition'});
schema.index({groupId:1,creatureId:1,activeSlot:1});
schema.index({groupId:1,status:1,completedAt:1,expeditionId:1},{name:'league_expeditions_by_finish'});
module.exports=mongoose.models.TicoCreatureExpedition||mongoose.model('TicoCreatureExpedition',schema);
