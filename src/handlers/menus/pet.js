'use strict';
const {petsLegadoAtivo,comandoPetLegado,mensagemPetLegado,itemPetLegado}=require('../../config/tico-creatures/legado');

const { obterPrefixo, enviarMenu, compactarLinhasComandos } = require('./helpers');

const { sendNativeFlowMenu, sendNativeFlowList } = require('../utilidade/play-interactive');

async function handleMenuPet(sock, msg, jid, getPrefix, opcao = '', _interfaceOptions = {}) {
  if(!petsLegadoAtivo())return sock.sendMessage(jid,{text:mensagemPetLegado('menupet')},{quoted:msg});

  const P = obterPrefixo(jid, getPrefix);
  const partes = [
    {
      numero: '1',
      titulo: '🎯 CAPTURA & COLEÇÃO',
      linhas: [
        '  ▸ ' + P + 'capturapet [esfera] — capturar (iris, aurora ou eclipse)',
        '  ▸ ' + P + 'colecaopet — consultar seus personagens',
        '  ▸ ' + P + 'catalogopet — ver todos os personagens',
        '  ▸ ' + P + 'verpet <número> — abrir a ficha de um personagem',
        '  ▸ ' + P + 'buscarpet <nome> — procurar na coleção',
        '  ▸ ' + P + 'ativarpet <número> — escolher seu personagem ativo',
        '  ▸ ' + P + 'renomearpet <nome> — mudar o nome',
      ],
    },
    {
      numero: '2',
      titulo: '📈 EVOLUÇÃO & TREINAMENTO',
      linhas: [
        '  ▸ ' + P + 'enviartreino <número> — iniciar treino de 20 minutos',
        '  ▸ ' + P + 'treinoativo — consultar o treinamento',
        '  ▸ ' + P + 'resgatartreino — recolher XP após o treino',
        '  ▸ ' + P + 'treinar — treino rápido',
        '  ▸ ' + P + 'passear — ganhar experiência',
      ],
    },
    {
      numero: '3',
      titulo: '⚔️ DESAFIOS & RANKING',
      linhas: [
        '  ▸ ' + P + 'desafiapet',
        '  ▸ ' + P + 'corridapet',
        '  ▸ ' + P + 'rankpet — ranking de personagens do grupo',
        '  ▸ ' + P + 'statuspet — atributos do personagem ativo',
      ],
    },
    {
      numero: '4',
      titulo: '🛒 ITENS, CUIDADOS & CONFIGURAÇÃO',
      linhas: [
        '  ▸ ' + P + 'lojapet — loja de itens',
        '  ▸ ' + P + 'equiparpet <item> — equipar acessório',
        '  ▸ ' + P + 'desequiparpet <item> — retirar acessório',
        '  ▸ ' + P + 'abrigo — guardar personagem temporariamente',
        '',
        '🧡 *CUIDADOS OPCIONAIS*',
        '  ▸ ' + P + 'alimentar',
        '  ▸ ' + P + 'brincar',
        '  ▸ ' + P + 'curar',
        '  ▸ ' + P + 'banhar',
        '  ▸ ' + P + 'vacinar',
        '',
        '⚙️ *CONFIGURAÇÃO DO GRUPO*',
        '  ▸ ' + P + 'pet on',
        '  ▸ ' + P + 'pet off',
        '  ▸ ' + P + 'pet status',
        '  ▸ ' + P + 'pet spawn',
      ],
    },
  ];

  async function avisarFalha(contexto) {
    await sock.sendMessage(jid, {
      text: '⚠️ Não foi possível abrir ' + contexto + ' de forma interativa. Actualize o WhatsApp e tente novamente.',
    }, msg ? { quoted: msg } : {}).catch(error => {
      console.warn('[menu pets] Não foi possível enviar o aviso:', error.message);
    });
  }

  async function enviarIndice() {
    const enviado = await sendNativeFlowList(sock, jid, {
      title: '🐾 TICO PETS',
      subtitle: 'Captura · Treino · Desafios · Gestão',
      bodyText: [
        '🐾 *O QUE É O TICO PETS?*',
        'Personagens aparecem periodicamente no grupo. Cada participante pode capturar vários, guardar uma colecção e escolher um personagem activo.',
        '',
        '🎯 *1. CAPTURA & COLECÇÃO*',
        'Encontra personagens, tenta capturá-los, consulta os seus atributos e troca o personagem activo.',
        '',
        '📈 *2. EVOLUÇÃO & TREINAMENTO*',
        'Envia personagens para treinar durante 20 minutos, recolhe XP e melhora os atributos.',
        '',
        '⚔️ *3. DESAFIOS & RANKING*',
        'Disputa duelos e corridas com outros participantes e acompanha a classificação do grupo.',
        '',
        '🛒 *4. ITENS, CUIDADOS & CONFIGURAÇÃO*',
        'Compra equipamentos, cuida dos personagens e consulta as opções de surgimento do grupo.',
        '',
        '📲 Selecciona uma secção para ver a lista completa de comandos. Os comandos também podem ser escritos directamente no grupo.',
      ].join('\n'),
      footer: 'Tico Pets · Escolhe uma secção para ver os comandos',
      buttonTitle: 'Abrir secção',
      sections: [{
        title: 'Secções disponíveis',
        rows: partes.map(parte => ({
          title: parte.titulo.slice(3),
          description: [
            'Capturar, consultar, escolher e renomear',
            'Treino de 20 min, XP e evolução',
            'Duelos, corridas e classificação',
            'Loja, cuidados e opções do grupo',
          ][Number(parte.numero) - 1],
          id: 'tico:pet:menu:' + parte.numero,
        })),
      }],
    }).catch(error => {
      console.warn('[menu pets] Não foi possível enviar a navegação interactiva:', error.message);
      return false;
    });

    if (!enviado) await avisarFalha('o menu de Pets');
  }

  const escolha = String(opcao || '').trim().split(/\s+/)[0];
  const parte = partes.find(item => item.numero === escolha);
  if (!escolha || !parte) {
    await enviarIndice();
    return;
  }

  const texto = [
    parte.titulo,
    '',
    '📲 *COMO UTILIZAR*',
    'Escreve no grupo um dos comandos abaixo e substitui os campos entre < > pelas informações pedidas.',
    '',
    ...compactarLinhasComandos(parte.linhas, P),
    '',
    '↩️ Voltar ao menu principal: ' + P + 'menupet',
  ].join('\n');
  const enviado = await sendNativeFlowMenu(sock, jid, {
    title: '🐾 TICO PETS · ' + parte.titulo.slice(3),
    subtitle: 'Secção ' + parte.numero + ' de 4',
    bodyText: texto,
    footer: 'Tico Pets · Navegação',
    buttons: [{ label: '↩️ Voltar ao menu', id: 'tico:pet:menu:back' }],
  }).catch(error => {
    console.warn('[menu pets] Não foi possível enviar o submenu:', error.message);
    return false;
  });

  if (!enviado) await avisarFalha('o submenu de ' + parte.titulo);
}

