'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PPPPerfil } = require('../../../src/handlers/diversao/ppp.shared');
const { handleIdade, handlePreferencia, handleFiltroIdade, handleFiltroFaixa, handleOrientacao, handleNumero } = require('../../../src/handlers/diversao/ppp.configuracoes');

function contexto(t, faixa='13-17', idade=16) {
  const enviados=[];let saves=0;
  const perfil={grupoId:'grupo@g.us',userJid:'pessoa@s.whatsapp.net',identificadores:['pessoa@s.whatsapp.net'],idade,faixaEtaria:faixa,preferenciaGenero:'todos',save:async()=>{saves++;}};
  const original=PPPPerfil.findOne;PPPPerfil.findOne=async()=>perfil;t.after(()=>{PPPPerfil.findOne=original;});
  return {perfil,enviados,saves:()=>saves,sock:{sendMessage:async(_jid,payload)=>enviados.push(payload.text)},msg:{key:{remoteJid:'grupo@g.us'}}};
}
function contextoPrivado(t, perfis) {
  const enviados=[];const original=PPPPerfil.find;PPPPerfil.find=async()=>perfis;t.after(()=>{PPPPerfil.find=original;});
  return {perfis,enviados,sock:{sendMessage:async(_jid,payload)=>enviados.push(payload.text)},msg:{key:{remoteJid:'pessoa@s.whatsapp.net'}},jid:'pessoa@s.whatsapp.net'};
}

test('idadeperfil actualiza idade dentro da faixa etária e recusa atravessar a barreira 18+',async t=>{
 const c=contexto(t,'13-17',16);
 await handleIdade(c.sock,c.msg,'grupo@g.us','pessoa@s.whatsapp.net',['pessoa@s.whatsapp.net'],'17');
 assert.equal(c.perfil.idade,17);assert.equal(c.saves(),1);
 await handleIdade(c.sock,c.msg,'grupo@g.us','pessoa@s.whatsapp.net',['pessoa@s.whatsapp.net'],'18');
 assert.equal(c.perfil.idade,17);assert.equal(c.saves(),1);
 assert.match(c.enviados.at(-1),/não é possível mudar um perfil de menor para adulto/i);
});

test('preferenciaperfil só é alterada no privado e aplica-se aos perfis activos',async t=>{
 const a={preferenciaGenero:'todos',save:async()=>{a.salva=true;}};const b={preferenciaGenero:'todos',save:async()=>{b.salva=true;}};
 const c=contextoPrivado(t,[a,b]);
 await handlePreferencia(c.sock,c.msg,c.jid,c.jid,[c.jid],'mulher');
 assert.equal(a.preferenciaGenero,'mulher');assert.equal(b.preferenciaGenero,'mulher');
 assert.doesNotMatch(c.enviados[0],/mulher/i);
 const grupo=contexto(t,'18+',24);await handlePreferencia(grupo.sock,grupo.msg,'grupo@g.us','pessoa@s.whatsapp.net',['pessoa@s.whatsapp.net'],'homem');
 assert.match(grupo.enviados[0],/no privado do Tico/i);assert.equal(grupo.perfil.preferenciaGenero,'todos');
});

test('filtroidadeperfil aplica intervalos seguros apenas aos perfis compatíveis',async t=>{
 const menor={faixaEtaria:'13-17',idadeBuscaMin:null,idadeBuscaMax:null,save:async()=>{menor.salva=true;}};
 const adulto={faixaEtaria:'18+',idadeBuscaMin:null,idadeBuscaMax:null,save:async()=>{adulto.salva=true;}};
 const c=contextoPrivado(t,[menor,adulto]);
 await handleFiltroIdade(c.sock,c.msg,c.jid,c.jid,[c.jid],'14-17');
 assert.equal(menor.idadeBuscaMin,14);assert.equal(menor.idadeBuscaMax,17);
 assert.equal(adulto.idadeBuscaMin,null);assert.match(c.enviados[0],/1 perfil\(is\) de outra faixa não foram alterados/);
 await handleFiltroIdade(c.sock,c.msg,c.jid,c.jid,[c.jid],'limpar');
 assert.equal(menor.idadeBuscaMin,null);assert.equal(menor.idadeBuscaMax,null);
 assert.equal(adulto.idadeBuscaMin,null);
});

