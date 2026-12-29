'use strict';
// O estado normal permanece legado até a janela aprovada de migração.
// Valores inválidos congelam operações: nunca reativam o sistema por engano.
function modoPets(env=process.env){
  const raw=String(env.TICO_PETS_MODE||'legacy').trim().toLowerCase();
  return ['legacy','frozen','retired'].includes(raw)?raw:'frozen';
}
function petsLegadoAtivo(env=process.env){return modoPets(env)==='legacy';}
const REDIRECTS=Object.freeze({
  capturapet:'sintonizar',capturar:'sintonizar',alimentar:'cuidarcriatura',alimentarpet:'cuidarcriatura',
  brincar:'cuidarcriatura',curar:'cuidarcriatura',curarpet:'cuidarcriatura',banhar:'cuidarcriatura',vacinar:'cuidarcriatura',
  pet:'companheiro',statuspet:'companheiro',rankpet:'rankcriaturas',petrank:'rankcriaturas',
  colecaopet:'criaturas',pets:'criaturas',catalogopet:'dex',personagens:'dex',
  ativarpet:'equipe',petselecionar:'equipe',verpet:'criatura',buscarpet:'criaturas buscar',
  enviartreino:'treinocriatura',treinoativo:'progressocriatura',resgatartreino:'resgatartreinocriatura',
  equiparpet:'tecnicas',desequiparpet:'tecnicas',passear:'expedicaocriatura',treinar:'treinocriatura',
  visitarpet:'criaturas',desafiapet:'desafiocriatura',duelopet:'desafiocriatura',corridapet:'chefecriatura',
  abrigo:'acervocriatura',shelter:'acervocriatura',adotarpet:'acervocriatura',adoptarpet:'acervocriatura',
  renomearpet:'apelidocriatura',nomearpet:'apelidocriatura',
  menupet:'menucriaturas',sistempet:'menucriaturas',lojapet:'lojacriatura',
  'ticopet-collection-page':'criaturas','ticopet-collection-activate':'equipe',
});
function comandoPetLegado(word){return Object.hasOwn(REDIRECTS,String(word||'').toLowerCase());}
function mensagemPetLegado(word,env=process.env){
  const mode=modoPets(env);
  if(mode==='frozen')return 'O Tico Pets está temporariamente pausado para preservar o acervo. Nenhum item ou personagem foi removido nesta ação.';
  const key=String(word||'').toLowerCase(),command=Object.hasOwn(REDIRECTS,key)?REDIRECTS[key]:'menucriaturas';
  return 'O Tico Pets foi substituído pelo Tico Criaturas. Use !'+command+' ou !menucriaturas. Histórico antigo: !acervocriatura.';
}
function itemPetLegado(item){return String(item?.categoria||'').startsWith('pet');}
module.exports={modoPets,petsLegadoAtivo,REDIRECTS,comandoPetLegado,mensagemPetLegado,itemPetLegado};
