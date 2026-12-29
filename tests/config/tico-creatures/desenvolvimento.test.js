'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),sharp=require('sharp');
const {FORMAS,validarFormas,temperamentoPorId,atributosBaseCriatura}=require('../../../src/config/tico-creatures/desenvolvimento');
const {resumirCuidados}=require('../../../src/utils/games/tico-creatures/cuidados-regras');
test('formas originais preservam orçamento e possuem artes válidas',async()=>{
 assert.equal(validarFormas().valido,true);
 assert.equal(FORMAS.length,12);
 for(const form of FORMAS){
  const metadata=await sharp(await fs.readFile(path.resolve(__dirname,'../../../image/Creatures',form.assetKey))).metadata();
  assert.equal(metadata.width,512);
  assert.equal(Object.values(atributosBaseCriatura({speciesId:form.speciesId,currentFormId:form.id})).reduce((a,b)=>a+b,0),200);
 }
});
test('longa ausência não elimina criatura, vínculo ou progresso',()=>{
 const row={creatureId:'stable',capturedAt:new Date('2020-01-01'),bond:70,xp:3000};
 const r=resumirCuidados(row,new Date('2026-12-29'));
 assert.equal(r.bond,70);assert.ok(r.care.health>=60);assert.ok(r.care.fullness>=35);assert.equal(row.xp,3000);
 assert.equal(r.temperamentId,temperamentoPorId('stable'));
});
