'use strict';
const {communityGames}=require('../../services/tico-community-games');
const {GroupPanelError,validGroupId}=require('../../services/tico-group-panel-access');
const {sendNativeFlowMenu}=require('../../services/tico-messages/native-flow');
const {help,gameLines,privateLines,interactions,textCard,nativeCard}=require('./community-games-view');
const normalize=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/gu,'').toLowerCase();
const controls=['entrar','iniciar','placar','avancar','sair','cancelar'];
const codePattern=/^[a-f0-9]{8}$/iu;
function parseCommand(kind,caption,group){
 const parts=String(caption||'').trim().split(/\s+/u).slice(1);
 const first=normalize(parts[0]);
 if(!first)return {action:kind==='hub'?'status':group?'open':['stop','torneio','historia'].includes(kind)?'privateRound':'ajuda',...(!group&&['stop','torneio','historia'].includes(kind)?{contextual:true}:{})};
 if(first==='ajuda')return {action:'ajuda'};
 if(first==='status'||first==='criar'){
  if(kind==='hub'&&first==='criar')return {action:'ajuda'};
  parts.shift();const code=codePattern.test(parts[0]||'')?parts.shift().toLowerCase():undefined;
  if(parts.length||first==='criar'&&code)return {action:'invalid'};
  if(first==='status'&&!group&&['stop','torneio','historia'].includes(kind))return {action:'privateRound',code,contextual:!code};
  return code?{action:first,code}:{action:first};
 }
 if(controls.includes(first)){
  parts.shift();
  const code=codePattern.test(parts[0]||'')?parts.shift().toLowerCase():undefined;
  const round=first==='avancar'&&code?parts.shift():undefined;
  if(first==='cancelar'&&(!parts.length||!code&&normalize(parts[0])==='confirmar'&&parts.length===1)){
   // A confirmação inclui o código para não cancelar uma partida sucessora.
   return code?{action:'confirmCancel',code}:{action:'confirmCancel'};
  }
  if((first==='cancelar'&&(!code||parts.join(' ')!=='confirmar'))||(first!=='cancelar'&&parts.length)||(first==='avancar'&&code&&!/^\d+$/.test(round||'')))return {action:'invalid'};
  return {action:first,code,round,input:parts.join(' '),contextual:!code};
 }
 if(kind==='hub')return {action:'ajuda'};
 if(first==='responder')parts.shift();
 const code=codePattern.test(parts[0]||'')?parts.shift().toLowerCase():undefined;
 const round=code&&first==='responder'?parts.shift():undefined;
 return {action:'responder',code,round,input:parts.join(' '),contextual:!code||!round};
}
async function handleCommunityGame(sock,msg,jid,sender,kind,caption,P,{service=communityGames,modoInterface='texto',sendMenu=sendNativeFlowMenu}={}){
 const group=validGroupId(jid)?jid:null;
 const parsed=parseCommand(kind,caption,group);
 const reply=(lines,board,title=kind)=>sock.sendMessage(jid,{text:textCard(title,lines,board)},{quoted:msg});
 if(parsed.action==='ajuda')return reply(help(kind,P));
 if(parsed.action==='invalid')return reply(['Formato inválido. Use '+P+'jogo para consultar as ações da partida.']);
 if(!group&&(!['responder','privateRound'].includes(parsed.action)||!['stop','torneio','historia'].includes(kind)))return reply(['Crie e consulte partidas em um grupo.']);
 try{
  const result=await service.execute({sock,group,actor:sender,kind,...parsed,requestId:msg.key?.id,eventTime:msg.messageTimestamp});
  const g=result.game,privateRound=result.privateRound;
  const lines=privateRound?privateLines(privateRound,P):group?gameLines(kind,result,P,parsed.action):[result.message||'Resposta registrada.','A rodada avança automaticamente. Consulte o grupo.'];
  const board=group&&g&&(kind==='hub'||g.kind===kind)&&!['placar','confirmCancel'].includes(parsed.action)?g.board:null;
  const title=privateRound?.kind||(g&&(kind==='hub'||g.kind===kind)?g.kind:kind);
  if(modoInterface==='interativo'){
   const native=nativeCard(title,lines,board,interactions(kind,result,parsed.action));
   if(native){
    const sent=await sendMenu(sock,jid,native).catch(error=>{console.warn('[Jogos comunitários] Native Flow indisponível:',error?.name||'Erro');return false;});
    if(sent)return;
   }
  }
  return reply(lines,board,title);
 }catch(e){
  if(!(e instanceof GroupPanelError))console.warn('[Jogos comunitários]',e?.name||'Erro');
  const message=e instanceof GroupPanelError?e.message:'Não foi possível consultar a partida. Tente novamente.';
  return reply([message.replaceAll('{prefixo}',P)]);
 }
}
module.exports={handleCommunityGame,gameLines,help,parseCommand};
