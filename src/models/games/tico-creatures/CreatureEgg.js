'use strict';
const mongoose=require('mongoose');
const catalog=require('../../../config/tico-creatures/catalogo');
const schema=new mongoose.Schema({
 eggId:{type:String,required:true,unique:true},
 creatureId:{type:String,required:true,unique:true},
 ownerKey:{type:String,required:true,trim:true,lowercase:true},
 groupId:{type:String,required:true,trim:true,lowercase:true},
 day:{type:String,required:true,match:/^\d{4}-\d{2}-\d{2}$/u},
 speciesId:{type:String,required:true,validate:id=>Boolean(catalog.obterEspeciePorId(id))},
 habitatId:{type:String,required:true,enum:catalog.HABITATS.map(h=>h.habitatId)},
 status:{type:String,enum:['INCUBATING','HATCHING','HATCHED'],default:'INCUBATING'},
 activeSlot:{type:Boolean,default:true},
 startedAt:{type:Date,required:true},readyAt:{type:Date,required:true},hatchedAt:{type:Date,default:null},
},{timestamps:true,collection:'tico_creature_eggs'});
schema.index({ownerKey:1,groupId:1,day:1},{unique:true,name:'one_egg_per_day'});
schema.index({ownerKey:1,groupId:1},{unique:true,partialFilterExpression:{activeSlot:true},name:'one_active_egg'});
schema.pre('validate',function(){
 const e=catalog.obterEspeciePorId(this.speciesId);
 if(!e||e.rarity==='Singular'||!e.habitatIds.includes(this.habitatId))this.invalidate('speciesId','Espécie não elegível para incubação.');
 if(this.readyAt<=this.startedAt)this.invalidate('readyAt','Prazo inválido');
 if((this.status==='HATCHED')===this.activeSlot)this.invalidate('activeSlot','Estado de incubação inválido.');
});
module.exports=mongoose.models.TicoCreatureEgg||mongoose.model('TicoCreatureEgg',schema);
