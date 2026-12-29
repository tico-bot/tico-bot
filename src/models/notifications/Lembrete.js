'use strict';
const mongoose=require('mongoose');
// Coleção legada: não migra nem reenvia documentos já marcados como enviados.
const schema=new mongoose.Schema({
 idWhatsApp:{type:String,required:true,trim:true},idChat:{type:String,required:true,trim:true},
 texto:{type:String,required:true,trim:true,maxlength:300},quando:{type:Date,required:true},
 enviado:{type:Boolean,default:false},tentativas:{type:Number,default:0},
 status:{type:String,enum:['pending','claimed','sending','sent','cancelled','failed','uncertain','expired'],default:'pending'},
 kind:{type:String,enum:['personal','event-group','event-private'],default:'personal'},
 recurrence:{type:String,enum:['none','daily','weekly'],default:'none'},remaining:{type:Number,min:1,max:30,default:1},
 slot:{type:Number,min:0,max:9},requestKey:{type:String},
 nextAttemptAt:Date,claimToken:String,leaseUntil:Date,sendingAt:Date,finishedAt:Date,purgeAt:Date,
 lastError:{type:String,maxlength:160},eventId:String,eventGroup:String,eventOccurrence:Number,eventRecipient:String,
}, {timestamps:true,collection:'lembretes'});
schema.index({enviado:1,quando:1});schema.index({idWhatsApp:1,enviado:1});
schema.index({idWhatsApp:1,slot:1},{unique:true,partialFilterExpression:{slot:{$type:'number'}}});
schema.index({requestKey:1},{unique:true,partialFilterExpression:{requestKey:{$type:'string'}}});
schema.index({status:1,quando:1,nextAttemptAt:1});schema.index({purgeAt:1},{expireAfterSeconds:0});
module.exports=mongoose.models.Lembrete||mongoose.model('Lembrete',schema);
