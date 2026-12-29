'use strict';
// CLI de migração do acervo. Nenhuma alteração na origem e nenhum fallback para MONGO_URI.
const mongoose=require('mongoose');
const fs=require('node:fs');
const {createLegacyMigration,validRun}=require('../utils/games/tico-creatures/migracao-pets');
function validateIsolatedUri(uri){
 const u=new URL(uri||'invalid');
 const name=decodeURIComponent(u.pathname.slice(1));
 if(u.protocol!=='mongodb:'||u.hostname!=='127.0.0.1'||u.port!=='27181'||u.username||u.password||u.hash||
    u.search!=='?replicaSet=tico_creatures_it_rs'||!/^tico_creatures_it_lote(?:9|10)(?:_[a-z0-9_]+)?$/u.test(name))throw Error('Destino recusado: use somente o banco isolado tico_creatures_it_lote9 ou lote10 em 127.0.0.1:27181.');
 return name;
}
function parseArgs(argv){
 const mode=argv[0]||'--dry-run';
 if(!['--dry-run','--apply','--verify'].includes(mode)||(argv.length>0&&argv.length%2===0)||argv.length>11)throw Error('Modo ou argumentos inválidos.');
 const args={};
 for(let i=1;i<argv.length;i+=2){const k=argv[i],v=argv[i+1];if(!['--run','--confirm-isolated','--production-database','--backup-receipt','--writers-stopped'].includes(k)||Object.hasOwn(args,k)||!v||v.startsWith('--'))throw Error('Argumento inválido ou repetido.');args[k]=v;}
 if(mode!=='--dry-run'&&!validRun(args['--run']))throw Error('Informe ID de execução.');
 if(mode==='--dry-run'&&args['--run'])throw Error('Dry-run não recebe ID de execução.');
 return {mode,args};
}
function validateBackupReceipt(receipt,name,now=Date.now()){
 if(!receipt||receipt.database!==name||receipt.restoreVerified!==true||receipt.writersStopped!==true||
    typeof receipt.backupReference!=='string'||!receipt.backupReference.trim()||receipt.backupReference.length>240||
    !/^[a-f0-9]{64}$/u.test(String(receipt.manifestSha256||'')))throw Error('Comprovante de backup ou restauração inválido.');
 const created=Date.parse(receipt.createdAt);
 if(!Number.isFinite(created)||created>now||now-created>24*3600000)throw Error('Comprovante de backup vencido ou inválido.');
 return true;
}
function resolvePlan(argv,env=process.env,{readReceipt=path=>{const stats=fs.statSync(path);if(!stats.isFile()||stats.size>16384)throw Error('Comprovante inválido.');return JSON.parse(fs.readFileSync(path,'utf8'));},now=Date.now()}={}){
 const {mode,args}=parseArgs(argv);
 const production=Object.hasOwn(args,'--production-database');
 if(!production){
  if(args['--backup-receipt']||args['--writers-stopped'])throw Error('Argumentos de produção não aceitos no modo isolado.');
  const uri=env.TICO_LEGACY_PETS_TEST_URI,name=validateIsolatedUri(uri);
  if(mode==='--apply'&&(args['--confirm-isolated']!==name||env.TICO_PETS_MODE!=='frozen'))throw Error('Aplicação exige banco confirmado e TICO_PETS_MODE=frozen.');
  return {uri,name,mode,runId:args['--run'],production:false};
 }
 // Produção é completamente explícita; a conexão real é verificada novamente.
 if(args['--confirm-isolated'])throw Error('Destinos incompatíveis.');
 const name=args['--production-database'];
 if(!/^[a-zA-Z0-9_-]{1,63}$/u.test(name)||/^tico_creatures_it_/u.test(name)||['admin','config','local','test'].includes(name))throw Error('Nome de banco de produção inválido.');
 const uri=env.TICO_LEGACY_PETS_PRODUCTION_URI;
 if(typeof uri!=='string'||!/^mongodb(?:\+srv)?:\/\//u.test(uri))throw Error('Configure URI exclusiva de migração; nenhuma URI padrão será usada.');
 if(mode==='--apply'){
  if(env.TICO_PETS_MODE!=='frozen'||args['--writers-stopped']!=='yes'||!args['--backup-receipt'])throw Error('Aplicação requer modo frozen, parada de todos os escritores e comprovante de backup restaurável.');
  validateBackupReceipt(readReceipt(args['--backup-receipt']),name,now);
 }
 // Não permitir que a URI omita a base ou selecione outra via dbName.
 const {MongoClient}=require('mongodb');
 const client=new MongoClient(uri);
 if(client.options.dbName!==name)throw Error('A base da URI não corresponde ao nome confirmado.');
 return {uri,name,mode,runId:args['--run'],production:true};
}
async function main(argv=process.argv.slice(2)){
 const plan=resolvePlan(argv);
 mongoose.set('autoCreate',false);mongoose.set('autoIndex',false);
 await mongoose.connect(plan.uri,{serverSelectionTimeoutMS:5000,autoCreate:false,autoIndex:false});
 try{
   const hello=await mongoose.connection.db.admin().command({hello:1});
   if(mongoose.connection.name!==plan.name||!hello.isWritablePrimary||!hello.setName||(!plan.production&&hello.setName!=='tico_creatures_it_rs'))throw Error('Destino não confirmado ou replica set indisponível.');
   const service=createLegacyMigration({db:mongoose.connection.db});
   const result=plan.mode==='--apply'?await service.apply(plan.runId):plan.mode==='--verify'?await service.verify(plan.runId):await service.dryRun();
   console.log(JSON.stringify(result,null,2));
 }finally{await mongoose.disconnect();}
}
if(require.main===module)main().catch(e=>{
 // Erros do driver podem conter endereço/credenciais; nunca registrar a URI.
 const safe=e?.code&&typeof e.code==='string'&&/^[A-Z0-9_]{1,50}$/u.test(e.code)?e.code:'Confira argumentos, destino, backup e conectividade.';
 console.error('Migração interrompida:',safe);process.exitCode=1;
});
module.exports={validateIsolatedUri,parseArgs,validateBackupReceipt,resolvePlan,main};
