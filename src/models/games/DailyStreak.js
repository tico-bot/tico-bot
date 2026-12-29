'use strict';
const mongoose=require('mongoose');
// Acervo existente: sequência de diário e conquistas, sem novo saldo/recompensa.
const schema=new mongoose.Schema({
 idWhatsApp:{type:String,required:true,unique:true,trim:true,lowercase:true},
 lastClaim:{type:String,default:null},streak:{type:Number,default:0,min:0},
 best:{type:Number,default:0,min:0},totalClaims:{type:Number,default:0,min:0},
 achievements:{type:[String],default:[]},
 earnedAt:{type:Map,of:Date,default:()=>({})},
 activeTitle:{type:String,default:null},titleUpdatedAt:{type:Date,default:null}
},{timestamps:true,collection:'daily_streaks'});
module.exports=mongoose.models.DailyStreak||mongoose.model('DailyStreak',schema);
