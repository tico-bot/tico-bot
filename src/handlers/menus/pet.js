'use strict';

const { obterPrefixo, enviarMenu } = require('./helpers');

async function handleMenuPet(sock, msg, jid, getPrefix) {
  const P = obterPrefixo(jid, getPrefix);
  const menu = [
    '🎯 *CAPTURA & COLEÇÃO*',
    '  ▸ ' + P + 'capturapet [tipo de bola] — capturar (pokebola, superbola ou ultrabola)',
    '  ▸ ' + P + 'colecaopet — consultar seus personagens',
    '  ▸ ' + P + 'catalogopet — ver todos os personagens',
    '  ▸ ' + P + 'verpet <número> — abrir a ficha de um personagem',
    '  ▸ ' + P + 'buscarpet <nome> — procurar na coleção',
    '  ▸ ' + P + 'ativarpet <número> — escolher seu personagem ativo',
    '  ▸ ' + P + 'renomearpet <nome> — mudar o nome',
    '',
    '📈 *EVOLUÇÃO & TREINAMENTO*',
    '  ▸ ' + P + 'enviartreino <número> — iniciar treino de 20 minutos',
    '  ▸ ' + P + 'treinoativo — consultar o treinamento',
    '  ▸ ' + P + 'resgatartreino — recolher XP após o treino',
    '  ▸ ' + P + 'treinar — treino rápido',
    '  ▸ ' + P + 'passear — ganhar experiência',
    '',
    '⚔️ *DESAFIOS & RANKING*',
    '  ▸ ' + P + 'desafiapet @pessoa — duelo de ataque e defesa',
    '  ▸ ' + P + 'corridapet @pessoa — corrida com foco em velocidade',
    '  ▸ ' + P + 'rankpet — ranking de personagens do grupo',
    '  ▸ ' + P + 'statuspet — atributos do personagem ativo',
    '',
    '🛒 *ITENS & PERSONALIZAÇÃO*',
    '  ▸ ' + P + 'lojapet — loja de itens',
    '  ▸ ' + P + 'equiparpet <item> — equipar acessório',
    '  ▸ ' + P + 'desequiparpet <item> — retirar acessório',
    '  ▸ ' + P + 'abrigo — guardar personagem temporariamente',
    '',
    '🧡 *CUIDADOS OPCIONAIS*',
    '  ▸ ' + P + 'alimentar / ' + P + 'brincar / ' + P + 'curar',
    '  ▸ ' + P + 'banhar / ' + P + 'vacinar',
    '',
    '⚙️ *CONFIGURAÇÃO DO GRUPO*',
    '  ▸ ' + P + 'pet on/off/status/spawn — controlar os surgimentos'
  ].join('\n');

  await enviarMenu(sock, msg, jid, menu, '🐾 TICO PETS');
}

async function handleSistemaPet(sock, msg, jid, getPrefix) {
  const P = obterPrefixo(jid, getPrefix);
  const menu = [
    'Capture personagens que surgem no grupo, forme sua coleção, treine-os e dispute desafios contra outros membros.',
    '',
    '🎯 *CAPTURA & COLEÇÃO*',
    '  ▸ ' + P + 'capturapet [bola] — captura normal ou com bola especial',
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
    '  ▸ ' + P + 'desafiapet @pessoa — duelo com foco em ataque e defesa',
    '  ▸ ' + P + 'corridapet @pessoa — corrida com foco em velocidade e energia',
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
