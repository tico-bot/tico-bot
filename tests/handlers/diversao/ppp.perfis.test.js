'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const {PPPPerfil,PPPAcao,PPPMatch}=require('../../../src/handlers/diversao/ppp.shared');
const {handleVerPerfil}=require('../../../src/handlers/diversao/ppp.perfis');

test('meuppp envia o cartão e as estatísticas apenas no privado',async t=>{
 const perfil={grupoId:'120363000000000000@g.us',userJid:'5511999999999@s.whatsapp.net',identificadores:['5511999999999@s.whatsapp.net'],codigo:'AAAAAAAA',nome:'Alex',idade:24,faixaEtaria:'18+',fotoTipo:'none',bio:'Olá',bloqueados:[]};
 const oldFindOne=PPPPerfil.findOne;PPPPerfil.findOne=async()=>perfil;t.after(()=>{PPPPerfil.findOne=oldFindOne;});
 const oldCount=PPPAcao.countDocuments;PPPAcao.countDocuments=async q=>q.escolha==='pega'?2:q.escolha==='pensa'?1:0;t.after(()=>{PPPAcao.countDocuments=oldCount;});
 const oldMatches=PPPMatch.countDocuments;PPPMatch.countDocuments=async()=>1;t.after(()=>{PPPMatch.countDocuments=oldMatches;});
 const enviados=[];const sock={sendMessage:async(jid,payload)=>enviados.push({jid,payload})};
 const jid=perfil.grupoId;const msg={key:{remoteJid:jid}};
 await handleVerPerfil(sock,msg,jid,perfil.userJid,[perfil.userJid],()=> '!');
 assert.equal(enviados.length,3);
 assert.equal(enviados[0].jid,perfil.userJid);
 assert.match(enviados[0].payload.text,/PPP TICO/);
 assert.equal(enviados[1].jid,perfil.userJid);
 assert.match(enviados[1].payload.text,/SUAS ESTATÍSTICAS PPP/);
 assert.match(enviados[1].payload.text,/Recebidos — PEGO: \*2\*/);
 assert.equal(enviados[2].jid,jid);
 assert.match(enviados[2].payload.text,/perfil e suas estatísticas PPP/);
});
