'use strict';
const {INSTRUMENTOS}=require('../../utils/games/tico-creatures/regras-encontros');
const {HABITATS}=require('./catalogo');
const LIMITE_ESTOQUE=99, LIMITE_COMPRA=10;
const ITENS=Object.freeze({
  iris:Object.freeze({nome:INSTRUMENTOS.IRIS.nome,preco:80,descricao:'+10 p.p. na sintonia'}),
  aurora:Object.freeze({nome:INSTRUMENTOS.AURORA.nome,preco:160,descricao:'+20 p.p. na sintonia'}),
  eclipse:Object.freeze({nome:INSTRUMENTOS.ECLIPSE.nome,preco:300,descricao:'+35 p.p. na sintonia'}),
  racao:Object.freeze({nome:'Ração de Teralume',preco:60,descricao:'+20 pontos extras de alimentação',care:'alimentar',bonus:20}),
  curativo:Object.freeze({nome:'Curativo natural',preco:100,descricao:'+20 pontos extras de saúde',care:'curar',bonus:20}),
});
const ROTAS=Object.freeze(Object.fromEntries([
 ['bosque','bosque-de-raizes',30,'racao',2,10],
 ['delta','delta-das-conchas',60,'iris',2,15],
 ['grutas','grutas-de-geodo',120,'aurora',1,20],
].map(([id,habitatId,minutos,itemId,quantidade,xp])=>[id,Object.freeze({id,habitatId,nome:HABITATS.find(h=>h.habitatId===habitatId).nome,minutos,itemId,quantidade,xp})])));
module.exports={ITENS,ROTAS,LIMITE_ESTOQUE,LIMITE_COMPRA};
