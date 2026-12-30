'use strict';
const sharp = require('sharp');
const { MediaInputError } = require('./whatsapp-media');
const { STUDIO_MODES, normalizeAppearance, resolveStickerInterval } = require('./sticker-edit-policy');
const { VIDEO_INPUT_MAX_SECONDS, VIDEO_STICKER_MAX_BYTES } = require('./video-policy');
const { convertImageToSticker, isSupportedRasterImage, isAnimatedWebp } = require('./stickers');
const { removerFundoComIA, removerFundoCorSolida } = require('./background-removal');

const STUDIO_VISUAL_LIMIT = 8 * 1024 * 1024;
const STUDIO_AUDIO_LIMIT = 5 * 1024 * 1024;
const STUDIO_PREVIEW_TTL_MS = 5 * 60_000;

function decodeUpload(value, limit) {
  if(value == null)return null;
  if(typeof value!=='string'||value.length>Math.ceil(limit/3)*4||!value.length||value.length%4!==0||!/^[A-Za-z0-9+/]+={0,2}$/u.test(value))
    throw new MediaInputError('Arquivo inválido ou acima do limite.');
  const buffer=Buffer.from(value,'base64');
  if(!buffer.length||buffer.length>limit||buffer.toString('base64')!==value)throw new MediaInputError('Arquivo inválido ou acima do limite.');
  return buffer;
}
function mediaFormat(buffer) {
  if(!Buffer.isBuffer(buffer)||buffer.length<12)return null;
  if(isSupportedRasterImage(buffer)) {
    if(buffer[0]===0xff)return 'jpeg';
    if(buffer[0]===0x89)return 'png';
    if(buffer.toString('ascii',0,3)==='GIF')return 'gif';
    return 'webp';
  }
  if(buffer.toString('ascii',4,8)==='ftyp')return 'mp4';
  if(buffer[0]===0x1a&&buffer[1]===0x45&&buffer[2]===0xdf&&buffer[3]===0xa3)return 'webm';
  if(buffer.toString('ascii',0,4)==='OggS')return 'ogg';
  if(buffer.toString('ascii',0,4)==='RIFF'&&buffer.toString('ascii',8,12)==='WAVE')return 'wav';
  if(buffer.toString('ascii',0,3)==='ID3'||(buffer[0]===0xff&&(buffer[1]&0xe0)===0xe0))return 'mp3';
  return null;
}
function parseInterval(value) {
  if(value==null)return null;
  if(typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!['start','end'].includes(k))||typeof value.start!=='number'||
      !Number.isFinite(value.start)||value.start<0||(value.end!=null&&(typeof value.end!=='number'||!Number.isFinite(value.end))))throw new MediaInputError('Trecho inválido.');
  return {start:value.start,end:value.end??null};
}
function parseStudioRequest(body) {
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!['visual','audio','mode','soundSource','interval','audioInterval','appearance','rights'].includes(k))||body.rights!==true)
    throw new MediaInputError('Confirme que tem autorização para usar os arquivos enviados.');
  const mode=body.mode, soundSource=body.soundSource;
  if(!Object.hasOwn(STUDIO_MODES,mode)||!['none','video','file'].includes(soundSource)||(mode==='silent')!==(soundSource==='none'))throw new MediaInputError('Selecione um modo de figurinha e uma fonte de áudio compatível.');
  const appearance=normalizeAppearance(body.appearance??{});
  const visual=decodeUpload(body.visual,STUDIO_VISUAL_LIMIT),audio=decodeUpload(body.audio,STUDIO_AUDIO_LIMIT);
  if((soundSource==='file')!==Boolean(audio))throw new MediaInputError('Selecione o arquivo de áudio.');
  if(soundSource!=='file'&&body.audioInterval!=null)throw new MediaInputError('Selecione um arquivo para recortar o áudio separado.');
  if(!visual&&!appearance.text)throw new MediaInputError('Escolha uma imagem, um vídeo ou escreva um texto.');
  return {mode,soundSource,appearance,visual,audio,interval:parseInterval(body.interval),audioInterval:parseInterval(body.audioInterval)};
}
async function readVisual(buffer, inspect, signal) {
  if(!buffer)return {animated:false,format:null};
  const format=mediaFormat(buffer);
  if(!format||!['jpeg','png','gif','webp','mp4','webm'].includes(format))throw new MediaInputError('Formato visual não suportado. Envie JPEG, PNG, GIF, WebP, MP4 ou WebM.');
  if(isSupportedRasterImage(buffer)) {
    try {
      const metadata=await sharp(buffer,{limitInputPixels:16_000_000}).metadata();
      if(!metadata.width||!metadata.height||metadata.width*metadata.height>16_000_000||metadata.pages>300)throw new Error('limits');
      if(format==='webp'&&isAnimatedWebp(buffer))throw new MediaInputError('Para editar uma animação, envie o vídeo original ou um GIF.');
      if(format!=='gif'||!metadata.pages||metadata.pages===1)return {format,animated:false};
    } catch(error) {if(error instanceof MediaInputError)throw error;throw new MediaInputError('Imagem inválida ou acima do limite de resolução.');}
  }
  const info=await inspect(buffer,format,{signal});
  if(!info.hasVideo)throw new MediaInputError('O arquivo não possui uma faixa de vídeo.');
  return {...info,format,animated:true};
}
async function renderStudio(input, dependencies={}) {
  const {signal}=dependencies;signal?.throwIfAborted();
  const audioHandler=require('../../handlers/midia/audio-sticker');
  const inspect=dependencies.inspectUploadedMedia||audioHandler.inspectUploadedMedia;
  const toAudio=dependencies.toOpusAudio||audioHandler.toOpusAudio;
  const toVideo=dependencies.videoToStickerBuffer||require('../../handlers/midia/figurinha').videoToStickerBuffer;
  const toImage=dependencies.convertImageToSticker||convertImageToSticker;
  const ensureSize=dependencies.ensureSoundStickerSize||audioHandler.ensureSoundStickerSize;
  const mode=input.mode,max=STUDIO_MODES[mode];
  if(!max)throw new MediaInputError('Modo inválido.');
  const appearance=normalizeAppearance(input.appearance), visual=await readVisual(input.visual,inspect,signal);
  signal?.throwIfAborted();
  let sticker,audio=null,clip=null,audioClip=null;
  if(visual.animated){
    if(appearance.removeBackground)throw new MediaInputError('Remoção de fundo está disponível somente para imagens estáticas.');
    clip=resolveStickerInterval(visual.duration,max,input.interval);
    if(input.soundSource==='video'&&!visual.hasAudio)throw new MediaInputError('O vídeo não possui áudio. Selecione Sem áudio ou envie um arquivo separado.');
  }else if(input.interval&&!(visual.format==='gif'&&input.interval.start===0&&input.interval.end===null))throw new MediaInputError('O recorte de tempo só é usado com vídeo ou GIF.');
  if(input.soundSource==='video'&&!visual.animated)throw new MediaInputError('Selecione um vídeo com som ou um áudio separado.');
  let audioFormat=null;
  if(input.soundSource==='file'){
    audioFormat=mediaFormat(input.audio);
    if(!['ogg','wav','mp3','mp4','webm'].includes(audioFormat))throw new MediaInputError('Formato de áudio não suportado.');
    const info=await inspect(input.audio,audioFormat,{signal});
    if(!info.hasAudio)throw new MediaInputError('O arquivo não contém áudio.');
    const start=input.audioInterval?.start??0;
    const interval=input.audioInterval??(clip?{start,end:start+clip.duration}:null);
    audioClip=resolveStickerInterval(info.duration,max,interval);
    if(clip&&Math.abs(clip.duration-audioClip.duration)>.15)throw new MediaInputError('O trecho de áudio deve ter a mesma duração do trecho de vídeo.');
  }
  if(visual.animated){
    sticker=await toVideo(input.visual,visual.format,visual.duration,max,null,{
      interval:clip,preserveSpeed:true,compressionProfile:max===25?'long25':max>10?'long':'standard',
      appearance,strictUpload:true,signal,
    });
  }else{
    let source=input.visual;
    if(!source)source=await sharp({create:{width:512,height:512,channels:4,background:'#17231d'}}).png().toBuffer();
    signal?.throwIfAborted();
    if(appearance.removeBackground&&input.visual){
      try {source=await (dependencies.removeBackground||removerFundoComIA)(source,{timeout:60000});}
      catch {const solid=await (dependencies.removeSolidBackground||removerFundoCorSolida)(source).catch(()=>null);if(!solid)throw new MediaInputError('Não foi possível remover o fundo deste arquivo. Tente outra foto.');source=solid;}
    }
    signal?.throwIfAborted();
    sticker=await toImage(source,{appearance});
  }
  signal?.throwIfAborted();
  if(!Buffer.isBuffer(sticker)||sticker.length<100)throw new MediaInputError('Não consegui gerar a figurinha. Tente outra mídia.');
  // Reserva para o EXIF central adicionado no transporte.
  sticker=await ensureSize(sticker, VIDEO_STICKER_MAX_BYTES - 1024);
  if(sticker.length>VIDEO_STICKER_MAX_BYTES-1024)throw new MediaInputError('A figurinha excedeu 1 MB.');
  if(input.soundSource==='video')audio=await toAudio(input.visual,visual.format,clip.duration,1,{start:clip.start,strictUpload:true,signal});
  if(input.soundSource==='file')audio=await toAudio(input.audio,audioFormat,audioClip.duration,1,{start:audioClip.start,strictUpload:true,signal});
  signal?.throwIfAborted();
  return {sticker,audio,animated:visual.animated,duration:clip?.duration??audioClip?.duration??0,mode};
}
module.exports={STUDIO_VISUAL_LIMIT,STUDIO_AUDIO_LIMIT,STUDIO_PREVIEW_TTL_MS,STUDIO_MODES,decodeUpload,mediaFormat,parseStudioRequest,renderStudio};
