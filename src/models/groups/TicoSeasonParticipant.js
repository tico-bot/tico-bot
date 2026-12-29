'use strict';
const mongoose=require('mongoose');
const daySchema=new mongoose.Schema({day:{type:String,required:true},slots:{type:[Number],default:[]}},{_id:false});
const schema=new mongoose.Schema({
 scope:{type:String,enum:['community','creatures'],default:'community'},
 season:{type:mongoose.Schema.Types.ObjectId,ref:'TicoSeason',required:true},
 owner:{type:String,required:true},aliases:[String],
 optedIn:{type:Boolean,default:true},joinedAt:{type:Date,required:true},stateAt:{type:Date,required:true},
 days:{type:[daySchema],default:[]},lastScoreAt:Date,revision:{type:Number,default:0},
 slot:{type:Number,min:0,max:499},purgeAt:{type:Date,required:true},
},{timestamps:true,collection:'tico_season_participants'});
schema.index({season:1,owner:1},{unique:true});
schema.index({season:1,slot:1},{unique:true,partialFilterExpression:{slot:{$type:'number'}}});
schema.index({season:1,optedIn:1});schema.index({owner:1,optedIn:1});schema.index({purgeAt:1},{expireAfterSeconds:0});
module.exports=mongoose.models.TicoSeasonParticipant||mongoose.model('TicoSeasonParticipant',schema);
