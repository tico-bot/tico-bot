'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {canonicalSnapshot,decodeSnapshot,analisarCopias}=require('../../../../src/utils/games/tico-creatures/migracao-pets');
const {modoPets,petsLegadoAtivo,mensagemPetLegado,comandoPetLegado}=require('../../../../src/config/tico-creatures/legado');
const {validateIsolatedUri}=require('../../../../src/scripts/tico-pets-migration.cjs');
const {getPublicCommandCatalog}=require('../../../../src/services/tico-commands/public-catalog');
test('modo legado reversível, valor inválido congela, redireciona sem executar ações',()=>{
 assert.equal(modoPets({}),'legacy');assert.equal(petsLegadoAtivo({TICO_PETS_MODE:'invalid'}),false);
 assert.equal(modoPets({TICO_PETS_MODE:'invalid'}),'frozen');assert.match(mensagemPetLegado('capturapet',{TICO_PETS_MODE:'retired'}),/!sintonizar/);
 assert.equal(comandoPetLegado('cuidarcriatura'),false);
});
test('snapshot preserva data e conteúdo desconhecido, ordenação determinística e duplicatas',()=>{
 const date=new Date('2020-01-01T00:00:00Z');assert.equal(canonicalSnapshot({b:date,a:4}),canonicalSnapshot({a:4,b:date}));
 assert.deepEqual(decodeSnapshot(canonicalSnapshot({b:date,a:4})),{a:4,b:date});
 const pet={petId:'a',name:'Pet'};assert.deepEqual(analisarCopias({pet,pets:[pet,{...pet,level:2},{name:'sem ID'}]}),{copies:4,knownIds:1,missingIds:1,duplicates:2,conflicts:1});
});
test('CLI recusa URI real ou destino incorreto',()=>{
 const valid='mongodb://127.0.0.1:27181/tico_creatures_it_lote9?replicaSet=tico_creatures_it_rs';
 assert.equal(validateIsolatedUri(valid),'tico_creatures_it_lote9');
 for(const bad of [valid.replace('27181','27017'),valid.replace('tico_creatures_it_lote9','production'),valid.replace('127.0.0.1','example.com')])assert.throws(()=>validateIsolatedUri(bad));
});
test('catálogo apresenta criaturas e acervo, sem divulgar comandos de pets',()=>{
 const c=getPublicCommandCatalog();assert.ok(c.commands.some(x=>x.command==='acervocriatura'));assert.ok(!c.categories.some(x=>x.id==='pets'));assert.ok(!c.commands.some(x=>x.command==='menupet'||x.command==='lojapet'));
});
