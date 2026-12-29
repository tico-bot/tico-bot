'use strict';
const mongoose=require('mongoose');
const winnerSchema=new mongoose.Schema({
 owner:{type:String,required:true},aliases:[String],rank:Number,points:Number,days:Number,awarded:{type:Boolean,default:false},
},{_id:false});
const schema=new mongoose.Schema({
 scope:{type:String,enum:['community','creatures'],default:'community'},
 idGrupo:{type:String,required:true},code:{type:String,required:true},name:{type:String,required:true,maxlength:80},
 owner:{type:String,required:true},startAt:{type:Date,required:true},endAt:{type:Date,required:true},
 status:{type:String,enum:['active','finalizing','finished','cancelled'],default:'active'},
 // Slot 1: comunidade; slot 2: Criaturas. O índice existente separa os dois escopos sem migração destrutiva.
 activeSlot:{type:Number,min:1,max:2},requestKey:{type:String,required:true},
 winners:{type:[winnerSchema],default:[]},finishedAt:Date,purgeAt:Date,
 finalRanks:{type:[new mongoose.Schema({owner:{type:String,required:true},aliases:[String],rank:Number,points:Number,days:Number,weekly:Number,lastScoreAt:Number},{_id:false})],default:[],validate:v=>v.length<=500},
},{timestamps:true,collection:'tico_seasons'});
schema.index({idGrupo:1,code:1},{unique:true});
schema.index({idGrupo:1,activeSlot:1},{unique:true,partialFilterExpression:{activeSlot:{$type:'number'}}});
schema.index({requestKey:1},{unique:true});
schema.index({status:1,endAt:1});schema.index({scope:1,status:1,endAt:1});schema.index({purgeAt:1},{expireAfterSeconds:0});
module.exports=mongoose.models.TicoSeason||mongoose.model('TicoSeason',schema);
