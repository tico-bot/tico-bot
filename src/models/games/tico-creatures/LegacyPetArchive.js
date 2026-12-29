'use strict';
const mongoose=require('mongoose');
const schema=new mongoose.Schema({
  runId:{type:String,required:true,trim:true},sourceType:{type:String,enum:['SPAWN','USER','WALLET'],required:true},
  sourceId:{type:String,required:true},digest:{type:String,required:true,match:/^[a-f0-9]{64}$/u},
  ownerKey:{type:String,default:null},groupId:{type:String,default:null},
  identityState:{type:String,enum:['VERIFIED','UNRESOLVED','NOT_APPLICABLE'],required:true},
  snapshotCanonical:{type:String,required:true,select:false},hasPayload:{type:Boolean,default:false},
},{timestamps:true,collection:'tico_legacy_pet_archives'});
schema.index({runId:1,sourceType:1,sourceId:1},{unique:true,name:'one_legacy_source_per_archive_run'});
schema.index({runId:1,ownerKey:1,groupId:1,hasPayload:1});
module.exports=mongoose.models.TicoLegacyPetArchive||mongoose.model('TicoLegacyPetArchive',schema);
