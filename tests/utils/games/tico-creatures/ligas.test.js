'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {computarLiga,divisaoPorPontos}=require('../../../../src/utils/games/tico-creatures/ligas');
const A='5511111111111@s.whatsapp.net',L='12345678901@lid',B='5511222222222@s.whatsapp.net',C='5511333333333@s.whatsapp.net',G='120363000001@g.us';
const season={idGrupo:G,startAt:new Date('2026-12-29T12:00:00Z'),endAt:new Date('2027-01-05T12:00:00Z')};
const e=(owner,aliases,joinedAt=season.startAt)=>({owner,aliases:new Set(aliases),rows:[{joinedAt}]});
const entries=[e(A,[A,L]),e(B,[B])];
const battle=(id,over={})=>({groupId:G,status:'FINISHED',mode:'PVP',endReason:'TEAM_DEFEATED',outcome:'CHALLENGER_WIN',winnerKey:A,challengerKey:A,opponentKey:B,participantKeys:[A,B],battleId:id,createdAt:new Date('2026-12-29T12:01:00Z'),finishedAt:new Date('2026-12-29T12:03:00Z'),history:[{challengerAction:'MOVE',opponentAction:'MOVE'},{challengerAction:'MOVE',opponentAction:'MOVE'}],...over});
const exp=(id,over={})=>({groupId:G,status:'COMPLETED',ownerKey:A,expeditionId:id,startedAt:new Date('2026-12-29T12:04:00Z'),completedAt:new Date('2026-12-29T13:04:00Z'),...over});
const now=new Date('2026-12-29T14:00:00Z');
test('liga deduplica replays, PN/LID, dupla e limite diário por modalidade',async()=>{
 const boss=battle('boss',{mode:'COOP',contributedKeys:[A,L,B],participantKeys:[A,L,B]});
 const scores=await computarLiga({season,entries,battles:[battle('first'),battle('first'),battle('second',{challengerKey:L,winnerKey:L,participantKeys:[L,B]}),boss,boss,battle('boss2',{...boss,battleId:'boss2'})],expeditions:[exp('one'),exp('one'),exp('two')],now});
 assert.equal(scores.get(A).points,6);assert.equal(scores.get(B).points,3);
 assert.equal(scores.get(A).days,1);assert.equal(scores.get(A).weekly,6);
});
test('somente partidas e expedições confirmadas após adesão, mesmo grupo e janela',async()=>{
 const results=await computarLiga({season,entries:[...entries,e(C,[C],new Date('2026-12-29T13:00:00Z'))],battles:[
   battle('surrender',{endReason:'SURRENDER'}),battle('no-rounds',{history:[]}),battle('unjoined',{opponentKey:C,participantKeys:[A,C]}),
   battle('wrong-group',{groupId:'other@g.us'}),battle('old',{createdAt:new Date('2026-12-29T11:59:00Z')}),battle('future',{finishedAt:new Date('2026-12-29T15:00:00Z')}),
   battle('bad-winner',{winnerKey:B}),battle('self',{opponentKey:L,participantKeys:[A,L]}),
   battle('non-actor',{mode:'PVE',contributedKeys:[C],participantKeys:[A]})
 ],expeditions:[exp('incomplete',{status:'XP_PENDING'}),exp('late-join',{ownerKey:C}),exp('after-end',{completedAt:new Date('2027-01-05T12:00:00Z')})],now});
 for(const player of results.values())assert.equal(player.points,0);
});
test('PvP limita duas vitórias diárias contra duplas distintas; divisões são apenas cosméticas',async()=>{
 const D='5511444444444@s.whatsapp.net';
 const scores=await computarLiga({season,entries:[...entries,e(C,[C]),e(D,[D])],battles:[battle('one'),battle('two',{opponentKey:C,participantKeys:[A,C]}),battle('three',{opponentKey:D,participantKeys:[A,D]})],now});
 assert.equal(scores.get(A).points,4);assert.equal(divisaoPorPontos(8).nome,'Explorador');assert.equal(divisaoPorPontos(40).nome,'Mestre de Teralume');
});
