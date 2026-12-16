'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const shared=require('../../../src/handlers/diversao/ppp.shared');
const {PPPPerfil,PPPAcao,PPPMatch}=shared;
const rankings=require('../../../src/handlers/diversao/ppp.rankings');

function replace(t,obj,key,value){const old=obj[key];obj[key]=value;t.after(()=>{obj[key]=old;});}
const group='120363000000000000@g.us';
const own={grupoId:group,userJid:'5511999999999@s.whatsapp.net',identificadores:['5511999999999@s.whatsapp.net'],codigo:'AAAAAAAA',nome:'Alex',idade:24,faixaEtaria:'18+',bloqueados:[],fotoTipo:'none'};
const other={grupoId:group,userJid:'5511888888888@s.whatsapp.net',identificadores:['5511888888888@s.whatsapp.net'],codigo:'BBBBBBBB',nome:'Sam',idade:25,faixaEtaria:'18+',bloqueados:[],fotoTipo:'none'};
function socket(){const sent=[];return {sent,sock:{sendMessage:async(jid,payload)=>sent.push({jid,payload}),groupMetadata:async()=>({participants:[{id:own.userJid},{id:other.userJid}]})}};}

test('verperfil publica um perfil disponível da mesma faixa etária na rede',async t=>{
 replace(t,PPPPerfil,'findOne',async query=>query.codigo?other:own);
 const c=socket();
 await rankings.handleVerPerfil(c.sock,{key:{remoteJid:group}},group,own.userJid,[own.userJid],'BBBBBBBB','!');
 assert.equal(c.sent.length,1);assert.equal(c.sent[0].jid,group);assert.match(c.sent[0].payload.text,/Sam/);
});

test('verperfil não revela perfis de outra faixa nem bloqueados',async t=>{
 const original=PPPPerfil.findOne;PPPPerfil.findOne=async query=>query.codigo?{...other,faixaEtaria:'13-17'}:own;t.after(()=>{PPPPerfil.findOne=original;});
 const c=socket();
 await rankings.handleVerPerfil(c.sock,{key:{remoteJid:group}},group,own.userJid,[own.userJid],'BBBBBBBB','!');
 assert.match(c.sent[0].payload.text,/não está disponível/i);
});

test('estatisticasperfil apresenta contagens de toda a rede sem expor contactos',async t=>{
 replace(t,PPPPerfil,'findOne',async()=>own);
 const original=PPPAcao.countDocuments;PPPAcao.countDocuments=async query=>query.escolha==='pega'?3:query.escolha==='pensa'?2:1;t.after(()=>{PPPAcao.countDocuments=original;});
 const originalMatch=PPPMatch.countDocuments;PPPMatch.countDocuments=async()=>2;t.after(()=>{PPPMatch.countDocuments=originalMatch;});
 const c=socket();
 await rankings.handleEstatisticas(c.sock,{key:{remoteJid:group}},group,own.userJid,[own.userJid]);
 assert.match(c.sent[0].payload.text,/Interesses recebidos: \*3\*/);
 assert.match(c.sent[0].payload.text,/Matches: \*2\*/);
 assert.doesNotMatch(c.sent[0].payload.text,/5511999999999/);
});

test('rankings da rede são separados pela faixa etária e usam apelidos sem números',async t=>{
 replace(t,PPPPerfil,'findOne',async()=>own);
 replace(t,PPPPerfil,'find',()=>({lean:async()=>[own,other,{...other,userJid:'5511777777777@s.whatsapp.net',identificadores:['5511777777777@s.whatsapp.net'],nome:'Chris',codigo:'CCCCCCCC',faixaEtaria:'13-17'}]}));
 replace(t,PPPAcao,'find',()=>({select:()=>({lean:async()=>[{perfilCodigo:other.codigo},{perfilCodigo:other.codigo}]})}));
 const c=socket();
 await rankings.handleRanking(c.sock,{key:{remoteJid:group}},group,own.userJid,[own.userJid],'pega','Mais curtidos');
 assert.match(c.sent[0].payload.text,/Sam.*2/);
 assert.doesNotMatch(c.sent[0].payload.text,/Chris|5511888888888/);
});

test('ranking global ignora perfis de grupos onde o Tico já não tem acesso',async t=>{
 const otherGroup='outro-grupo@g.us';
 replace(t,PPPPerfil,'findOne',async()=>own);
 replace(t,PPPPerfil,'find',()=>({lean:async()=>[own,{...other,grupoId:otherGroup}]}));
 replace(t,PPPAcao,'find',()=>({select:()=>({lean:async()=>[{perfilCodigo:other.codigo}]})}));
 const c=socket();
 c.sock.groupMetadata=async id=>id===group?{participants:[{id:own.userJid}]}:Promise.reject(new Error('not in group'));
 await rankings.handleRanking(c.sock,{key:{remoteJid:group}},group,own.userJid,[own.userJid],'pega','Mais curtidos');
 assert.doesNotMatch(c.sent[0].payload.text,/Sam/);
});