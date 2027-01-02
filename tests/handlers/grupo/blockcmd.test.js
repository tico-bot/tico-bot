'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createGovernance}=require('../../../src/services/tico-group-governance');
const {createMemoryModel}=require('../../helpers/group-moderation-store');
const {parseBlockCommand,handleBlockcmd}=require('../../../src/handlers/grupo/blockcmd');
const group='12345@g.us', otherGroup='67890@g.us', admin='5511999999999@s.whatsapp.net', member='888888888888@lid';
function fixture(allowed=true){
  const service=createGovernance({model:createMemoryModel()});
  const sent=[]; const sock={sendMessage:async(jid,payload)=>{sent.push(payload.text);}};
  const msg={key:{remoteJid:group,participant:admin}};
  return {service,sent,sock,msg,deps:{service,checkAdmin:async()=>allowed}};
}
test('interpreta nomes, aliases e prefixo customizado',()=>{
  assert.deepEqual(parseBlockCommand('add #s','#'),{action:'block',command:'s'});
  assert.deepEqual(parseBlockCommand('del /s'),{action:'unblock-command',command:'/s'});
  assert.deepEqual(parseBlockCommand('lista'),{action:'list'});
  assert.throws(()=>parseBlockCommand('add s f'));
});
test('bloqueia aliases no grupo e desbloqueia apenas regra geral, preserva regra individual',async()=>{
  const f=fixture();
  await f.service.configure(group,admin,{action:'block',command:'s'},[member]);
  assert.equal(await handleBlockcmd(f.sock,f.msg,group,'add f','/',f.deps),true);
  assert.equal(await f.service.blocked(group,['999@lid'],'s'),true);
  assert.equal(await f.service.blocked(otherGroup,['999@lid'],'f'),false);
  assert.equal(await handleBlockcmd(f.sock,f.msg,group,'lista','/',f.deps),true);
  assert.match(f.sent.at(-1),/\/s/);
  assert.equal(await handleBlockcmd(f.sock,f.msg,group,'del s','/',f.deps),true);
  assert.equal(await f.service.blocked(group,['999@lid'],'f'),false);
  assert.equal(await f.service.blocked(group,[member],'f'),true);
});
test('nega membros comuns, privado, comandos inexistentes e recuperacao',async()=>{
  const f=fixture(false);
  assert.equal(await handleBlockcmd(f.sock,f.msg,group,'add s','/',f.deps),false);
  assert.equal((await f.service.read(group)).blocks.length,0);
  f.deps.checkAdmin=async()=>true;
  assert.equal(await handleBlockcmd(f.sock,f.msg,admin,'add s','/',f.deps),false);
  assert.equal(await handleBlockcmd(f.sock,f.msg,group,'add blockcmd','/',f.deps),false);
  assert.equal(await handleBlockcmd(f.sock,f.msg,group,'add inexistente','/',f.deps),false);
  assert.equal((await f.service.read(group)).blocks.length,0);
});

test('roteador de grupo encaminha /blockcmd com todos os argumentos',async t=>{
  const handler=require('../../../src/handlers/grupo/blockcmd');
  const dispatch=require('../../../src/services/tico-router/dispatch/grupo');
  const commands=require('../../../src/services/tico-router/command-text').createCommandTextTools(['/','!']);
  const f=fixture();let did=false;
  t.mock.method(handler,'handleBlockcmd',async(sock,msg,jid,args,prefix)=>{did=true;assert.equal(jid,group);assert.equal(args,'add s');assert.equal(prefix,'/');});
  assert.equal(await dispatch({sock:f.sock,msg:f.msg,jid:group,caption:'/blockcmd add s',cmdWord:'/blockcmd',cmd:'/blockcmd add s'},
    {...commands,extractPrefixArgs:(caption)=>caption.split(' ').slice(1).join(' '),getPrefix:()=>'/'}),true);
  assert.equal(did,true);
});

test('nome oficial e protegido no catalogo',()=>{
  const {canonicalCommand,isProtectedCommand}=require('../../../src/services/tico-group-governance');
  assert.equal(canonicalCommand('/blockcmd'),'blockcmd');
  assert.equal(isProtectedCommand('/blockcmd'),true);
  assert.equal(canonicalCommand('/bloqcmd'),null);
});