async function handleSistemaPet(sock, msg, jid, getPrefix) {
  if(!petsLegadoAtivo())return sock.sendMessage(jid,{text:mensagemPetLegado('sistempet')},{quoted:msg});

  const P = obterPrefixo(jid, getPrefix);
  const menu = [
    'Capture personagens que surgem no grupo, forme sua coleção, treine-os e dispute desafios contra outros membros.',
    '',
    '🎯 *CAPTURA & COLEÇÃO*',
    '  ▸ ' + P + 'capturapet [esfera] — captura normal ou com Esfera Íris, Esfera Aurora ou Esfera Eclipse',
    '  ▸ ' + P + 'colecaopet — consultar sua coleção',
    '  ▸ ' + P + 'catalogopet — consultar o catálogo',
    '  ▸ ' + P + 'verpet <número> — visualizar atributos e histórico',
    '  ▸ ' + P + 'ativarpet <número> — escolher o personagem principal',
    '',
    '📈 *TREINAMENTO & EVOLUÇÃO*',
    '  ▸ ' + P + 'enviartreino <número> — envia um personagem para treinar por 20 minutos',
    '  ▸ ' + P + 'treinoativo — acompanha o tempo restante',
    '  ▸ ' + P + 'resgatartreino — recolhe a experiência quando estiver pronto',
    '  ▸ Cada nível fortalece os atributos de combate e libera habilidades.\n' +
    '  ▸ Bolas especiais aumentam a chance de captura e são compradas na loja.',
    '',
    '⚔️ *COMPETIÇÕES*',
    '  ▸ ' + P + 'desafiapet',
    '  ▸ ' + P + 'corridapet',
    '  ▸ ' + P + 'rankpet — ranking dos personagens do grupo',
    '',
    '💠 *RARIDADE & ATRIBUTOS*',
    '  ▸ Personagens possuem raridades e atributos próprios.',
    '  ▸ Ataque, defesa e velocidade influenciam os resultados.',
    '  ▸ Habilidades desbloqueadas passam a afetar as disputas.',
    '',
    '🛒 *ECONOMIA*',
    '  ▸ ' + P + 'lojapet — comprar itens e acessórios.',
    '  ▸ O mercado entre grupos não faz parte desta versão.',
    '',
    '⚙️ *SURGIMENTOS*',
    '  ▸ Um personagem pode aparecer periodicamente quando o administrador ativa o sistema com ' + P + 'pet on.',
    '  ▸ ' + P + 'pet status — consultar a configuração do grupo.',
    '',
    'Use ' + P + 'menupet para consultar todos os comandos.'
  ].join('\n');

  await enviarMenu(sock, msg, jid, menu, '📘 COMO FUNCIONA O TICO PETS');
}

module.exports = { handleMenuPet, handleSistemaPet };
