'use strict';
const mongoose=require('mongoose');
const schema=new mongoose.Schema({
 runId:{type:String,required:true,unique:true},status:{type:String,enum:['BUILDING','VERIFIED','BLOCKED'],default:'BUILDING'},
 policy:{type:String,enum:['ARCHIVE_ONLY_V1'],default:'ARCHIVE_ONLY_V1'},
 manifestDigest:{type:String,default:null},summary:{type:mongoose.Schema.Types.Mixed,default:null},verifiedAt:{type:Date,default:null},
 errorCode:{type:String,default:null},
},{timestamps:true,collection:'tico_legacy_pet_archive_runs'});
schema.index({status:1,verifiedAt:-1});
module.exports=mongoose.models.TicoLegacyPetArchiveRun||mongoose.model('TicoLegacyPetArchiveRun',schema);
