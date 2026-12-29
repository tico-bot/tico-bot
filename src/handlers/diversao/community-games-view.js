'use strict';
const {GAMES,PRIMARY_COMMANDS}=require('../../config/tico-community-games');
const {formatarCartaoTicoOrnamentado,compactarCabecalhoCartaoTico}=require('../../services/tico-messages/formatting');
const commandName=kind=>PRIMARY_COMMANDS[kind]||'jogo';
const syntax=Object.freeze({stop:'animal | fruta | objeto',torneio:'B',historia:'2',cacapalavras:'RIO A1 A3',sudoku:'B3 4'});
const statusText=Object.freeze({lobby:'Aguardando participantes',playing:'Em andamento',finished:'Concluída',cancelled:'Cancelada',expired:'Expirada'});
const active=g=>g&&['lobby','playing'].includes(g.status);
const codeFence=String.fromCharCode(96).repeat(3);
const boardText=board=>board?'\n\n'+codeFence+'\n'+board+'\n'+codeFence:'';
const titleFor=kind=>'🎮 '+(GAMES[kind]?.title||'Jogos em comunidade').toUpperCase();
function clock(seconds){
 const time=Math.max(0,Number(seconds)||0);
 return Math.floor(time/60)+'min '+String(time%60).padStart(2,'0')+'s';
}
function help(kind,P){
 const actions=['entrar','iniciar','placar','avançar','sair','cancelar'].map(action=>P+'jogo '+action);
 if(kind==='hub')return ['Escolha um jogo:',...Object.keys(GAMES).map(k=>P+commandName(k)+' · '+GAMES[k].title),'',...actions,'Pontos recreativos, sem Prata.'];
 const c=P+commandName(kind);
 return [c+' · abrir ou consultar',c+' '+syntax[kind]+(['stop','torneio'].includes(kind)?' (privado)':''),'',...actions,'Pontos recreativos, sem Prata.'];
}
function rankLines(g,max=10){return g.rank?.slice(0,max).map(x=>x.rank+'º · '+x.name+' · '+x.points+' pts')||[];}
function gameLines(kind,result,P,action){
 const g=result.game,lines=result.message?[result.message,'']:[];
 if(!g)return [...lines,'Nenhuma partida ativa.',...help(kind,P)];
 if(kind!=='hub'&&g.kind!==kind)return [...lines,'Partida do grupo: '+GAMES[g.kind].title,'Use '+P+commandName(g.kind)+' para consultar.'];
 const c=P+commandName(g.kind),j=P+'jogo';
 lines.push('*'+statusText[g.status]+'*', '👥 '+g.count+' participantes · '+g.round+'/'+g.total+' rodadas');
 if(active(g))lines.push('⏱ '+clock(g.remaining));
 if(action==='status'||g.legacyRound)lines.push('Código: '+g.code);
 if(action==='confirmCancel')return [...lines,'A ação encerra a partida para todos.',j+' cancelar '+g.code+' confirmar'];
 if(action==='placar')return [...lines,'','🏆 *CLASSIFICAÇÃO*',...(rankLines(g).length?rankLines(g):['Sem participantes.'])];
 if(g.results?.length)lines.push('',g.results.at(-1));
 if(g.status==='lobby')lines.push('','*PARTICIPAR*',j+' entrar · '+j+' iniciar',j+' sair · '+j+' placar',j+' cancelar');
 if(g.status==='playing'){
  if(['stop','torneio','historia'].includes(g.kind))lines.push('📝 '+g.answeredCount+'/'+g.count+' respostas');
  lines.push('','*RODADA '+g.round+'*',...g.lines,'');
  if(!g.autoAdvancePending){
   if(['stop','torneio'].includes(g.kind))lines.push('Abra '+c+' no privado para responder.');
   lines.push(g.legacyRound?c+' responder '+g.code+' '+g.round+' '+syntax[g.kind]:c+' '+syntax[g.kind]);
  }
  lines.push(g.autoAdvancePending?'⏳ Encerrando a rodada automaticamente...':(['stop','torneio','historia'].includes(g.kind)?'Avanço automático após todas as respostas ou o prazo.':'Encerramento automático ao resolver ou terminar o prazo.'));
  if(g.autoAdvancePending||g.legacyRound)lines.push('Alternativa: '+(g.legacyRound?c+' avançar '+g.code+' '+g.round:j+' avançar'));
  if(g.rank?.length)lines.push('','*PLACAR PARCIAL*',...rankLines(g,3),j+' placar');
  lines.push(j+' sair · '+j+' cancelar');
 }
 if(!active(g)){
  if(g.rank?.length)lines.push('','🏆 *CLASSIFICAÇÃO FINAL*',...rankLines(g));
  lines.push('',c+' · nova partida',j+' · outros jogos');
 }
 return lines;
}
function privateLines(round,P){
 const c=P+commandName(round.kind);
 return ['*Rodada '+round.round+'/'+round.total+'*','⏱ '+clock(round.remaining),'',...round.lines,'',round.answered?'✅ Sua resposta já foi registrada. Aguarde a próxima rodada.':c+' '+syntax[round.kind],...(round.answered?[]:['Se estiver em mais de uma partida: '+c+' responder '+round.code+' '+round.round+' '+syntax[round.kind]])];
}
const control=(action,code,label)=>({label,id:'tico:community:'+action+':'+code});
const open=kind=>({label:GAMES[kind].title,id:'tico:community:open:'+commandName(kind)});
const vote=(kind,g,choice)=>({label:choice,id:'tico:community:'+commandName(kind)+':'+g.code+':'+g.round+':'+choice.toLowerCase()});
const optionsList=(title,buttons)=>({buttonTitle:'Escolher',sections:[{title,rows:buttons.map(b=>({id:b.id,title:b.label}))}]});
function interactions(kind,result,action){
 const privateRound=result.privateRound,g=result.game;
 if(privateRound){
  if(privateRound.answered||!['torneio','historia'].includes(privateRound.kind))return null;
  const choices=privateRound.kind==='torneio'?['A','B','C','D']:['1','2','3'];
  return {list:optionsList('Respostas',choices.map(choice=>vote(privateRound.kind,privateRound,choice)))};
 }
 if(!g)return kind==='hub'?{list:optionsList('Jogos',Object.keys(GAMES).map(open))}:null;
 if(kind!=='hub'&&g.kind!==kind)return null;
 if(action==='confirmCancel')return {buttons:[control('confirmar',g.code,'Confirmar'),control('status',g.code,'Voltar')]};
 if(action==='placar')return {buttons:[control('placar',g.code,'Atualizar'),control('status',g.code,'Voltar')]};
 if(!active(g))return {list:optionsList('Nova partida',Object.keys(GAMES).map(open))};
 if(g.status==='lobby')return {buttons:[control('entrar',g.code,'Entrar'),control('iniciar',g.code,'Iniciar'),control('placar',g.code,'Placar'),control('sair',g.code,'Sair'),control('cancelar',g.code,'Cancelar')]};
 const controls=[control('placar',g.code,'Placar'),control('sair',g.code,'Sair'),control('cancelar',g.code,'Cancelar')];
 if(g.autoAdvancePending||g.legacyRound)controls.push({label:'Avançar rodada',id:'tico:community:avancar:'+g.code+':'+g.round});
 if(g.kind==='historia'&&!g.autoAdvancePending){
  const choices=['1','2','3'].map(choice=>vote(g.kind,g,choice));
  return {list:{buttonTitle:'Escolher ação',sections:[{title:'Votar',rows:choices.map(b=>({id:b.id,title:'Opção '+b.label}))},{title:'Partida',rows:controls.map(b=>({id:b.id,title:b.label}))}]}};
 }
 return {list:optionsList('Partida',controls)};
}
function textCard(kind,lines,board){return compactarCabecalhoCartaoTico(formatarCartaoTicoOrnamentado(titleFor(kind),lines))+boardText(board);}
function nativeCard(kind,lines,board,actions){
 if(!actions)return null;
 // Never let the Native Flow limit truncate a board or the textual fallback.
 const bodyText=lines.join('\n')+boardText(board);
 if(bodyText.length>1000)return null;
 return {title:titleFor(kind),bodyText,footer:'Tico · Jogos em comunidade',...actions};
}
module.exports={help,gameLines,privateLines,interactions,textCard,nativeCard};
