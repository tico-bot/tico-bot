'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const menus = require('./index');

test('menu PPP usa os nomes oficiais dos comandos da Nana Bot', async () => {
  const enviados=[];
  const jid='ppp-menu-test@g.us';
  const sock={sendMessage:async(_jid,payload)=>enviados.push(payload.text)};
  const msg={key:{remoteJid:jid},message:{}};
  await menus.handleMenuPPP(sock,msg,jid,()=> '#');
  assert.equal(enviados.length,1);
  const texto=enviados[0];
  const comandos=[
    '#regppp','#nomeppp','#idadeppp','#generoppp','#sexoppp','#interesseppp',
    '#numeroppp','#fotoppp','#pppbio','#filtroppp','#sairppp','#ppp',
    '#pegopensopasso','#pego','#penso','#passo','#mepegam','#matchs',
    '#vercontato','#meuppp','#verppp','#rankppp','#rankpasso','#rankpenso','#denunciar',
  ];
  for(const comando of comandos) assert.ok(texto.includes(comando),'menu deve conter '+comando);
  assert.match(texto,/Menores de 13 a 17 anos só recebem perfis de 13 a 17/i);
  assert.match(texto,/orientação sexual só pode ser preenchida em perfis adultos/i);
  assert.match(texto,/número fica oculto por padrão/i);
  assert.match(texto,/ambos os perfis adultos autorizaram a partilha/i);
  assert.match(texto,/preferência de gênero e o filtro de idade são configurados no privado/i);
});
