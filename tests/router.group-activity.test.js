'use strict';
require('./helpers/group-moderation-store').install();

process.env.TICO_TEST_MODE = '1';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const router = require('../src/router');
const GrupoConfig = require('../src/models/GrupoConfig');
const Usuario = require('../src/models/Usuario');
const { Subscription } = require('../src/models/billing/TicoBilling');
const persistence = require('../src/utils/persistence');

test('router classifica texto e mídia separadamente e ignora reentrega da mesma mensagem', async () => {
  const originalConfigFindOne = GrupoConfig.findOne;
  const originalUserFindOne = Usuario.findOne;
  const originalSubscriptionFindOne = Subscription.findOne;
  const group = '120363000000000004@g.us';
  const sender = '5511990000004@s.whatsapp.net';
  const counterKey = group + '|' + sender;
  const previousActivity = persistence.groupActivityCount.get(counterKey);
  const legacyKey = group + '|' + sender;
  const previousMessages = persistence.groupMsgCount.get(legacyKey);
  const previousGlobal = persistence.msgCount.get(sender);
  let activityAfter = null;
  const textId = 'activity-text-' + randomUUID();
  const imageId = 'activity-image-' + randomUUID();

  GrupoConfig.findOne = () => ({ select() { return this; }, lean: async () => null });
  Usuario.findOne = () => ({ select() { return this; }, lean: async () => null });
  Subscription.findOne = () => ({ lean: async () => null });

  const sock = { sendMessage: async () => ({}) };
  const textMessage = {
    key: { remoteJid: group, participant: sender, fromMe: false, id: textId },
    message: { conversation: 'Olá, grupo!' },
    pushName: 'Teste',
  };
  const imageMessage = {
    key: { remoteJid: group, participant: sender, fromMe: false, id: imageId },
    message: { imageMessage: { mimetype: 'image/jpeg' } },
    pushName: 'Teste',
  };

  try {
    await router.handleMessage(sock, textMessage);
    await router.handleMessage(sock, imageMessage);
    await router.handleMessage(sock, imageMessage);
    activityAfter = persistence.groupActivityCount.get(counterKey);
  } finally {
    GrupoConfig.findOne = originalConfigFindOne;
    Usuario.findOne = originalUserFindOne;
    Subscription.findOne = originalSubscriptionFindOne;
    if (previousActivity === undefined) persistence.groupActivityCount.delete(counterKey);
    else persistence.groupActivityCount.set(counterKey, previousActivity);
    if (previousMessages === undefined) persistence.groupMsgCount.delete(legacyKey);
    else persistence.groupMsgCount.set(legacyKey, previousMessages);
    if (previousGlobal === undefined) persistence.msgCount.delete(sender);
    else persistence.msgCount.set(sender, previousGlobal);
  }

  assert.deepEqual(activityAfter, {
    messages: 1,
    commands: 0,
    stickers: 0,
    images: 1,
    videos: 0,
    audios: 0,
    documents: 0,
    interactions: 0,
    other: 0,
  });
});

