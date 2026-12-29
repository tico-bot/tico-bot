'use strict';
const mongoose=require('mongoose');
const response=new mongoose.Schema({id:String,aliases:[String],state:{type:String,enum:['yes','no','wait']},notify:Boolean,order:Number},{_id:false});
const schema=new mongoose.Schema({
 idGrupo:{type:String,required:true},owner:{type:String,required:true},code:{type:String,required:true},
 title:{type:String,required:true,maxlength:100},description:{type:String,maxlength:300,default:''},
 startsAt:{type:Date,required:true},capacity:{type:Number,min:1,max:100,default:100},
 recurrence:{type:String,enum:['none','daily','weekly'],default:'none'},remaining:{type:Number,min:1,max:8,default:1},
 notifyMinutes:{type:Number,enum:[0,15,30,60],default:0},
 status:{type:String,enum:['active','cancelled','finished'],default:'active'},
 occurrence:{type:Number,default:1},revision:{type:Number,default:0},
 slot:{type:Number,min:0,max:9},requestKey:{type:String},responses:{type:[response],default:[]},
 lastSummary:{type:mongoose.Schema.Types.Mixed,default:null},purgeAt:Date,
},{timestamps:true,collection:'agenda_eventos'});
schema.index({idGrupo:1,code:1},{unique:true});schema.index({idGrupo:1,slot:1},{unique:true,partialFilterExpression:{slot:{$type:'number'}}});
schema.index({requestKey:1},{unique:true,partialFilterExpression:{requestKey:{$type:'string'}}});
schema.index({status:1,startsAt:1});schema.index({purgeAt:1},{expireAfterSeconds:0});
module.exports=mongoose.models.AgendaEvento||mongoose.model('AgendaEvento',schema);
