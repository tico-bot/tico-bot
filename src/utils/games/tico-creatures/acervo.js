'use strict';
const Archive=require('../../../models/games/tico-creatures/LegacyPetArchive');
const Run=require('../../../models/games/tico-creatures/LegacyPetArchiveRun');
const {decodeSnapshot,copies,sha,validRun}=require('./migracao-pets');
const {normalizarJidUsuario,isGroupJid}=require('../../identity');
function criarAcervo({ArchiveModel=Archive,RunModel=Run,runId=()=>process.env.TICO_PETS_ARCHIVE_RUN_ID}={}){
 async function consultar(person,groupId,page=1){
   const id=runId();if(!validRun(id))return {status:'UNAVAILABLE'};
   if(!person?.id||!Array.isArray(person.aliases)||!Number.isSafeInteger(page)||page<1||page>1000)return {status:'INVALID'};
   const aliases=[...new Set([person.id,...person.aliases].map(normalizarJidUsuario).filter(Boolean))];
   if(!aliases.length||groupId!==null&&!isGroupJid(groupId))return {status:'INVALID'};
   if(!await RunModel.exists({runId:id,status:'VERIFIED',policy:'ARCHIVE_ONLY_V1'}))return {status:'UNAVAILABLE'};
   const filter={runId:id,identityState:'VERIFIED',ownerKey:{$in:aliases},groupId,sourceType:groupId?'WALLET':'USER',hasPayload:true};
   const total=await ArchiveModel.countDocuments(filter);
   const rows=await ArchiveModel.find(filter).sort({sourceId:1}).skip((page-1)*3).limit(3).select('+snapshotCanonical').lean();
   const records=rows.map(row=>{
     if(sha(row.snapshotCanonical)!==row.digest)throw Error('Archive checksum mismatch');
     const data=decodeSnapshot(row.snapshotCanonical);
     const pets=copies(data).slice(0,25).map(({origin,pet})=>({origin,name:String(pet.name||pet.nome||pet.type||'Personagem'),level:Number(pet.level)||1}));
     const items=Object.entries(data.itensPets||{}).slice(0,20).map(([key,v])=>({key,quantity:Number(v)||0}));
     return {pets,additionalPets:Math.max(0,copies(data).length-25),items,globalInventoryCandidates:Boolean(data.legacyInventoryCandidates),training:Boolean(data.petTraining?.trainingId),shelter:Boolean(data.petShelter?.shelteredPet)};
   });
   return {status:'OK',records,total,page,pages:Math.max(1,Math.ceil(total/3))};
 }
 return {consultar};
}
module.exports={criarAcervo};
