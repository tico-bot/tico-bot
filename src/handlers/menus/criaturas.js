'use strict';
const { getPublicCommandCatalog } = require('../../services/tico-commands/public-catalog');
const { sendNativeFlowList } = require('../../services/tico-messages/native-flow');
const { formatarCartaoCriatura } = require('../diversao/tico-creatures/mensagens');
const { logError } = require('../../utils/logging');
const SECTIONS = Object.freeze([
  { id:'liga',title:'🏆 Ligas e conquistas',commands:['ligacriaturas','rankcriaturas','minhaliga','temporadacriaturas','conquistascriatura','titulocriatura'] },
  { id: 'comercio', title: '🏷️ Mercado e trocas', commands: ['mercadocriaturas','anunciarcriatura','comprarcriatura','cancelaranunciocriatura','meusanuncioscriatura','ofertacriatura','proportrocacriatura','doarcriatura','aceitartrocacriatura','recusartrocacriatura','aceitardoacaocriatura','recusardoacaocriatura'] },
  { id: 'colecao', title: '📚 Coleção e bestiário', commands: ['bestiario','criaturas','criatura','companheiro','acervocriatura'] },
  { id: 'exploracao', title: '🧭 Exploração e captura', commands: ['regioescriatura','terralume','sintonizar','expedicao','kitcriatura','incubarcriatura','incubadoracriatura','chocarcriatura'] },
  { id: 'cuidados', title: '💚 Cuidados e evolução', commands: ['cuidarcriatura','apelidocriatura','tutorcriatura','evoluircriatura'] },
  { id: 'treino', title: '📈 Treinamento e equipe', commands: ['treinocriatura','resgatartreinocriatura','distribuirpontoscriatura','progressocriatura','treino','equipe','tecnicas'] },
  { id:'economia',title:'🎒 Itens e expedições',commands:['lojacriatura','inventariocriatura','compraritemcriatura','usaritemcriatura','expedicaocriatura'] },
  { id: 'combate', title: '⚔️ Batalhas', commands: ['chefecriatura','desafiocriatura','aceitarbatalha','recusarbatalha','batalha','tecnica','guardar','trocarcriatura','desistirbatalha','historicojogos'] },
]);
function sectionLines(section) {
  const catalog = getPublicCommandCatalog().commands.filter(c => c.category === 'creatures');
  return section.commands.flatMap(name => catalog.filter(c => c.command === name)
    .map(c => '• *' + c.usage.replace(/^\//u, '!') + '* — ' + c.description));
}
async function handleMenuCriaturas(sock,msg,jid,opcao='',{ sendList=sendNativeFlowList }={}) {
  const id=String(opcao || '').trim().toLowerCase();
  const section=SECTIONS.find(s=>s.id===id);
  const base=['Explore Teralume, conheça espécies e forme sua equipe.', '', 'As ações de jogo exigem um grupo habilitado. O bestiário é público.'];
  const lines=section ? [...sectionLines(section),'','↩️ !menucriaturas'] :
    [...base,'',...SECTIONS.map(s=>'• *'+s.title+'* · !menucriaturas '+s.id),'','📖 !dex · Catálogo geral','🐾 !criaturas · Sua coleção'];
  // Apenas IDs de navegação enumerados; não há ações mutáveis via este menu.
  const rows=section ? [{title:'Voltar ao início',id:'tico:criaturas:menu:inicio'}] :
    SECTIONS.map(s=>({title:s.title,id:'tico:criaturas:menu:'+s.id}));
  try {
    if(await sendList(sock,jid,{
      title:section?.title || '🐉 TICO CRIATURAS', subtitle:'Universo Teralume',
      bodyText:lines.join('\n'),footer:'Tico Criaturas · Navegação',buttonTitle:section?'Voltar':'Explorar áreas',
      sections:[{title:'Navegação',rows}],
    }))return;
  } catch(error){logError('TicoCriaturas.menu',error,'Fallback textual');}
  return sock.sendMessage(jid,{text:formatarCartaoCriatura(section?.title || '🐉 TICO CRIATURAS',lines)},{quoted:msg});
}
module.exports={handleMenuCriaturas,SECTIONS};
