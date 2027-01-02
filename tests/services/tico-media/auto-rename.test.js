'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const WebP = require('node-webpmux');
const { parseAutoRename, createAutoRenameService, handleAutoRename } = require('../../../src/services/tico-media/auto-rename');
const { createTicoStickerMessage, installTicoStickerMetadata, withAutoRenameMetadata, STICKER_PACK_NAME } = require('../../../src/services/tico-media/sticker-metadata');
const { handleRenameSticker } = require('../../../src/handlers/midia/renomearfig');

const user = '123@s.whatsapp.net', other = '456@s.whatsapp.net', equivalent = '999@lid';
const jid = '12345@g.us', msg = { key: { remoteJid: jid, participant: user, id: 'test' }, message: {} };
function memory(rows = new Map()) {
  return { findOne: ({idWhatsApp}) => ({ select: () => ({ lean: async () => rows.get(idWhatsApp) || null }) }),
    updateOne: async ({idWhatsApp}, update) => { const value = rows.get(idWhatsApp) || {};
      if (update.$set) Object.assign(value, update.$set);
      if (update.$unset) delete value.autoRenameSticker;
      rows.set(idWhatsApp, value);
    } };
}
const identity = async raw => ({ id: raw === equivalent ? user : raw });
function socket() {
  const sent = [];
  const sock = { sent, sendMessage: async (_jid, payload) => { sent.push(payload); return { key: { id: String(sent.length) } }; } };
  installTicoStickerMetadata(sock);
  return sock;
}
async function sticker() { return sharp({create:{width:120,height:120,channels:3,background:'green'}}).webp().toBuffer(); }
async function exif(buffer) {
  const img = new WebP.Image(); await img.load(buffer);
  return JSON.parse(img.exif.subarray(22, 22 + img.exif.readUIntLE(14, 4)).toString('utf8'));
}
test('configuracao aceita somente pacote, autor opcional e limites', () => {
  assert.deepEqual(parseAutoRename('TikTok: teste'), {action:'set',packName:'TikTok: teste',packPublisher:''});
  assert.deepEqual(parseAutoRename('Meu pacote / Autor'), {action:'set',packName:'Meu pacote',packPublisher:'Autor'});
  assert.deepEqual(parseAutoRename('off'), {action:'off'});
  assert.throws(() => parseAutoRename('x'.repeat(121)));
  assert.throws(() => parseAutoRename('x / ' + 'y'.repeat(49)));
  assert.throws(() => parseAutoRename('x | y | z'));
});
test('persiste por identidade verificada, isola usuarios e desativa', async () => {
  const User = memory(), svc = createAutoRenameService({User,identity});
  const sock = socket();
  assert.equal(await handleAutoRename(sock,msg,jid,user,'Meu pacote / Autor','/',{service:svc}),true);
  const restart = createAutoRenameService({User,identity});
  assert.deepEqual(await restart.read(equivalent), {packName:'Meu pacote',packPublisher:'Autor'});
  assert.equal(await restart.read(other),null);
  await handleAutoRename(sock,msg,jid,user,'off','/',{service:restart});
  assert.equal(await svc.read(equivalent),null);
});
test('escopo de criacao personaliza EXIF e preserva audio, sem contaminar outros envios', async () => {
  const original = await sticker(), sock=socket(); const sound=Buffer.from('audio-test');
  await Promise.all([
    withAutoRenameMetadata({packName:'A',packPublisher:'Autor A'},async() => {
      await new Promise(r=>setTimeout(r,5));
      await sock.sendMessage(jid,createTicoStickerMessage({sticker:original,sound,isAnimated:true},{creatorName:'Original'}));
    }),
    withAutoRenameMetadata({packName:'B',packPublisher:''},async() => {
      await sock.sendMessage(jid,createTicoStickerMessage(original));
    })
  ]);
  await sock.sendMessage(jid,createTicoStickerMessage(original));
  const metadata = await Promise.all(sock.sent.map(async p=>({m:await exif(p.sticker),p})));
  const a=metadata.find(x=>x.m['sticker-pack-name']==='A');
  const b=metadata.find(x=>x.m['sticker-pack-name']==='B');
  assert.equal(a.m['sticker-pack-publisher'],'Autor A');
  assert.deepEqual(a.p.sound,sound);
  assert.equal(b.m['sticker-pack-publisher'],'');
  assert.ok(metadata.some(x=>x.m['sticker-pack-name']===STICKER_PACK_NAME));
});
test('rename sem texto aplica preferencia e rename manual conserva prioridade', async () => {
  const source=await sticker(), sock=socket(), content={extendedTextMessage:{contextInfo:{stanzaId:'st',participant:user,quotedMessage:{stickerMessage:{mimetype:'image/webp'}}}}};
  const deps={autoRename:{packName:'Salvo',packPublisher:'Autor'},downloadMediaMessage:async()=>source,registrarSticker:async()=>{}};
  assert.equal(await handleRenameSticker(sock,msg,content,jid,'/rename','Teste',new Map(),deps),true);
  let metadata=await exif(sock.sent[0].sticker);
  assert.equal(metadata['sticker-pack-name'],'Salvo'); assert.equal(metadata['sticker-pack-publisher'],'Autor');
  assert.equal(await handleRenameSticker(sock,msg,content,jid,'/r Manual','Teste',new Map(),deps),true);
  metadata=await exif(sock.sent[2].sticker);
  assert.equal(metadata['sticker-pack-name'],'Manual'); assert.equal(metadata['sticker-pack-publisher'],'Tico Bot');
  assert.equal(await handleRenameSticker(sock,msg,content,jid,'/r','Teste',new Map(),deps),true);
  metadata=await exif(sock.sent[4].sticker);
  assert.equal(metadata['sticker-pack-name'],'Salvo'); assert.equal(metadata['sticker-pack-publisher'],'Autor');
});

