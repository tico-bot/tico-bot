'use strict';
const crypto=require('node:crypto');
const {BSON}=require('mongodb');
const {normalizarJidUsuario,isGroupJid}=require('../../identity');
const {resolveVerifiedUserContext}=require('../../../services/tico-user-identity-context');
const {modoPets,itemPetLegado}=require('../../../config/tico-creatures/legado');
const {ITENS_LOJA}=require('../../../config/economia');
const petKeys=new Set(Object.entries(ITENS_LOJA).filter(([,v])=>itemPetLegado(v)).flatMap(([k,v])=>[k,String(v.nome||'').toLowerCase()]));
function candidates(inv){if(Array.isArray(inv))return inv.filter(v=>petKeys.has(String(v?.nome||v?.name||v?.key||'').toLowerCase()));if(inv&&typeof inv==='object')return Object.fromEntries(Object.entries(inv).filter(([k])=>petKeys.has(k.toLowerCase())));return {};}
const Archive=require('../../../models/games/tico-creatures/LegacyPetArchive');
const Run=require('../../../models/games/tico-creatures/LegacyPetArchiveRun');
const Wallet=require('../../../models/CarteiraGrupo'),User=require('../../../models/Usuario'),Spawn=require('../../../models/PetSpawn');
const MAX_ROWS=100000,MAX_BYTES=8*1024*1024;
const PET_FIELDS=['pet','pets','petShelter','petTraining','itensPets'];
const DESCRIPTORS=[
 {sourceType:'SPAWN',collection:Spawn.collection.name,fields:['idGrupo','ultimoSpawn','personagemAtivo','totalSpawns','spawnAtivo']},
 {sourceType:'USER',collection:User.collection.name,fields:['idWhatsApp',...PET_FIELDS,'inventory']},
 {sourceType:'WALLET',collection:Wallet.collection.name,fields:['idWhatsApp','idGrupo',...PET_FIELDS]},
];
const fail=code=>{throw Object.assign(Error(code),{code});};
const sha=text=>crypto.createHash('sha256').update(text,'utf8').digest('hex');
function stable(value){
 if(Array.isArray(value))return value.map(stable);
 if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(k=>[k,stable(value[k])]));
 return value;
}
function canonicalSnapshot(row){return JSON.stringify(stable(BSON.EJSON.serialize(row,{relaxed:false})));}
function decodeSnapshot(canonical){return BSON.EJSON.deserialize(JSON.parse(canonical),{relaxed:true});}
function petPresent(p){return Boolean(p&&typeof p==='object'&&(p.petId||p.name||p.nome||p.type||p.capturedAt||Number(p.xp)>0));}
function hasPayload(row,sourceType){
 if(sourceType==='SPAWN')return true;
 return petPresent(row.pet)||Boolean(row.pets?.length)||Boolean(row.petShelter?.shelteredPet||row.petShelter?.isSheltered)||Boolean(row.petTraining?.trainingId)||
   Boolean(row.itensPets&&Object.keys(row.itensPets).length)||Boolean(row.legacyInventoryCandidates&&Object.keys(row.legacyInventoryCandidates).length);
}
function copies(row){
 const values=[];
 if(petPresent(row.pet))values.push({origin:'ativo',pet:row.pet});
 if(Array.isArray(row.pets))for(const pet of row.pets)if(pet&&typeof pet==='object')values.push({origin:'colecao',pet});
 if(row.petShelter?.shelteredPet&&typeof row.petShelter.shelteredPet==='object')values.push({origin:'abrigo',pet:row.petShelter.shelteredPet});
 return values;
}
// A contagem é diagnóstica, não decide propriedade. Cópias sem ID permanecem intactas.
function analisarCopias(row){
 const seen=new Map();let missing=0,duplicates=0,conflicts=0;
 const records=copies(row);
 for(const {pet} of records){
   const pid=typeof pet.petId==='string'?pet.petId.trim():'';
   if(!pid){missing++;continue;}
   const fingerprint=sha(canonicalSnapshot(pet));
   if(seen.has(pid)){duplicates++;if(seen.get(pid)!==fingerprint)conflicts++;}
   else seen.set(pid,fingerprint);
 }
 return {copies:records.length,knownIds:seen.size,missingIds:missing,duplicates,conflicts};
}
function emptySummary(){return {rows:0,payloadRows:0,walletRows:0,userRows:0,spawnRows:0,copies:0,knownIdsWithinRows:0,missingIdCopies:0,repeatedCopies:0,divergentCopies:0,unresolvedRows:0,aliasCandidateRows:0,globalPayloadRows:0,trainingRows:0,shelterRows:0,itemRows:0};}
function validRun(id){return typeof id==='string'&&/^[a-z0-9][a-z0-9_-]{7,79}$/u.test(id);}
function createLegacyMigration({db,ArchiveModel=Archive,RunModel=Run,identity=resolveVerifiedUserContext,isFrozen=()=>modoPets()==='frozen'}={}){
 if(!db)throw TypeError('Banco explícito obrigatório.');
 async function scan(onRow=async()=>{}){
  const summary=emptySummary(),manifest=[],aliasGroups=new Map(),cached=new Map();
  for(const spec of DESCRIPTORS){
   const projection=Object.fromEntries(spec.fields.map(k=>[k,1]));projection._id=1;
   const filter=spec.sourceType==='SPAWN'?{}:{$or:spec.fields.filter(k=>!['idWhatsApp','idGrupo'].includes(k)).map(k=>({[k]:{$exists:true}}))};
   const cursor=db.collection(spec.collection).find(filter,{projection,promoteValues:false}).sort({_id:1}).batchSize(100);
   try{for await(const doc of cursor){
    if(++summary.rows>MAX_ROWS)fail('ROW_LIMIT');
    summary[spec.sourceType.toLowerCase()+'Rows']++;
    if(spec.sourceType==='USER'&&Object.hasOwn(doc,'inventory')){const selected=candidates(doc.inventory);delete doc.inventory;if(Object.keys(selected).length)doc.legacyInventoryCandidates=selected;}
    const payload=hasPayload(doc,spec.sourceType);if(payload)summary.payloadRows++;
    const groupId=spec.sourceType==='USER'?null:String(doc.idGrupo||'').trim().toLowerCase();
    let ownerKey=null,identityState=spec.sourceType==='SPAWN'?'NOT_APPLICABLE':'UNRESOLVED';
    if(spec.sourceType!=='SPAWN'){
      const raw=normalizarJidUsuario(doc.idWhatsApp);
      if(raw&&(spec.sourceType==='USER'||isGroupJid(groupId))){
       if(!cached.has(raw)){try{const person=await identity(raw,{strict:true});cached.set(raw,person?.aliases?.includes(raw)?normalizarJidUsuario(person.id)||null:null);}catch{cached.set(raw,null);}}
       ownerKey=cached.get(raw);if(ownerKey)identityState='VERIFIED';
      }
      if(identityState!=='VERIFIED'&&payload)summary.unresolvedRows++;
      if(spec.sourceType==='USER'&&payload)summary.globalPayloadRows++;
      if(spec.sourceType==='WALLET'&&payload&&ownerKey){const key=groupId+'|'+ownerKey;const prior=aliasGroups.get(key)||0;if(prior)summary.aliasCandidateRows++;aliasGroups.set(key,prior+1);}
      const a=analisarCopias(doc); summary.copies+=a.copies;summary.knownIdsWithinRows+=a.knownIds;summary.missingIdCopies+=a.missingIds;summary.repeatedCopies+=a.duplicates;summary.divergentCopies+=a.conflicts;
      if(doc.petTraining?.trainingId)summary.trainingRows++;if(doc.petShelter?.shelteredPet)summary.shelterRows++;if(doc.itensPets&&Object.keys(doc.itensPets).length)summary.itemRows++;
    }
    const snapshotCanonical=canonicalSnapshot(doc);
    if(Buffer.byteLength(snapshotCanonical,'utf8')>MAX_BYTES)fail('OVERSIZE_SOURCE');
    const sourceId=String(doc._id),digest=sha(snapshotCanonical);
    const row={sourceType:spec.sourceType,sourceId,digest,ownerKey,groupId:groupId||null,identityState,snapshotCanonical,hasPayload:payload};
    manifest.push(JSON.stringify([row.sourceType,row.sourceId,digest,ownerKey,row.groupId,identityState,payload]));
    await onRow(row);
   }}finally{await cursor.close();}
  }
  return {summary,manifestDigest:sha(JSON.stringify(manifest.sort()))};
 }
 async function dryRun(){return {...await scan(),policy:'ARCHIVE_ONLY_V1',written:false};}
 async function verify(runId){
  if(!validRun(runId))fail('INVALID_RUN');
  const run=await RunModel.findOne({runId}).lean();if(!run)fail('RUN_NOT_FOUND');
  const current=await scan();
  const entries=[];let count=0;const cursor=ArchiveModel.find({runId}).select('+snapshotCanonical').lean().cursor();
  try{for await(const row of cursor){if(++count>MAX_ROWS)fail('ROW_LIMIT');if(sha(row.snapshotCanonical)!==row.digest)fail('ARCHIVE_CORRUPT');entries.push(JSON.stringify([row.sourceType,row.sourceId,row.digest,row.ownerKey,row.groupId,row.identityState,row.hasPayload]));}}finally{await cursor.close();}
  const archiveDigest=sha(JSON.stringify(entries.sort()));
  if(count!==current.summary.rows||archiveDigest!==current.manifestDigest)fail('SOURCE_DRIFT');
  if(run.status==='VERIFIED'&&(run.manifestDigest!==current.manifestDigest||run.summary?.rows!==count))fail('MANIFEST_MISMATCH');
  return {...current,archiveCount:count,runId,policy:'ARCHIVE_ONLY_V1',verified:true};
 }
 async function apply(runId){
  if(!validRun(runId))fail('INVALID_RUN');if(!isFrozen())fail('FREEZE_REQUIRED');
  await Promise.all([ArchiveModel.createIndexes(),RunModel.createIndexes()]);
  let run=await RunModel.findOneAndUpdate({runId},{$setOnInsert:{runId,status:'BUILDING',policy:'ARCHIVE_ONLY_V1'}},{upsert:true,returnDocument:'after',setDefaultsOnInsert:true}).lean();
  if(run.status==='BLOCKED')fail('RUN_BLOCKED');if(run.status==='VERIFIED')return verify(runId);
  try{
   const scanned=await scan(async row=>{
    const key={runId,sourceType:row.sourceType,sourceId:row.sourceId};
    let stored;try{stored=await ArchiveModel.findOneAndUpdate(key,{$setOnInsert:{...key,...row}},{upsert:true,returnDocument:'after',setDefaultsOnInsert:true}).select('+snapshotCanonical').lean();}
    catch(error){if(error.code!==11000)throw error;stored=await ArchiveModel.findOne(key).select('+snapshotCanonical').lean();}
    if(!stored||stored.digest!==row.digest||stored.snapshotCanonical!==row.snapshotCanonical||stored.ownerKey!==row.ownerKey||stored.groupId!==row.groupId||stored.identityState!==row.identityState||stored.hasPayload!==row.hasPayload)fail('SOURCE_DRIFT');
   });
   const verified=await verify(runId);
   if(verified.manifestDigest!==scanned.manifestDigest)fail('SOURCE_DRIFT');
   await RunModel.updateOne({runId,status:'BUILDING'},{$set:{status:'VERIFIED',manifestDigest:verified.manifestDigest,summary:verified.summary,verifiedAt:new Date()}});
   return verified;
  }catch(error){if(['SOURCE_DRIFT','ARCHIVE_CORRUPT','MANIFEST_MISMATCH','OVERSIZE_SOURCE','ROW_LIMIT'].includes(error.code))await RunModel.updateOne({runId,status:'BUILDING'},{$set:{status:'BLOCKED',errorCode:error.code}});throw error;}
 }
 return {dryRun,apply,verify};
}
module.exports={createLegacyMigration,canonicalSnapshot,decodeSnapshot,analisarCopias,copies,hasPayload,validRun,sha};
