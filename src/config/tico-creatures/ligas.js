'use strict';
// Pontuação sazonal e divisões são cosméticas, sem prêmio econômico.
const LIMITES=Object.freeze({pvpWins:2,pvpPoints:2,bossWins:1,bossPoints:3,expeditions:1,expeditionPoints:1,minPvpRounds:2,graceMs:120000});
const DIVISOES=Object.freeze([
  Object.freeze({nome:'Iniciante',min:0}),
  Object.freeze({nome:'Explorador',min:8}),
  Object.freeze({nome:'Guardião',min:20}),
  Object.freeze({nome:'Mestre de Teralume',min:40}),
]);
function divisaoPorPontos(points){return [...DIVISOES].reverse().find(x=>Number(points)>=x.min)||DIVISOES[0];}
module.exports={LIMITES,DIVISOES,divisaoPorPontos};
