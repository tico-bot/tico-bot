'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {handleMenuCriaturas,SECTIONS}=require('../../../src/handlers/menus/criaturas');
const {buildMenuOpenInteractionId,extractInteractiveCommand}=require('../../../src/services/tico-messages/interactive-commands');
const {juntarContinuacoesVisuais}=require('../../helpers/texto-formatado');
const {getPublicCommandCatalog}=require('../../../src/services/tico-commands/public-catalog');
test('menu principal e cada área usam registros centrais e fallback de texto',async()=>{
 const catalog=getPublicCommandCatalog().commands, msgs=[];
 const sock={async sendMessage(jid,body){msgs.push(body);}};
 const jid='12345-67890@g.us';
 assert.equal(buildMenuOpenInteractionId('menucriaturas'),'tico:menu:open:menucriaturas');
 await handleMenuCriaturas(sock,{},jid,'',{sendList:async()=>false});
 assert.match(juntarContinuacoesVisuais(msgs[0].text),/TICO CRIATURAS/u);
 for(const section of SECTIONS) {
  await handleMenuCriaturas(sock,{},jid,section.id,{sendList:async()=>false});
  const body=juntarContinuacoesVisuais(msgs.at(-1).text);
  for(const command of section.commands) {
   assert.ok(catalog.some(c=>c.category==='creatures'&&c.command===command));
   assert.ok(body.includes('!'+command),command);
  }
 }
});
test('lista nativa oferece somente navegação conhecida e IDs do parser central',async()=>{
 let options;const sock={async sendMessage(){throw Error('fallback indevido');}};
 await handleMenuCriaturas(sock,{},'12345-67890@g.us','',{sendList:async(_s,_j,o)=>{options=o;return true;}});
 assert.equal(options.sections[0].rows.length,SECTIONS.length);
 for(const row of options.sections[0].rows) {
  const msg={interactiveResponseMessage:{nativeFlowResponseMessage:{paramsJson:JSON.stringify({id:row.id})}}};
  assert.equal(extractInteractiveCommand(msg),'/menucriaturas '+row.id.split(':').at(-1));
  assert.ok(row.title.length<=24);
 }
});

test('todas as seções interativas exibem somente sintaxe dos comandos', async()=>{
  const sock={async sendMessage(){throw Error('fallback indevido');}};
  for(const section of SECTIONS){
    let data;
    await handleMenuCriaturas(sock,{},'12345-67890@g.us',section.id,{sendList:async(_s,_j,o)=>{data=o;return true;}});
    const rows=data.bodyText.split('\n').filter(l=>l.startsWith('\u2022 '));
    assert.ok(rows.length>0);
    for(const row of rows){
      assert.match(row,/^\u2022 !\S+/u);
      assert.doesNotMatch(row,/\s[\u2014\u2013]\s/u);
    }
  }
});
