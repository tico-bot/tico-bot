'use strict';
const {WAMessageStubType}=require('@whiskeysockets/baileys');
const {validGroupId}=require('../tico-group-panel-access');
const {communityBoard}=require('../tico-community-board');
function registerCommunityBoardEvents(sock,{board=communityBoard,logger=console}={}){
 if(!sock?.ev||typeof sock.ev.on!=='function')throw new TypeError('Socket indisponível.');
 if(sock.__ticoCommunityBoardEvents)return sock.__ticoCommunityBoardEvents;
 const safe=async fn=>{try{await fn();}catch(e){logger.warn('[Mural] Evento não processado:',e?.code||e?.name||'erro');}};
 const onReaction=async events=>{for(const e of events||[])await safe(()=>board.react(sock,e.key,e.reaction));};
 const onUpdate=async events=>{for(const e of events||[]){
   if(!validGroupId(e.key?.remoteJid)||!e.key?.id)continue;
   const u=e.update;
   if(u?.messageStubType===WAMessageStubType.REVOKE||u?.message?.editedMessage)await safe(()=>board.revoke(e.key.remoteJid,e.key.id));
 }};
 const onDelete=async event=>{
   if(event?.all&&validGroupId(event.jid))return safe(()=>board.removeHighlights(event.jid));
   for(const key of event?.keys||[])if(validGroupId(key?.remoteJid)&&key.id)await safe(()=>board.revoke(key.remoteJid,key.id));
 };
 const onGroupUpdate=async items=>{for(const item of items||[])if(validGroupId(item?.id)&&Number(item.ephemeralDuration||0)>0)await safe(()=>board.removeHighlights(item.id,{disable:true}));};
 const onChatUpdate=async items=>{for(const item of items||[])if(validGroupId(item?.id)&&Number(item.ephemeralExpiration||0)>0)await safe(()=>board.removeHighlights(item.id,{disable:true}));};
 const listeners={'messages.reaction':onReaction,'messages.update':onUpdate,'messages.delete':onDelete,'groups.update':onGroupUpdate,'chats.update':onChatUpdate};
 for(const [name,fn] of Object.entries(listeners))sock.ev.on(name,fn);
 const dispose=()=>{if(sock.__ticoCommunityBoardEvents!==dispose)return false;for(const [name,fn] of Object.entries(listeners))sock.ev.off?.(name,fn);delete sock.__ticoCommunityBoardEvents;return true;};
 sock.__ticoCommunityBoardEvents=dispose;return dispose;
}
module.exports={registerCommunityBoardEvents};
