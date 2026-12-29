'use strict';
const mongoose=require('mongoose');
const schema=new mongoose.Schema({
  group:{type:String,required:true},
  kind:{type:String,enum:['highlight','suggestion'],required:true},
  epoch:{type:Number,required:true,default:0},
  code:{type:String,required:true},
  sourceKey:{type:String,required:true},
  slot:{type:Number,required:true},
  owner:{type:String,required:true},
  ownerAliases:{type:[String],default:[]},
  sourceAt:{type:Date,default:null},
  digest:{type:String,default:null},
  salt:{type:String,default:null},
  text:{type:String,default:null,maxlength:350},
  consentAt:{type:Date,default:null},
  status:{type:String,enum:['pending','open','accepted','declined','withdrawn','removed'],required:true},
  hidden:{type:Boolean,default:false},
  decision:{type:String,default:null,maxlength:200},
  votes:{type:[mongoose.Schema.Types.Mixed],default:[]},
  events:{type:[String],default:[]},
  reports:{type:[mongoose.Schema.Types.Mixed],default:[]},
  revision:{type:Number,default:0},
  expiresAt:{type:Date,required:true},
},{timestamps:true,minimize:false,collection:'tico_community_board'});
schema.index({group:1,kind:1,sourceKey:1},{unique:true});
schema.index({group:1,code:1},{unique:true});
schema.index({code:1,kind:1,ownerAliases:1});
schema.index({group:1,kind:1,slot:1},{unique:true});
schema.index({group:1,kind:1,epoch:1,status:1,createdAt:-1});
schema.index({expiresAt:1},{expireAfterSeconds:0});
module.exports=mongoose.models.CommunityBoardEntry||mongoose.model('CommunityBoardEntry',schema);
