'use strict';

const pino = require('pino');
const { downloadWhatsappMedia, MediaInputError } = require('../../services/tico-media/whatsapp-media');
const { isViewOnceMessage } = require('../midia/figurinha');
const { formatarCartaoTico } = require('../../utils/mensagens');
const { createStickerGallery, stickerName, LIMITS, deliverGallerySticker } = require('../../services/tico-media/sticker-gallery');
const { getCachedSoundStickerForQuote, detectSoundAudioFormat } = require('../../services/tico-media/sound-sticker');
const { unwrapMessageContent } = require('../../utils/messaging/message-content');
const { GroupPanelError } = require('../../services/tico-group-panel-access');
const { isAdmin } = require('../grupo/helpers');
const { getAlternateSenderJids } = require('../../utils/identity');
const gallery=createStickerGallery();
const silencioso=pino({level:'silent'});

function getFigurinhaCitada(content,jid){
  const ctx=content?.extendedTextMessage?.contextInfo,quoted=ctx?.quotedMessage;
  if(!quoted||isViewOnceMessage(quoted)||(ctx.remoteJid&&ctx.remoteJid!==jid))return null;
  const stk=unwrapMessageContent(quoted)?.stickerMessage;
  if(!stk||!ctx.stanzaId)return null;
  return {key:{remoteJid:jid,id:ctx.stanzaId,fromMe:Boolean(ctx.fromMe),participant:ctx.participant},message:{stickerMessage:stk}};
}
async function soGrupo(sock,msg,jid){
  if(jid.endsWith('@g.us'))return true;
  await sock.sendMessage(jid,{text:'❌ Os pacotes de figurinhas funcionam apenas em grupos.'},{quoted:msg});return false;
}
async function groupAdmin(sock,msg,jid,senderJid,action){
  if(await isAdmin(sock,jid,senderJid,getAlternateSenderJids(msg)))return true;
  await sock.sendMessage(jid,{text:'❌ Apenas admins podem '+action+' figurinhas no pacote do grupo.'},{quoted:msg});return false;
}
async function handleFigSalvar(sock,msg,content,jid,senderJid,args,P){
  if(!await soGrupo(sock,msg,jid)||!await groupAdmin(sock,msg,jid,senderJid,'salvar'))return;
  const [raw,rawCategory,...extras]=String(args||'').trim().split(/\s+/u),nome=stickerName(raw),categoria=rawCategory?stickerName(rawCategory):null;
  if(!nome||(rawCategory&&!categoria)||extras.length){
    await sock.sendMessage(jid,{text:'⚠️ Responda a uma figurinha com *'+P+'figsalvar <nome> [categoria]*\n_Nome e categoria: letras, números, _ ou -, até 20 caracteres._'},{quoted:msg});return;
  }
  const cited=getFigurinhaCitada(content,jid);
  if(!cited){await sock.sendMessage(jid,{text:'⚠️ Você precisa *responder a uma figurinha* com este comando.'},{quoted:msg});return;}
  try{
    const context={logger:silencioso,reuploadRequest:sock.updateMediaMessage};
    const buffer=await downloadWhatsappMedia(cited,{media:cited.message.stickerMessage,maxBytes:1_000_000,context});
    const info=content.extendedTextMessage.contextInfo,cached=getCachedSoundStickerForQuote(jid,info);
    // A referência de áudio só pode ser recuperada da conversa atual.
    const localCache=cached?.key?.remoteJid===jid?cached:null;
    const audioMessage=localCache?.audioMessage||cited.message.stickerMessage.audioMessage;
    let audio=null,duration=0;
    if(audioMessage){
      audio=await downloadWhatsappMedia({key:localCache?.key||cited.key,message:{audioMessage}},{media:audioMessage,maxBytes:LIMITS.audio,context});
      const mime=detectSoundAudioFormat(audio);
      if(!mime)throw new MediaInputError('Não consegui recuperar o áudio da figurinha.');
      const metadata=await require('../midia/audio-sticker').inspectUploadedMedia(audio,mime==='audio/mp4'?'mp4':'ogg');
      if(!metadata.hasAudio||metadata.duration>25.25)throw new MediaInputError('Áudio da figurinha inválido ou muito longo.');
      duration=metadata.duration;
    }
    const result=await gallery.save({scope:jid,name:nome,category:categoria,sticker:buffer,audio,duration,owner:senderJid,replace:true});
    await sock.sendMessage(jid,{text:'✅ Figurinha *'+nome+'* '+(result.updated?'atualizada':'salva')+' no pacote do grupo!'+(audio?' 🔊 Áudio preservado.':'')+'\nUse *'+P+'figenviar '+nome+'*.'},{quoted:msg});
  }catch(error){
    await sock.sendMessage(jid,{text:'❌ '+(error instanceof GroupPanelError||error instanceof MediaInputError?error.message:'Não consegui salvar a figurinha. Tente novamente.')},{quoted:msg});
  }
}
async function handleFigLista(sock,msg,jid,P,args=''){
  if(!await soGrupo(sock,msg,jid))return;
  const termo=args.trim().toLowerCase();
  if(termo&&!stickerName(termo)){await sock.sendMessage(jid,{text:'Use até 20 letras, números, _ ou - para buscar.'},{quoted:msg});return;}
  const items=await gallery.listScope(jid,{q:termo},null,{legacy:true});
  const linhas=items.length?items.map(item=>'• '+item.nome+(item.categoria?' · '+item.categoria:'')+(item.audioMime?' 🔊':'')):
    [termo?'Nenhuma figurinha encontrada.':'O grupo ainda não tem figurinhas salvas.'];
  linhas.push('',P+'figlista [termo]',P+'figenviar <nome>');
  await sock.sendMessage(jid,{text:formatarCartaoTico('🎴 FIGURINHAS DO GRUPO',linhas)},{quoted:msg});
}
async function handleFigEnviar(sock,msg,jid,args,P){
  if(!await soGrupo(sock,msg,jid))return;
  const nome=stickerName(String(args||'').split(/\s+/u)[0]);
  if(!nome){await sock.sendMessage(jid,{text:'⚠️ Use *'+P+'figenviar <nome>*. Veja os nomes com *'+P+'figlista*.'},{quoted:msg});return;}
  const item=await gallery.getNamed(jid,nome);
  if(!item){await sock.sendMessage(jid,{text:'❌ Não existe a figurinha *'+nome+'*. Veja *'+P+'figlista*.'},{quoted:msg});return;}
  const sent=await deliverGallerySticker(sock,jid,item,msg);
  if(sent?.key?.id)try{await gallery.recordUse(item);}catch{}
}
async function handleFigRemover(sock,msg,jid,senderJid,args,P){
  if(!await soGrupo(sock,msg,jid)||!await groupAdmin(sock,msg,jid,senderJid,'remover'))return;
  const nome=stickerName(String(args||'').split(/\s+/u)[0]);
  if(!nome){await sock.sendMessage(jid,{text:'⚠️ Use *'+P+'figremover <nome>*.'},{quoted:msg});return;}
  const deleted=await gallery.removeNamed(jid,nome);
  await sock.sendMessage(jid,{text:deleted?'🗑️ Figurinha *'+nome+'* removida.':'❌ Não existe a figurinha *'+nome+'*.'},{quoted:msg});
}
module.exports={handleFigSalvar,handleFigLista,handleFigEnviar,handleFigRemover};
