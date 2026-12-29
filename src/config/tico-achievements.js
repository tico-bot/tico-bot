'use strict';
// Critérios e títulos são cosméticos; não há concessão de Prata, XP, itens ou vantagens.
const definitions=[
 {id:'tagarela',emoji:'💬',name:'Tagarela',title:'Tagarela',category:'atividade',metric:'messages',target:500,description:'Registre 500 interações contabilizadas.'},
 {id:'lenda_chat',emoji:'🗣️',name:'Lenda do Chat',title:'Lenda do Chat',category:'atividade',metric:'messages',target:5000,description:'Registre 5.000 interações contabilizadas.'},
 {id:'nivel10',emoji:'⭐',name:'Em Ascensão',title:'Em Ascensão',category:'experiencia',metric:'level',target:10,description:'Alcance o nível global 10.'},
 {id:'nivel25',emoji:'🌟',name:'Veterano',title:'Veterano',category:'experiencia',metric:'level',target:25,description:'Alcance o nível global 25.'},
 {id:'nivel50',emoji:'👑',name:'Lendário',title:'Lendário',category:'experiencia',metric:'level',target:50,description:'Alcance o nível global 50.'},
 {id:'poupador_prata',emoji:'🪙',name:'Poupador',title:'Poupador',category:'economia',metric:'silver',target:50000,description:'Tenha 50.000 Prata em um grupo, entre carteira e banco.'},
 {id:'sabichao',emoji:'🧠',name:'Sabichão',title:'Sabichão',category:'jogos',metric:'quiz',target:100,description:'Registre 100 pontos de quiz.'},
 {id:'pescador',emoji:'🎣',name:'Pescador',title:'Pescador',category:'jogos',metric:'fish',target:10,description:'Pesque 10 peixes registrados.'},
 {id:'mestre_pesca',emoji:'🐟',name:'Mestre da Pesca',title:'Mestre da Pesca',category:'jogos',metric:'fish',target:100,description:'Pesque 100 peixes registrados.'},
 {id:'criador',emoji:'🐉',name:'Explorador',title:'Explorador',category:'criaturas',metric:'creatures',target:1,description:'Capture uma criatura do Tico Criaturas.'},
 {id:'colecionador',emoji:'🧭',name:'Colecionador',title:'Colecionador',category:'criaturas',metric:'creatures',target:5,description:'Registre cinco capturas próprias.'},
 {id:'criatura_afinidades',emoji:'🌈',name:'Explorador de Afinidades',title:'Mestre das Afinidades',category:'criaturas',metric:'creatureAffinities',target:6,description:'Capture criaturas de todas as seis afinidades.'},
 {id:'criatura_evoluida',emoji:'✨',name:'Evolução Conquistada',title:'Guardião Evolutivo',category:'criaturas',metric:'creatureEvolution',target:1,description:'Conclua uma evolução por progressão.'},
 {id:'criatura_chefe',emoji:'🐉',name:'Desafiante de Chefões',title:'Guardião de Teralume',category:'criaturas',metric:'creatureBoss',target:1,description:'Vença um chefão com participação efetiva.'},
 {id:'criatura_expedicao',emoji:'🧭',name:'Rota Concluída',title:'Expedicionário',category:'criaturas',metric:'creatureExpedition',target:1,description:'Resgate uma expedição pessoal completa.'},
 {id:'creature_league_participant',emoji:'🎖️',name:'Primeira Liga',title:'Competidor de Teralume',category:'criaturas',metric:'award',target:1,description:'Participe voluntariamente de uma liga de criaturas.'},
 {id:'creature_season_top3',emoji:'🏅',name:'Pódio de Teralume',title:'Destaque de Teralume',category:'criaturas',metric:'award',target:1,description:'Termine no pódio de uma liga elegível.'},
 {id:'creature_season_champion',emoji:'🏆',name:'Campeão de Teralume',title:'Campeão de Teralume',category:'criaturas',metric:'award',target:1,description:'Termine em primeiro em uma liga elegível.'},
 {id:'cupido',emoji:'💘',name:'Coração Ocupado',title:'Coração Ocupado',category:'social',metric:'relationship',target:1,description:'Tenha um relacionamento registrado pelo Tico.'},
 {id:'missao_dia',emoji:'🎯',name:'Missão Cumprida',title:'Determinado',category:'atividade',metric:'missions',target:3,description:'Resgate três missões válidas no mesmo dia.'},
 {id:'dedicado',emoji:'📅',name:'Dedicado',title:'Dedicado',category:'diario',metric:'checkins',target:15,description:'Registre quinze dias no diário.'},
 {id:'fiel',emoji:'🔥',name:'Fiel',title:'Fiel',category:'diario',metric:'best',target:7,description:'Mantenha sete dias consecutivos no diário.'},
 {id:'maratonista',emoji:'🏅',name:'Maratonista',title:'Maratonista',category:'diario',metric:'best',target:30,description:'Mantenha trinta dias consecutivos no diário.'},
 {id:'season_top3',emoji:'🏆',name:'Destaque da Temporada',title:'Destaque da Temporada',category:'temporada',metric:'award',target:1,description:'Termine entre os três destaques de uma temporada elegível.'},
 {id:'season_champion',emoji:'🥇',name:'Campeão da Temporada',title:'Campeão da Temporada',category:'temporada',metric:'award',target:1,description:'Termine em primeiro em uma temporada elegível.'},
];
const CONQUISTAS=Object.freeze(definitions.map(Object.freeze));
const byId=new Map(CONQUISTAS.map(c=>[c.id,c]));
const getAchievement=id=>byId.get(id)||null;
module.exports={CONQUISTAS,getAchievement};