test('roteador de figurinhas usa a preferencia nos comandos de criacao e rename sem argumentos', async t => {
  const preferences=require('../../../src/services/tico-media/auto-rename');
  const dispatch=require('../../../src/services/tico-router/dispatch/figurinhas');
  const commands=require('../../../src/services/tico-router/command-text').createCommandTextTools(['/','!']);
  const stored={packName:'Meu pack',packPublisher:'Meu autor'};
  t.mock.method(preferences,'getAutoRename',async raw=>{assert.equal(raw,user);return stored;});
  const source=await sticker(), sock=socket();
  const deps={...commands,getPrefix:()=> '/',stickerCount:new Map(),
    figurinhaHandler:{handleSticker:async socket=>socket.sendMessage(jid,createTicoStickerMessage(source))},
    renomearFigHandler:{handleRenameSticker:async (...args)=>{assert.deepEqual(args.at(-1).autoRename,args[4].endsWith(' Manual')?null:stored);}}};
  for(const command of ['s','f']){
    assert.equal(await dispatch({sock,msg,jid,senderJid:user,caption:'/'+command,cmd:'/'+command,cmdWord:'/'+command,content:{},imageMsg:{}},deps),true);
  }
  for(const result of sock.sent){const metadata=await exif(result.sticker);assert.equal(metadata['sticker-pack-name'],'Meu pack');}
  assert.equal(await dispatch({sock,msg,jid,senderJid:user,caption:'/rename',cmd:'/rename',cmdWord:'/rename',content:{}},deps),true);
  assert.equal(await dispatch({sock,msg,jid,senderJid:user,caption:'/r',cmd:'/r',cmdWord:'/r',content:{}},deps),true);
  assert.equal(await dispatch({sock,msg,jid,senderJid:user,caption:'/r Manual',cmd:'/r manual',cmdWord:'/r',content:{}},deps),true);
  const {canonicalCommand}=require('../../../src/services/tico-group-governance');
  assert.equal(canonicalCommand('r'),'rename');
});