test('filtroidadeperfil não aceita um intervalo que atravessa a divisão 13–17/18+',async t=>{
 const menor={faixaEtaria:'13-17',idadeBuscaMin:null,idadeBuscaMax:null,save:async()=>{menor.salva=true;}};
 const c=contextoPrivado(t,[menor]);
 await handleFiltroIdade(c.sock,c.msg,c.jid,c.jid,[c.jid],'16-20');
 assert.equal(menor.idadeBuscaMin,null);assert.match(c.enviados[0],/atravessa os limites de segurança/i);
});

test('sexoppp guarda orientação apenas para perfis adultos e só pelo privado', async t=>{
 const adulto={faixaEtaria:'18+',orientacaoSexual:null,save:async()=>{adulto.salvou=true;}};
 const c=contextoPrivado(t,[adulto]);
 await handleOrientacao(c.sock,c.msg,c.jid,c.jid,[c.jid],'bissexual');
 assert.equal(adulto.orientacaoSexual,'bissexual');
 assert.doesNotMatch(c.enviados[0],/bissexual/i);
 const menor={faixaEtaria:'13-17',orientacaoSexual:null,save:async()=>{menor.salvou=true;}};
 const m=contextoPrivado(t,[menor]);
 await handleOrientacao(m.sock,m.msg,m.jid,m.jid,[m.jid],'homossexual');
 assert.equal(menor.orientacaoSexual,null);
 assert.match(m.enviados[0],/não está disponível para perfis de menores/i);
});

test('numeroppp guarda consentimento apenas para adultos', async t=>{
 const adulto={faixaEtaria:'18+',idade:22,permitirContato:false,save:async()=>{adulto.salvou=true;}};
 const menor={faixaEtaria:'13-17',idade:16,permitirContato:false,save:async()=>{menor.salvou=true;}};
 const c=contextoPrivado(t,[adulto,menor]);
 await handleNumero(c.sock,c.msg,c.jid,c.jid,[c.jid],'numero');
 assert.equal(adulto.permitirContato,true);
 assert.equal(menor.permitirContato,false);
 assert.match(c.enviados[0],/ambos os participantes.*autorizado/i);
 await handleNumero(c.sock,c.msg,c.jid,c.jid,[c.jid],'nenhum');
 assert.equal(adulto.permitirContato,false);
 assert.equal(menor.permitirContato,false);
});

test('numeroppp não pode ser ativado por um perfil da faixa 13-17', async t=>{
 const menor={faixaEtaria:'13-17',idade:16,permitirContato:false,save:async()=>{menor.salvou=true;}};
 const c=contextoPrivado(t,[menor]);
 await handleNumero(c.sock,c.msg,c.jid,c.jid,[c.jid],'numero');
 assert.equal(menor.permitirContato,false);
 assert.match(c.enviados[0],/exclusiva de perfis adultos/i);
});

test('filtroppp só activa a faixa etária correspondente e mantém a separação', async t=>{
 const adulto={faixaEtaria:'18+',idadeBuscaMin:null,idadeBuscaMax:null,save:async()=>{adulto.salvou=true;}};
 const c=contextoPrivado(t,[adulto]);
 await handleFiltroFaixa(c.sock,c.msg,c.jid,c.jid,[c.jid],'+18');
 assert.equal(adulto.idadeBuscaMin,18);assert.equal(adulto.idadeBuscaMax,100);
 await handleFiltroFaixa(c.sock,c.msg,c.jid,c.jid,[c.jid],'-18');
 assert.equal(adulto.idadeBuscaMin,18);
 assert.match(c.enviados[1],/só pode ser aplicado a um perfil de 13 a 17 anos/i);
});
