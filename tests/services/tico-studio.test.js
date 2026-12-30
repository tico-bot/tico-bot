'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const sharp=require('sharp'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{execFileSync}=require('node:child_process');
const {parseStickerInterval,resolveStickerInterval,normalizeAppearance}=require('../../src/services/tico-media/sticker-edit-policy');
const {parseStudioRequest,renderStudio,decodeUpload,mediaFormat}=require('../../src/services/tico-media/sticker-studio');
const audioHandler=require('../../src/handlers/midia/audio-sticker');
test('Studio valida recortes, modos e textos sem confiar no navegador',()=>{
  assert.deepEqual(parseStickerInterval('00:05-00:10.5'),{start:5,end:10.5});
  assert.deepEqual(parseStickerInterval('2-7'),{start:2,end:7});
  assert.throws(()=>parseStickerInterval('9-4'));
  assert.throws(()=>parseStickerInterval('0:99-2:00'));
  assert.throws(()=>resolveStickerInterval(36,10,{start:0,end:10}));
  assert.throws(()=>resolveStickerInterval(20,10,{start:0,end:11}));
  assert.deepEqual(resolveStickerInterval(3,10,null),{start:0,end:3,duration:3});
  assert.throws(()=>normalizeAppearance({fit:'url(http://invalid)'}));
  assert.throws(()=>decodeUpload('abc!',100));
  assert.throws(()=>parseStudioRequest({mode:'sa',soundSource:'video',rights:false}));
  assert.throws(()=>parseStudioRequest({mode:'sa',soundSource:'none',rights:true}));
});
test('Studio cria figurinha circular com transparência, borda e texto próprio',async()=>{
  const buffer=await sharp({create:{width:320,height:180,channels:3,background:'#65a881'}}).png().toBuffer();
  const input=parseStudioRequest({visual:buffer.toString('base64'),audio:null,mode:'silent',soundSource:'none',appearance:{fit:'cover',shape:'circle',border:true,text:'Tico <teste>'},rights:true});
  const result=await renderStudio(input);
  assert.equal(mediaFormat(result.sticker),'webp');
  const metadata=await sharp(result.sticker).metadata();
  assert.equal(metadata.width,512);assert.equal(metadata.height,512);assert.equal(metadata.hasAlpha,true);
  const {data}=await sharp(result.sticker).ensureAlpha().raw().toBuffer({resolveWithObject:true});
  assert.equal(data[3],0,'canto realmente transparente');
  assert.ok(result.sticker.length<1_000_000);
  assert.equal(result.audio,null);
});
test('Studio recorta vídeo e áudio do usuário com o conversor de figurinha existente',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tico-studio-test-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const video=path.join(dir,'original.mp4');
  execFileSync(require('ffmpeg-static'),['-y','-f','lavfi','-i','testsrc2=size=180x120:rate=10:duration=5','-f','lavfi','-i','sine=frequency=440:duration=5','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','-shortest',video],{stdio:'ignore'});
  const media=fs.readFileSync(video);
  const result=await renderStudio(parseStudioRequest({visual:media.toString('base64'),mode:'sa15',soundSource:'video',appearance:{fit:'contain',shape:'circle',border:true},interval:{start:1,end:4},rights:true}));
  const metadata=await sharp(result.sticker,{animated:true}).metadata();
  assert.ok(metadata.pages>15);assert.equal(metadata.hasAlpha,true);
  const duration=(metadata.delay||[]).reduce((a,b)=>a+b,0);
  assert.ok(duration>=2800&&duration<=3200,'trecho visual de três segundos: '+duration);
  const soundDuration=await audioHandler.getDuration(result.audio.buffer,'ogg');
  assert.ok(soundDuration>=2.5&&soundDuration<=3);
  assert.equal(result.duration,3);assert.ok(result.sticker.length<1_000_000);
});
test('Studio recusa arquivo disfarçado antes de qualquer conversão',async()=>{
  const fake=Buffer.from('not an actual media container').toString('base64');
  await assert.rejects(()=>renderStudio(parseStudioRequest({visual:fake,mode:'silent',soundSource:'none',rights:true})),/Formato visual/);
});

test('texto independente respeita estilo e posição e rejeita valores desconhecidos', async()=>{
  for(const options of [{style:'<svg>'},{position:'left'}])assert.throws(()=>normalizeAppearance(options));
  const render=(position,style)=>renderStudio(parseStudioRequest({mode:'silent',soundSource:'none',rights:true,appearance:{text:'Olá & Tico',position,style}}));
  const top=await render('top','highlight'),bottom=await render('bottom','mint');
  async function contrast(sticker,lower){
    const source=sharp(sticker),{width,height}=await source.metadata();
    const h=Math.floor(height/2);
    return (await source.extract({left:0,top:lower?h:0,width,height:h}).png().toBuffer().then(b=>sharp(b).stats())).channels[0].max;
  }
  assert.ok(await contrast(top.sticker,false)>await contrast(top.sticker,true));
  assert.ok(await contrast(bottom.sticker,true)>await contrast(bottom.sticker,false));
});
test('GIF com áudio separado conserva intervalo e aceita cancelamento',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'studio-gif-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const gif=path.join(dir,'test.gif'),wav=path.join(dir,'test.wav');
  execFileSync(require('ffmpeg-static'),['-f','lavfi','-i','testsrc=size=100x100:rate=8:duration=2',gif],{stdio:'ignore'});
  execFileSync(require('ffmpeg-static'),['-f','lavfi','-i','sine=duration=3',wav],{stdio:'ignore'});
  const input=parseStudioRequest({mode:'sa',soundSource:'file',rights:true,visual:fs.readFileSync(gif,'base64'),audio:fs.readFileSync(wav,'base64'),interval:{start:0,end:1},audioInterval:{start:1,end:2}});
  const result=await renderStudio(input);
  assert.ok(result.animated&&result.audio.buffer.length);assert.equal(result.duration,1);
  await assert.rejects(renderStudio({...input,audioInterval:{start:0,end:2}}),/mesma duração/);
  await assert.rejects(renderStudio(input,{signal:AbortSignal.abort()}),{name:'AbortError'});
});
