'use strict';
const mongoose=require('mongoose');
const vote=new mongoose.Schema({keys:[String],choices:[Number],ts:Number,updateId:String},{_id:false});
const schema=new mongoose.Schema({
 chat:{type:String,required:true},messageId:{type:String,required:true},owner:{type:String,required:true},
 code:{type:String,required:true},question:{type:String,required:true,maxlength:255},options:[String],
 selectable:{type:Number,required:true},nativeMessage:{type:Buffer,select:false},
 closeAt:{type:Date,required:true},purgeAt:{type:Date,required:true},status:{type:String,enum:['sending','uncertain','open','closed'],default:'open'},
 slot:{type:Number,min:0,max:19},revision:{type:Number,default:0},votes:{type:[vote],default:[]},counts:[Number],
 participants:{type:Number,default:0},salt:{type:String,select:false},requestKey:{type:String},
},{timestamps:true,collection:'agenda_polls'});
schema.index({chat:1,messageId:1},{unique:true});schema.index({chat:1,code:1},{unique:true});
schema.index({chat:1,slot:1},{unique:true,partialFilterExpression:{slot:{$type:'number'}}});
schema.index({requestKey:1},{unique:true,partialFilterExpression:{requestKey:{$type:'string'}}});
schema.index({status:1,closeAt:1});schema.index({purgeAt:1},{expireAfterSeconds:0});
module.exports=mongoose.models.AgendaPoll||mongoose.model('AgendaPoll',schema);