test('router registra comando na categoria própria, sem somá-lo às mensagens', async () => {
  const utilidadeHandler = require('../src/handlers/utilidade');
  const originalHandler = utilidadeHandler.handlePerfil;
  const originalConfigFindOne = GrupoConfig.findOne;
  const originalUserFindOne = Usuario.findOne;
  const originalSubscriptionFindOne = Subscription.findOne;
  const group = '120363000000000005@g.us';
  const sender = '5511990000005@s.whatsapp.net';
  const counterKey = group + '|' + sender;
  const previousActivity = persistence.groupActivityCount.get(counterKey);
  const previousCommands = persistence.groupCmdCount.get(counterKey);
  const previousGlobalCommands = persistence.cmdCount.get(sender);
  let activityAfter = null;

  GrupoConfig.findOne = () => ({ select() { return this; }, lean: async () => null });
  Usuario.findOne = () => ({ select() { return this; }, lean: async () => null });
  Subscription.findOne = () => ({ lean: async () => null });
  utilidadeHandler.handlePerfil = async () => {};

  try {
    await router.handleMessage({ sendMessage: async () => ({}) }, {
      key: {
        remoteJid: group,
        participant: sender,
        fromMe: false,
        id: 'activity-command-' + randomUUID(),
      },
      message: { conversation: '!perfil' },
      pushName: 'Teste',
    });
    activityAfter = persistence.groupActivityCount.get(counterKey);
  } finally {
    utilidadeHandler.handlePerfil = originalHandler;
    GrupoConfig.findOne = originalConfigFindOne;
    Usuario.findOne = originalUserFindOne;
    Subscription.findOne = originalSubscriptionFindOne;
    if (previousActivity === undefined) persistence.groupActivityCount.delete(counterKey);
    else persistence.groupActivityCount.set(counterKey, previousActivity);
    if (previousCommands === undefined) persistence.groupCmdCount.delete(counterKey);
    else persistence.groupCmdCount.set(counterKey, previousCommands);
    if (previousGlobalCommands === undefined) persistence.cmdCount.delete(sender);
    else persistence.cmdCount.set(sender, previousGlobalCommands);
  }

  assert.deepEqual(activityAfter, {
    messages: 0,
    commands: 1,
    stickers: 0,
    images: 0,
    videos: 0,
    audios: 0,
    documents: 0,
    interactions: 0,
    other: 0,
  });
});

test('roteador emite uma métrica por evento de grupo, sem alterar o contador legado',async t=>{
 const util=require('../src/handlers/utilidade'),Wallet=require('../src/models/CarteiraGrupo');
 const group='120363000000009876@g.us',sender='5511990012345@s.whatsapp.net',key=group+'|'+sender,records=[];
 const maps=[[persistence.groupActivityCount,key],[persistence.groupMsgCount,key],[persistence.msgCount,sender],[persistence.groupCmdCount,key],[persistence.cmdCount,sender]];
 const previous=maps.map(([map,id])=>map.get(id));t.after(()=>maps.forEach(([map,id],i)=>previous[i]===undefined?map.delete(id):map.set(id,previous[i])));
 t.mock.method(GrupoConfig,'findOne',()=>({select(){return this;},lean:async()=>null}));
 t.mock.method(Usuario,'findOne',()=>({select(){return this;},lean:async()=>null}));
 t.mock.method(Usuario,'updateOne',async()=>({}));t.mock.method(Usuario,'findOneAndUpdate',async()=>null);
 t.mock.method(Wallet,'incrementarMensagem',async()=>null);
 t.mock.method(Subscription,'findOne',async()=>null);
 let fail=false;t.mock.method(util,'handlePerfil',async()=>{if(fail)throw Error('fixture handler error');});
 const sock={sendMessage:async()=>({}),groupMetadata:async()=>({participants:[]})},context={statisticsRecorder:async event=>records.push(event)};
 const message=(body,id=randomUUID(),chat=group)=>({key:{remoteJid:chat,participant:chat===group?sender:undefined,id,fromMe:false},messageTimestamp:Math.floor(Date.now()/1000),pushName:'Teste',message:{conversation:body}});
 await router.handleMessage(sock,message('Texto particular de teste'),context);
 const profile=message('/perfil');await router.handleMessage(sock,profile,context);await router.handleMessage(sock,profile,context);
 await router.handleMessage(sock,message('/saudio'),context);
 await router.handleMessage(sock,message('/perfil',randomUUID(),sender),context);
 fail=true;await assert.rejects(router.handleMessage(sock,message('/perfil'),context),/fixture handler error/);
 assert.equal(records.length,4);assert.deepEqual(records.map(x=>[x.command,x.category,x.status,x.counted]),[[null,'messages','unhandled',true],['perfil','commands','dispatched',true],['saudio','commands','blocked',false],['perfil','commands','error',true]]);
 assert.doesNotMatch(JSON.stringify(records),/Texto particular de teste/);
 assert.equal(persistence.groupActivityCount.get(key).messages,1);assert.equal(persistence.groupActivityCount.get(key).commands,2);
});
