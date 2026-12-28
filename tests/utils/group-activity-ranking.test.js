'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const CarteiraGrupo=require('../../src/models/CarteiraGrupo'), LidMapping=require('../../src/models/LidMapping');
const { obterRankingAtividadeGrupo }=require('../../src/services/tico-group-activity-ranking');
test('ranking de atividade usa mensagens persistidas, preserva categorias e exclui ex-membros', async t=>{
 const jid='120363000000000001@g.us', pn='5511999990001@s.whatsapp.net', lid='123456789@lid', other='5511999990002@s.whatsapp.net', former='5511999990003@s.whatsapp.net';
 t.mock.method(CarteiraGrupo,'find',q=>({select(){return this;},async lean(){assert.equal(q.idGrupo,jid);return [
  {idWhatsApp:pn,idGrupo:jid,mensagens:100},{idWhatsApp:lid,idGrupo:jid,mensagens:80},
  {idWhatsApp:other,idGrupo:jid,mensagens:150},{idWhatsApp:former,idGrupo:jid,mensagens:999},
  {idWhatsApp:pn,idGrupo:'120363000000000002@g.us',mensagens:999}];}}));
 t.mock.method(LidMapping,'find',()=>({select(){return this;},async lean(){return [{lid,pn,source:'group_metadata'}];}}));
 const local=new Map([[jid+'|'+pn,{messages:12,commands:5}],[jid+'|'+lid,{images:2}]]);
 const sock={groupMetadata:async()=>({participants:[{id:pn},{id:other}]})};
 const result=await obterRankingAtividadeGrupo(sock,jid,local);
 assert.deepEqual(result.entradas.map(x=>[x.idWhatsApp,x.mensagens]),[[other,150],[pn,100]]);
 assert.equal(result.entradas[1].contagens.messages,12);
 assert.equal(result.entradas[1].total,19);
 assert.equal(result.entradas[0].total,0);
});
