'use strict';
const { VIDEO_INPUT_MAX_SECONDS, VIDEO_STICKER_MAX_SECONDS, VIDEO_SOUND_15_MAX_SECONDS, VIDEO_SOUND_LONG_MAX_SECONDS, VIDEO_SOUND_EXPERIMENTAL_MAX_SECONDS } = require('./video-policy');
const { MediaInputError } = require('./whatsapp-media');
const STUDIO_MODES = Object.freeze({silent:VIDEO_STICKER_MAX_SECONDS,sa:VIDEO_STICKER_MAX_SECONDS,sa15:VIDEO_SOUND_15_MAX_SECONDS,sa20:VIDEO_SOUND_LONG_MAX_SECONDS,sa25:VIDEO_SOUND_EXPERIMENTAL_MAX_SECONDS});
const MAX_TEXT = 100;
function parseClock(value) {
  const parts=String(value).trim().split(':');
  if (!parts.length || parts.length>3 || parts.some(p=>!/^\d+(?:[.,]\d{1,3})?$/u.test(p))) return NaN;
  const nums=parts.map(p=>Number(p.replace(',','.')));
  if(nums.some((n,i)=>!Number.isFinite(n)||n<0||(i>0&&n>=60)||(i<nums.length-1&&!Number.isInteger(n)))) return NaN;
  return nums.reduce((total,n)=>total*60+n,0);
}
function parseStickerInterval(args) {
  const value=String(args||'').trim();
  if(!value)return null;
  const parts=value.split(/\s*-\s*/u);
  if(parts.length!==2)throw new MediaInputError('Informe o trecho no formato 00:05-00:10 (início-fim).');
  const start=parseClock(parts[0]),end=parseClock(parts[1]);
  if(!Number.isFinite(start)||!Number.isFinite(end)||start<0||end-start<.25)throw new MediaInputError('Trecho inválido. O fim deve ser posterior ao início.');
  return {start,end};
}
function resolveStickerInterval(duration,maximum,interval) {
  if(!Number.isFinite(duration)||duration<=0||duration>VIDEO_INPUT_MAX_SECONDS+.25) throw new MediaInputError('Envie uma mídia de até '+VIDEO_INPUT_MAX_SECONDS+' segundos.');
  const start=interval==null?0:interval.start,end=interval==null||interval.end==null?Math.min(duration,start+maximum):interval.end;
  if(typeof start!=='number'||typeof end!=='number'||!Number.isFinite(start)||!Number.isFinite(end)||start<0||end>duration+.15||Math.min(end,duration)-start<.25||end-start>maximum+.001)throw new MediaInputError('Escolha um trecho válido de até '+maximum+' segundos dentro da mídia.');
  return {start,end:Math.min(end,duration),duration:Math.min(end,duration)-start};
}
function normalizeAppearance(raw={}) {
  if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).some(k=>!['fit','shape','border','text','removeBackground','position','style'].includes(k)))throw new MediaInputError('Configuração visual inválida.');
  const fit=raw.fit??'contain',shape=raw.shape??'square',text=raw.text??'';
  if(!['contain','cover','fill'].includes(fit)||!['square','circle'].includes(shape)||typeof text!=='string'||text.length>MAX_TEXT||(raw.border!==undefined&&typeof raw.border!=='boolean')||(raw.removeBackground!==undefined&&typeof raw.removeBackground!=='boolean'))throw new MediaInputError('Confira as opções de enquadramento e texto.');
  const position=raw.position??'bottom',style=raw.style??'outline';
  if(!['top','middle','bottom'].includes(position)||!['outline','highlight','mint'].includes(style))throw new MediaInputError('Escolha um estilo e uma posição de texto válidos.');
  return {fit,shape,position,style,text:text.replace(/[\u0000-\u001f\u007f]/gu,' ').trim(),border:raw.border===true,removeBackground:raw.removeBackground===true};
}
const STRICT_UPLOAD_ARGS=Object.freeze(['-protocol_whitelist','file,pipe','-format_whitelist','mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,gif,ogg,wav,mp3']);
module.exports={STRICT_UPLOAD_ARGS,STUDIO_MODES,MAX_TEXT,parseClock,parseStickerInterval,resolveStickerInterval,normalizeAppearance};
