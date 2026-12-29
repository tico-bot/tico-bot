'use strict';
const {randomInt}=require('node:crypto');
const {normalizar}=require('../handlers/diversao/quiz.options');
const {STOP_WORDS,WORD_SETS,STORY,GAMES}=require('../config/tico-community-games');
const {fail}=require('./tico-scheduler/agenda-access');
const shuffle=items=>{const a=[...items];for(let i=a.length-1;i>0;i--){const j=randomInt(i+1);[a[i],a[j]]=[a[j],a[i]];}return a;};
const word=v=>{const value=normalizar(v);return /^[a-z]+$/u.test(value)?value:'';};
const DIRECTIONS=[[0,1],[1,0],[1,1],[-1,1],[0,-1],[-1,0],[-1,-1],[1,-1]];
function makeWordSearch(){
 const targets=shuffle(WORD_SETS)[0],size=9,grid=Array.from({length:size},()=>Array(size).fill(''));
 for(const target of targets){
  const choices=[];
  for(let r=0;r<size;r++)for(let c=0;c<size;c++)for(const [dr,dc] of DIRECTIONS){
   const cells=[...target].map((ch,i)=>[r+i*dr,c+i*dc,ch]);
   if(cells.every(([y,x,ch])=>grid[y]?.[x]!==undefined&&(!grid[y][x]||grid[y][x]===ch)))choices.push(cells);
  }
  if(!choices.length)throw Error('word grid generation failed');
  for(const [r,c,ch] of choices[randomInt(choices.length)])grid[r][c]=ch;
 }
 return {targets:[...targets],grid:grid.map(row=>row.map(ch=>ch||String.fromCharCode(65+randomInt(26))).join('')),found:[]};
}
function matchWord(puzzle,input){
 const short=String(input).trim().match(/^([a-zA-ZÀ-ÿ]+)\s+([A-I])([1-9])\s+([A-I])([1-9])$/iu);
 const expanded=short?[short[1],short[2].toUpperCase().charCodeAt(0)-64,short[3],short[4].toUpperCase().charCodeAt(0)-64,short[5]].join(' '):String(input).trim();
 const m=expanded.match(/^([a-zA-ZÀ-ÿ]+)\s+([1-9])\s+([1-9])\s+([1-9])\s+([1-9])$/u);
 if(!m)fail(400,'Use PALAVRA A1 A3 (linha e coluna inicial e final).');
 const target=word(m[1]).toUpperCase(),[r,c,y,x]=m.slice(2).map(n=>Number(n)-1);
 if(!puzzle.targets.includes(target)||puzzle.found.includes(target))fail(409,'Palavra indisponível ou já encontrada.');
 const dr=Math.sign(y-r),dc=Math.sign(x-c),dist=Math.max(Math.abs(y-r),Math.abs(x-c));
 if((r!==y&&c!==x&&Math.abs(y-r)!==Math.abs(x-c))||dist+1!==target.length)return null;
 const actual=Array.from({length:dist+1},(_,i)=>puzzle.grid[r+i*dr]?.[c+i*dc]||'').join('');
 return actual===target?target:null;
}
function makeSudoku(){
 // A known unique logical puzzle; digit permutation preserves uniqueness.
 const rows=['530070000','600195000','098000060','800060003','400803001','700020006','060000280','000419005','000080079'];
 const solved=['534678912','672195348','198342567','859761423','426853791','713924856','961537284','287419635','345286179'];
 const digits=['0',...shuffle(['1','2','3','4','5','6','7','8','9'])],permute=r=>[...r].map(n=>digits[Number(n)]).join('');
 return {board:rows.map(permute),solution:solved.map(permute)};
}
function placeSudoku(p,input){
 const short=String(input).trim().match(/^([A-I])([1-9])\s+([1-9])$/iu);
 const expanded=short?[short[1].toUpperCase().charCodeAt(0)-64,short[2],short[3]].join(' '):String(input).trim();
 const m=expanded.match(/^([1-9])\s+([1-9])\s+([1-9])$/u);
 if(!m)fail(400,'Use B3 4 (célula e número de 1 a 9).');
 const [r,c,v]=m.slice(1).map(Number),row=p.board[r-1];
 if(row[c-1]!=='0')fail(409,'Esta célula já está preenchida.');
 if(p.solution[r-1][c-1]!==String(v))return false;
 p.board[r-1]=row.slice(0,c-1)+v+row.slice(c);return true;
}
function quizRounds(){
 const {BANCO_COMPLETO_QUIZ,respostaCorresponde}=require('../handlers/diversao/quiz');
 const {gerarOpcoesQuiz}=require('../handlers/diversao/quiz.options');
 const rounds=[],seen=new Set();
 // Always use the existing official question bank and distractor generator.
 for(const q of shuffle(BANCO_COMPLETO_QUIZ)){
  if(!q?.p||!q?.r||seen.has(q.p)||String(q.p).length>230)continue;
  try{
   const o=gerarOpcoesQuiz(q,BANCO_COMPLETO_QUIZ.filter(x=>x.d===q.d),BANCO_COMPLETO_QUIZ,(answer,correct)=>respostaCorresponde(answer,correct));
   if(o.opcoes.some(x=>x.texto.length>80))continue;
   rounds.push({question:q.p,options:o.opcoes.map(x=>x.texto),correct:o.respostaCorreta});seen.add(q.p);
   if(rounds.length===GAMES.torneio.rounds)return rounds;
  }catch{/* some existing questions cannot produce four distinct alternatives */}
 }
 fail(503,'Banco de perguntas temporariamente indisponível.');
}
function makeRounds(kind){
 if(kind==='stop')return shuffle(Object.keys(STOP_WORDS)).slice(0,3).map(letter=>({letter}));
 if(kind==='cacapalavras')return [makeWordSearch()];
 if(kind==='sudoku')return [makeSudoku()];
 if(kind==='historia')return STORY.map(x=>({...x}));
 if(kind==='torneio')return quizRounds();
 fail(400,'Jogo inválido.');
}
function stopAnswer(letter,input){
 const parts=String(input).split('|').map(v=>word(v));
 if(parts.length!==3||parts.some(x=>!x))fail(400,'Use animal | fruta | objeto.');
 if(parts.some((v,i)=>!STOP_WORDS[letter][i].includes(v)))fail(400,'Uma ou mais palavras não estão no vocabulário desta rodada.');
 return parts;
}
function evaluateRound(state){
 const round=state.rounds[state.index],players=state.players.filter(p=>!p.left);
 if(state.kind==='stop'){
  for(const p of players){
   if(!Array.isArray(p.answer))continue;
   p.points+=p.answer.reduce((sum,v,i)=>sum+(players.some(other=>other!==p&&other.answer?.[i]===v)?5:10),0);
  }
  return 'Palavras únicas: 10 pontos; repetidas: 5 pontos.';
 }
 if(state.kind==='torneio'){
  for(const p of players)if(p.answer===round.correct)p.points+=10;
  return 'Resposta correta: '+round.correct+' — '+round.options['ABCD'.indexOf(round.correct)];
 }
 if(state.kind==='historia'){
  const counts=round.options.map((_,i)=>players.filter(p=>p.answer===i).length);
  const max=Math.max(...counts);if(!max)return 'Sem votos: a história termina sem decisão.';
  const tied=counts.map((v,i)=>v===max?i:-1).filter(i=>i>=0);
  const selected=tied[randomInt(tied.length)];
  return round.outcomes[selected]+ ' ('+counts[selected]+' votos'+(tied.length>1?'; desempate sorteado':'')+')';
 }
 return state.kind==='sudoku'?(round.board.every(r=>!r.includes('0'))?'Sudoku concluído!':'Tempo encerrado.'):(round.found.length===round.targets.length?'Todas as palavras encontradas!':'Tempo encerrado.');
}
function publicRound(state){
 const round=state.rounds[state.index];
 if(!round)return [];
 if(state.kind==='stop')return ['Letra: *'+round.letter+'*','Categorias: animal | fruta | objeto','Respostas do vocabulário; 10 pontos únicas, 5 repetidas.'];
 if(state.kind==='torneio')return [round.question,...round.options.map((v,i)=>'ABCD'[i]+') '+v)];
 if(state.kind==='historia')return [round.scene,...round.options.map((v,i)=>(i+1)+') '+v)];
 if(state.kind==='cacapalavras')return ['Palavras: '+round.targets.filter(x=>!round.found.includes(x)).join(' · '),'Encontradas: '+round.found.length+'/'+round.targets.length,...(round.found.length?['✓ '+round.found.join(' · ')]:[])];
 return ['Preencha as células vazias (·).'];
}
function publicBoard(state){
 const r=state.rounds[state.index];if(!r||!['sudoku','cacapalavras'].includes(state.kind))return null;
 const rows=state.kind==='sudoku'?r.board:r.grid;
 if(state.kind==='sudoku'){
  const grid=['   1 2 3 │4 5 6 │7 8 9'];
  rows.forEach((v,i)=>{
   const cells=[...v].map(c=>c==='0'?'·':c);
   grid.push(String.fromCharCode(65+i)+'  '+[cells.slice(0,3),cells.slice(3,6),cells.slice(6,9)].map(block=>block.join(' ')).join(' │'));
   if(i===2||i===5)grid.push('   ──────┼──────┼─────');
  });return grid.join('\n');
 }
 return ['   1 2 3 4 5 6 7 8 9',...rows.map((v,i)=>String.fromCharCode(65+i)+'  '+[...v].join(' '))].join('\n');
}
module.exports={makeRounds,makeWordSearch,matchWord,makeSudoku,placeSudoku,stopAnswer,evaluateRound,publicRound,publicBoard};
