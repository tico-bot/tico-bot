'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { once, EventEmitter } = require('node:events');
const { spawn } = require('node:child_process');
const mongoose = require('mongoose');
const Model = require('../../src/models/groups/GroupAfk');
const { createAfk } = require('../../src/services/tico-afk');
const { registerMessageUpsertEvent } = require('../../src/services/tico-runtime/socket-events');
const dispatch = require('../../src/services/tico-router/dispatch/utilidades');
const { createCommandTextTools } = require('../../src/services/tico-router/command-text');
const { juntarContinuacoesVisuais } = require('../helpers/texto-formatado');
const executable = process.env.TICO_TEST_MONGOD || 'C:/Program Files/MongoDB/Server/9.0/bin/mongod.exe';
const group='123456@g.us', other='234567@g.us', one='5511999999999@s.whatsapp.net',
  two='5511888888888@s.whatsapp.net', third='5511777777777@s.whatsapp.net', lid='12345678901234@lid';
let clock=Date.now(),serial=0;
const sent=[];
const sock={ev:new EventEmitter(),sendMessage:async(jid,payload)=>sent.push({...payload,jid,text:juntarContinuacoesVisuais(payload.text)})};
const message=(participant,args,remoteJid=group,contextInfo={})=>({
  sock,args,prefix:'$',upsertType:'notify',content:{extendedTextMessage:{contextInfo}},
  msg:{key:{participant,remoteJid,id:'evt-'+(++serial)},messageTimestamp:Math.floor(clock/1000),message:{conversation:'conversa que deve ficar fora do banco'}},
});
const pair={pn:one,lid};
const options={now:()=>clock,mappings:async(ids,opts)=>{
  assert.equal(opts.verifiedOnly,true);
  return ids.some(id=>[one,lid].includes(id))?[pair]:[];
},identity:async(msg,opts)=>{
  assert.equal(opts.strict,true);
  const id=msg.key.participant;
  return {canonicalUserId:id,verifiedIdentityMappings:[one,lid].includes(id)?[pair]:[]};
}};
test('AFK ignora sincronização, mensagens próprias, antigas, privadas e sem ID',async()=>{
  const service=createAfk({...options,identity:()=>assert.fail('não deve consultar identidade')});
  for(const type of ['append','replace',undefined])await service({...message(one,''),upsertType:type});
  const self=message(one,''); self.msg.key.fromMe=true;await service(self);
  const old=message(one,''); old.msg.messageTimestamp-=700;await service(old);
  const missing=message(one,'');delete missing.msg.key.id;await service(missing);
  await service(message(one,'',two));
  assert.equal(sent.length,0);
});
test('socket informa origem ao roteador e comando com prefixo próprio ignora append',async()=>{
  const tools=createCommandTextTools();
  const caption=tools.normalizeCommandCaption('$AFK Estudando','$');
  const observed=[];
  registerMessageUpsertEvent(sock,{shouldProcessMessageUpsert:()=>true,isDuplicateMessageUpsert:()=>false,
    logger:{log(){},error:assert.fail},handleMessage:async(_,msg,ctx)=>{
      observed.push(ctx.upsertType);
      assert.equal(await dispatch({sock,msg,jid:group,cmdWord:caption.split(' ')[0],caption,...ctx},{...tools,getPrefix:()=>'$'}),true);
    }});
  await sock.ev.listeners('messages.upsert')[0]({type:'append',messages:[message(one,'').msg]});
  assert.deepEqual(observed,['append']);assert.equal(sent.length,0);
});
test('AFK recusa motivos inválidos e vínculos não confirmados',async()=>{
  const service=createAfk({...options,identity:async()=>({identityUnavailable:true})});
  for(const reason of ['x'.repeat(121),'@all','https://example.org','a\nb','abc\u202e']) {
    await service(message(one,reason));assert.match(sent.at(-1).text,/120/);
  }
  await service(message(one,'ok'));assert.match(sent.at(-1).text,/identidade/);sent.length=0;
});
test('AFK persistente em MongoDB temporário', {skip:!fs.existsSync(executable),timeout:45000},async t=>{
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'tico-afk-'));
  const probe=net.createServer().listen(0,'127.0.0.1');await once(probe,'listening');
  const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));
  const mongo=spawn(executable,['--dbpath',folder,'--bind_ip','127.0.0.1','--port',String(port)],{windowsHide:true,stdio:'ignore'});
  t.after(async()=>{
    await mongoose.disconnect();
    if(mongo.exitCode===null){const exited=once(mongo,'exit');mongo.kill();await exited;}
    fs.rmSync(folder,{recursive:true,force:true,maxRetries:4});
  });
  await mongoose.connect('mongodb://127.0.0.1:'+port+'/isolated_afk',{serverSelectionTimeoutMS:15000});
  await Model.init();
  let service=createAfk(options);
  const start=message(lid,'Estudando');
  await t.test('ativa uma vez, mantém o prefixo e separa grupos',async()=>{
    await Promise.all([service(start),service(start)]);
    assert.equal(sent.length,1);assert.match(sent[0].text,/\$afk voltar/);
    await service(message(two,undefined,other,{mentionedJid:[one]}));assert.equal(sent.length,1);
    await service(message(one,'',other));await service(message(two,''));
    assert.equal(await Model.countDocuments(),3);
    assert.ok((await Model.listIndexes()).some(index=>index.expireAfterSeconds===0));
  });
  await t.test('agrega menções e citação com aliases, limita spam mesmo após reconectar',async()=>{
    clock+=65000;sent.length=0;service=createAfk(options);
    const event=message(third,undefined,group,{mentionedJid:[lid,one,two,two],participant:two,stanzaId:'quoted'});
    await service(event);
    assert.equal(sent.length,1);assert.deepEqual(sent[0].mentions,[lid,two]);assert.match(sent[0].text,/Estudando/);assert.match(sent[0].text,/1min/);
    await createAfk(options)(message(third,undefined,group,{mentionedJid:[one,two]}));
    assert.equal(sent.length,1);
    clock+=121000;await service(event);assert.equal(sent.length,1);
    const quote=message(third,undefined,group,{stanzaId:'ref',participant:one});
    await Promise.all([service(quote),createAfk(options)(quote)]);
    assert.equal(sent.length,2);
  });
  await t.test('volta automática sem registrar conversas, reentrega não reativa, retorno manual isolado',async()=>{
    sent.length=0;
    await service(message(one,undefined));await createAfk(options)(start);
    assert.equal(sent.length,0);
    const row=await Model.findOne({group,owner:one}).lean();
    assert.ok(!row.started&&!row.reason);
    assert.ok(!JSON.stringify(row).includes('conversa'));
    assert.ok((await Model.findOne({group:other})).started);
    const back=message(lid,'voltar',other);
    await service(back);await createAfk(options)(back);
    assert.equal(sent.length,1);assert.match(sent[0].text,/encerrada/);
  });
  await t.test('expiração lógica independe da limpeza TTL',async()=>{
    clock+=86400001;sent.length=0;
    await service(message(third,undefined,group,{mentionedJid:[two]}));assert.equal(sent.length,0);
    await service(message(two,'voltar'));assert.match(sent[0].text,/não está ausente/);
  });
});
