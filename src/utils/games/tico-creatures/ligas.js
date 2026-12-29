'use strict';
const {CreatureBattle,CreatureExpedition}=require('../../../models/games/tico-creatures');
const {LIMITES,divisaoPorPontos}=require('../../../config/tico-creatures/ligas');
const {hojeStr,adicionarDiasDataLocal}=require('../../tempo');

function momento(value){const n=new Date(value||0).getTime();return Number.isFinite(n)?n:0;}
function construirParticipantes(entries){
  const byAlias=new Map(),state=new Map();
  for(const entry of entries){
    const joinedAt=Math.min(...entry.rows.map(r=>momento(r.joinedAt)).filter(Boolean));
    if(!Number.isFinite(joinedAt))continue;
    state.set(entry.owner,{owner:entry.owner,joinedAt,days:new Map(),lastScoreAt:0,seen:new Set()});
    for(const alias of entry.aliases){if(byAlias.has(alias)&&byAlias.get(alias)!==entry.owner)byAlias.set(alias,null);else byAlias.set(alias,entry.owner);}
  }
  return {byAlias,state};
}
// Eventos são lidos das coleções autoritativas, ordenados cronologicamente.
// Não depende de notificações, callbacks ou contadores paralelos; reexecução é determinística.
async function computarLiga({season,entries,battles=[],expeditions=[],now=new Date()}){
  const {byAlias,state}=construirParticipantes(entries);
  const start=momento(season.startAt),end=Math.min(momento(season.endAt),momento(now));
  const seenPairs=new Set();
  function eligible(actor,started,finished){
    const player=state.get(byAlias.get(actor));
    if(!player||!started||started<start||started<player.joinedAt||finished<started||finished>=end)return null;
    return player;
  }
  function credit(player,kind,id,finished,limit,points){
    if(!player||typeof id!=='string'||!id)return false;
    const key=kind+':'+id;if(player.seen.has(key))return false;
    const day=hojeStr(new Date(finished)),row=player.days.get(day)||{pvp:0,boss:0,expedition:0,points:0};
    if(row[kind]>=limit)return false;
    row[kind]++;row.points+=points;player.days.set(day,row);player.seen.add(key);
    player.lastScoreAt=Math.max(player.lastScoreAt,finished);return true;
  }
  for await(const battle of battles){
    if(battle.groupId!==season.idGrupo||battle.status!=='FINISHED'||battle.endReason!=='TEAM_DEFEATED')continue;
    const started=momento(battle.createdAt),finished=momento(battle.finishedAt);
    if(!finished)continue;
    if(!battle.mode||battle.mode==='PVP'){
      if(!['CHALLENGER_WIN','OPPONENT_WIN'].includes(battle.outcome))continue;
      const a=eligible(battle.challengerKey,started,finished),b=eligible(battle.opponentKey,started,finished);
      if(!a||!b||a.owner===b.owner)continue;
      if((battle.history||[]).filter(turn=>turn.challengerAction==='MOVE'&&turn.opponentAction==='MOVE').length<LIMITES.minPvpRounds)continue;
      const expected=battle.outcome==='CHALLENGER_WIN'?battle.challengerKey:battle.opponentKey;
      if(battle.winnerKey!==expected)continue;
      const winner=expected===battle.challengerKey?a:b;
      const pair=JSON.stringify([hojeStr(new Date(finished)),...[a.owner,b.owner].sort()]);
      if(seenPairs.has(pair))continue;
      if(credit(winner,'pvp',battle.battleId,finished,LIMITES.pvpWins,LIMITES.pvpPoints))seenPairs.add(pair);
    }else if(['PVE','COOP'].includes(battle.mode)&&battle.outcome==='CHALLENGER_WIN'){
      // Somente participantes que submeteram técnica. Aliases repetidos não são duas pessoas.
      const participants=new Set(battle.participantKeys||[]);
      for(const actor of new Set(battle.contributedKeys||[])){
        if(!participants.has(actor))continue;
        credit(eligible(actor,started,finished),'boss',battle.battleId,finished,LIMITES.bossWins,LIMITES.bossPoints);
      }
    }
  }
  for await(const exp of expeditions){
    if(exp.groupId!==season.idGrupo||exp.status!=='COMPLETED')continue;
    const started=momento(exp.startedAt),finished=momento(exp.completedAt);
    if(!finished)continue;
    credit(eligible(exp.ownerKey,started,finished),'expedition',exp.expeditionId,finished,LIMITES.expeditions,LIMITES.expeditionPoints);
  }
  const today=hojeStr(new Date(end||momento(now))),since=adicionarDiasDataLocal(today,-6);
  return new Map([...state].map(([owner,p])=>{
    let points=0,weekly=0;for(const [day,val] of p.days){points+=val.points;if(day>=since&&day<=today)weekly+=val.points;}
    return [owner,{points,days:p.days.size,weekly,lastScoreAt:p.lastScoreAt,division:divisaoPorPontos(points).nome}];
  }));
}
function criarPontuacaoCriaturas({Battle=CreatureBattle,Expedition=CreatureExpedition}={}){
  return async({season,entries,now})=>{
    if(!entries.length)return new Map();
    const aliases=[...new Set(entries.flatMap(e=>[...e.aliases]))];
    const until=new Date(Math.min(+now,+new Date(season.endAt)));
    const battles=Battle.find({groupId:season.idGrupo,status:'FINISHED',finishedAt:{$gte:season.startAt,$lt:until},participantKeys:{$in:aliases}})
      .select('groupId mode status battleId challengerKey opponentKey participantKeys contributedKeys outcome winnerKey endReason createdAt finishedAt history.challengerAction history.opponentAction')
      .sort({finishedAt:1,battleId:1}).lean().cursor();
    const expeditions=Expedition.find({groupId:season.idGrupo,status:'COMPLETED',completedAt:{$gte:season.startAt,$lt:until},ownerKey:{$in:aliases}})
      .select('groupId status expeditionId ownerKey startedAt completedAt').sort({completedAt:1,expeditionId:1}).lean().cursor();
    try{return await computarLiga({season,entries,battles,expeditions,now});}
    finally{await Promise.allSettled([battles.close(),expeditions.close()]);}
  };
}
module.exports={computarLiga,criarPontuacaoCriaturas,divisaoPorPontos};
