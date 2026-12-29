'use strict';
const mongoose=require('mongoose');
// One bounded aggregate per group/hour/shard. Receipt and increments share an atomic write.
const schema=new mongoose.Schema({
 _id:{type:String,required:true},group:{type:String,required:true},bucketStart:{type:Date,required:true},shard:{type:Number,required:true},
 observed:{type:Number,default:0},counted:{type:Number,default:0},categories:{type:mongoose.Schema.Types.Mixed,default:{}},
 commands:{type:mongoose.Schema.Types.Mixed,default:{}},members:{type:mongoose.Schema.Types.Mixed,default:{}},
 receipts:{type:[String],default:[],select:false},firstEvent:{type:Date},lastEvent:{type:Date},expiresAt:{type:Date,required:true},
},{timestamps:false,minimize:false,collection:'tico_group_report_buckets'});
schema.index({group:1,bucketStart:1});
schema.index({expiresAt:1},{expireAfterSeconds:0});
module.exports=mongoose.models.GroupReportBucket||mongoose.model('GroupReportBucket',schema);
