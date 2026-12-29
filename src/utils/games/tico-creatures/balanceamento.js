'use strict';
// Simulação reprodutível do motor real, sem banco, socket ou saldos.
const {CATALOGO_ESPECIES}=require('../../../config/tico-creatures/catalogo');
const {obterTecnicasDaEspecie}=require('../../../config/tico-creatures/tecnicas');
const {prepararTecnicasDeCombate}=require('../../../config/tico-creatures/combate');
const {calcularAtributosDesenvolvidos,pontosDesenvolvimentoConquistados,xpTotalParaNivel}=require('./progressao');
const {calcularDano,calcularMultiplicadorAfinidade,resolverTurnoBatalha}=require('./combate-motor');
const {INSTRUMENTOS,CHANCES_BASE,calcularChanceCaptura,selecionarEspecieParaHabitat,HABITATS_REGULARES,MAX_TENTATIVAS}=require('./regras-encontros');
const {ITENS,ROTAS,LIMITE_ESTOQUE,LIMITE_COMPRA}=require('../../../config/tico-creatures/economia');
const {RECOMPENSA_XP_TREINO,MAX_RESGATES_TREINO_DIA,RECOMPENSA_XP_BATALHA,MAX_RESGATES_BATALHA_DIA,MAX_XP_EXPEDICAO,MAX_RESGATES_EXPEDICAO_DIA}=require('./recompensas');
const {LIMITES}=require('../../../config/tico-creatures/ligas');
const round=value=>Math.round(value*100)/100;
function build(species,level,creatureId){
 const allocated={vigor:0,attack:0,defense:0,agility:0};
 const keys=Object.keys(allocated);
 for(let i=0;i<pontosDesenvolvimentoConquistados(level);i++)allocated[keys[i%4]]++;
 const stats=calcularAtributosDesenvolvidos(species.baseStats,allocated,level);
 const ids=obterTecnicasDaEspecie(species.speciesId,level).map(x=>x.moveId);
 // Quatro espaços no máximo; escolhe básica, assinatura, controle, suporte.
 const slots=require('./equipa-tecnicas').calcularEspacosTecnica(level); const selected=(ids.length>slots?ids.filter(x=>x!=='tc_escudo_sereno'):ids).slice(0,slots);
 return {creatureId,speciesId:species.speciesId,nickname:species.name,level,affinity:species.affinity,stats,maxVigor:stats.vigor,vigor:stats.vigor,defeated:false,effects:[],techniques:prepararTecnicasDeCombate(selected).map(t=>({...t,cooldownRemaining:0}))};
}
function predicted(t,actor,enemy){
 if(!t.power)return 0;
 return calcularDano({power:t.power,attack:actor.stats.attack,defense:enemy.stats.defense,affinityMultiplier:t.affinity==='Neutra'?1:calcularMultiplicadorAfinidade(t.affinity,enemy.affinity)});
}
function choose(actor,enemy,policy){
 const available=actor.techniques.filter(x=>!x.cooldownRemaining);
 const offensive=available.filter(x=>x.power>0).sort((a,b)=>predicted(b,actor,enemy)-predicted(a,actor,enemy)||b.priority-a.priority||a.moveId.localeCompare(b.moveId));
 const strike=offensive[0];
 if(policy==='tactical'){
  const healing=available.filter(x=>x.category==='SUPPORT').sort((a,b)=>b.effectPower-a.effectPower)[0];
  const maxIncoming=Math.max(0,...enemy.techniques.filter(x=>!x.cooldownRemaining).map(t=>predicted(t,enemy,actor)));
  if(healing&&actor.vigor<actor.maxVigor*0.45&&Math.round(actor.maxVigor*healing.effectPower/100)>maxIncoming&&(!strike||predicted(strike,actor,enemy)<enemy.vigor))return healing.moveId;
 }
 return strike?.moveId||null;
}
function duel(a,b,level,seed,policy='tactical'){
 const left=build(a,level,'left'),right=build(b,level,'right');
 let state={battleId:'simulation',challengerKey:'left-player',opponentKey:'right-player',status:'WAITING_ACTIONS',turnNumber:1,randomSeed:String(seed),activeCreatureIds:{challenger:'left',opponent:'right'},challengerTeam:[left],opponentTeam:[right],missedTurns:{challenger:0,opponent:0}};
 for(let turn=1;turn<=200;turn++){
  const x=state.challengerTeam[0],y=state.opponentTeam[0];
  const l=choose(x,y,policy),r=choose(y,x,policy);
  const result=resolverTurnoBatalha(state,[{participantKey:'left-player',type:l?'MOVE':'GUARD',moveId:l},{participantKey:'right-player',type:r?'MOVE':'GUARD',moveId:r}]);
  for(const item of [...result.challengerTeam,...result.opponentTeam])if(!Number.isFinite(item.vigor)||item.vigor<0||item.vigor>item.maxVigor)throw Error('Vigor fora dos limites.');
  if(result.status==='FINISHED')return {outcome:result.outcome,turns:turn};
  state={...state,...result,turnNumber:turn+1};
 }
 throw Error('Batalha ultrapassou o limite de turnos.');
}
function simulate({levels=[1,25,100],seeds=8,policy='tactical'}={}){
 if(!Number.isSafeInteger(seeds)||seeds<1||seeds>32||!Array.isArray(levels)||levels.length>4||levels.some(n=>![1,10,25,40,100].includes(n)))throw Error('Parâmetros de simulação inválidos.');
 const reports=levels.map(level=>{
  const stats=Object.fromEntries(CATALOGO_ESPECIES.map(s=>[s.speciesId,{name:s.name,wins:0,draws:0,games:0}]));
  let games=0,draws=0,leftWins=0,maxTurns=0,sumTurns=0;
  for(const a of CATALOGO_ESPECIES)for(const b of CATALOGO_ESPECIES)if(a.speciesId!==b.speciesId)for(let seed=0;seed<seeds;seed++){
   const result=duel(a,b,level,'balance-'+level+'-'+seed,policy);games++;sumTurns+=result.turns;maxTurns=Math.max(maxTurns,result.turns);
   stats[a.speciesId].games++;stats[b.speciesId].games++;
   if(result.outcome==='DRAW'){draws++;stats[a.speciesId].draws++;stats[b.speciesId].draws++;}
   else if(result.outcome==='CHALLENGER_WIN'){leftWins++;stats[a.speciesId].wins++;}
   else if(result.outcome==='OPPONENT_WIN')stats[b.speciesId].wins++;else throw Error('Resultado inválido.');
  }
  const rates=Object.values(stats).map(s=>({name:s.name,winPercent:round(100*s.wins/s.games),drawPercent:round(100*s.draws/s.games)})).sort((a,b)=>b.winPercent-a.winPercent);
  return {level,games,draws,leftWinPercent:round(leftWins/games*100),averageTurns:round(sumTurns/games),maxTurns,rates,outliers:rates.filter(r=>r.winPercent<15||r.winPercent>85).map(r=>r.name)};
 });
 const odds={};for(const rarity of Object.keys(CHANCES_BASE)){const species=CATALOGO_ESPECIES.find(s=>s.rarity===rarity);odds[rarity]=Object.fromEntries(Object.keys(INSTRUMENTOS).map(k=>[k,calcularChanceCaptura(species,k)]));}
 // O sorteio é exercitado em intervalos determinísticos, cobrindo extremos e pesos.
 const habitats=HABITATS_REGULARES.map(h=>{
  const counts={};for(let i=0;i<1000;i++){const species=selecionarEspecieParaHabitat(h.habitatId,()=>i/1000);if(species.rarity==='Singular')throw Error('Singular em região comum');counts[species.rarity]=(counts[species.rarity]||0)+1;}return {habitat:h.habitatId,counts};
 });
 const dailyXP=RECOMPENSA_XP_TREINO*MAX_RESGATES_TREINO_DIA+RECOMPENSA_XP_BATALHA*MAX_RESGATES_BATALHA_DIA+MAX_XP_EXPEDICAO*MAX_RESGATES_EXPEDICAO_DIA;
 return {policy,simulatedBattles:reports.reduce((sum,r)=>sum+r.games,0),reports,odds,habitats,limits:{dailyXPPerCreature:dailyXP,daysToMaxAtDailyCap:Math.ceil(xpTotalParaNivel(100)/dailyXP),maxCaptureAttempts:MAX_TENTATIVAS,maxInventory:LIMITE_ESTOQUE,maxPurchase:LIMITE_COMPRA,expeditions:Object.values(ROTAS).map(r=>({route:r.id,xp:r.xp,minutes:r.minutos,itemValue:ITENS[r.itemId].preco*r.quantidade})),dailyLeaguePoints:LIMITES.pvpWins*LIMITES.pvpPoints+LIMITES.bossWins*LIMITES.bossPoints+LIMITES.expeditions*LIMITES.expeditionPoints}};
}
module.exports={simulate,duel,build};
