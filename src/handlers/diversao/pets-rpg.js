'use strict';

const crypto = require('crypto');
const CarteiraGrupo = require('../../models/CarteiraGrupo');
const { getCarteira } = require('../../utils/carteira');
const {
  getUserId,
  getPetCollection,
  getPersonagem,
  replyWithPetImage,
  formatarMensagemPet,
  aplicarExperienciaPet,
  invalidarCachePet,
} = require('./pets');
const { obterAtributosCombate, calcularXpTreino } = require('../../utils/petRpg');

const TEMPO_TREINO_MS = 20 * 60 * 1000;

function responder(sock, jid, msg, text) {
  return sock.sendMessage(jid, { text: formatarMensagemPet(text) }, { quoted: msg });
}

function argumentoDoComando(caption, comando) {
  const expressao = new RegExp('^[!.,/]\\s*' + comando + '\\b\\s*', 'i');
  return String(caption || '').replace(expressao, '').trim().replace(/^['"]|['"]$/g, '');
}

function localizarPet(colecao, argumento) {
  if (/^\d+$/.test(argumento)) return colecao[Number(argumento) - 1] || null;
  const termo = argumento.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const encontrados = colecao.filter(pet => String(pet.name || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().includes(termo));
  if (!termo || encontrados.length !== 1) return null;
  return encontrados[0];
}

async function handleIniciarTreinoPet(sock, msg, jid, caption = '') {
  const userId = await getUserId(msg, jid);
  if (!userId) return;
  if (!jid?.endsWith('@g.us')) return responder(sock, jid, msg, '⚠️ O treinamento só pode ser iniciado dentro de um grupo.');

  const argumento = argumentoDoComando(caption, 'enviartreino');
  if (!argumento) return responder(sock, jid, msg,
    '📘 *CENTRO DE TREINAMENTO*\n\nUse *!enviartreino <número>* para escolher alguém da sua coleção.\nExemplo: *!enviartreino 2*');

  const carteira = await getCarteira(userId, jid);
  if (carteira?.petTraining?.trainingId) {
    const treino = carteira.petTraining;
    const falta = new Date(treino.endsAt).getTime() - Date.now();
    return responder(sock, jid, msg, falta > 0
      ? `⏳ Você já tem *${treino.petName}* em treinamento. Consulte com *!treinoativo*.`
      : `✅ O treinamento de *${treino.petName}* terminou. Use *!resgatartreino* para receber a experiência.`);
  }

  const colecao = await getPetCollection(userId, jid);
  if (!colecao.length) return responder(sock, jid, msg, '⚠️ Você ainda não tem personagens. Use *!capturapet* quando surgir um no grupo.');
  const pet = localizarPet(colecao, argumento);
  if (!pet) return responder(sock, jid, msg, '⚠️ Não encontrei esse personagem. Informe o número mostrado em *!colecaopet* ou um nome único.');

  const agora = new Date();
  const treino = {
    trainingId: crypto.randomUUID(),
    petId: pet.petId,
    petName: pet.name,
    startedAt: agora,
    endsAt: new Date(agora.getTime() + TEMPO_TREINO_MS),
    rewardXp: calcularXpTreino(pet),
  };
  const resultado = await CarteiraGrupo.updateOne(
    {
      _id: carteira._id,
      $or: [{ petTraining: null }, { petTraining: { $exists: false } }],
    },
    { $set: { petTraining: treino } }
  );
  if (!resultado.matchedCount || !resultado.modifiedCount) {
    return responder(sock, jid, msg, '⚠️ Outro treinamento foi iniciado ao mesmo tempo. Consulte *!treinoativo*.');
  }

  return replyWithPetImage(sock, jid, msg, pet,
    `🏋️ *TREINAMENTO INICIADO!*\n\n🎭 Personagem: *${pet.name}*\n⭐ Nível atual: *${pet.level || 1}*\n⏱️ Duração: *20 minutos*\n🎁 Experiência prevista: *+${treino.rewardXp} XP*\n\nQuando terminar, use *!treinoativo* para consultar e *!resgatartreino* para receber a recompensa.`,
    { context: 'treino-iniciado' }
  );
}

async function handleStatusTreinoPet(sock, msg, jid) {
  const userId = await getUserId(msg, jid);
  if (!userId) return;
  const carteira = await getCarteira(userId, jid);
  const treino = carteira?.petTraining;
  if (!treino?.trainingId) {
    return responder(sock, jid, msg, '🏋️ Você não tem nenhum personagem em treinamento. Use *!enviartreino <número>* para começar.');
  }

  const falta = new Date(treino.endsAt).getTime() - Date.now();
  if (falta <= 0) {
    return responder(sock, jid, msg,
      `✅ *TREINAMENTO CONCLUÍDO!*\n\n🎭 *${treino.petName}* já pode voltar.\n🎁 Experiência disponível: *+${treino.rewardXp} XP*\n\nUse *!resgatartreino* para concluir.`);
  }
  const minutos = Math.ceil(falta / 60_000);
  const horas = Math.floor(minutos / 60);
  const resto = minutos % 60;
  const tempo = horas ? `${horas}h ${resto}min` : `${resto}min`;
  return responder(sock, jid, msg,
    `⏳ *TREINAMENTO EM ANDAMENTO*\n\n🎭 Personagem: *${treino.petName}*\n⌛ Tempo restante: *${tempo}*\n🎁 Recompensa prevista: *+${treino.rewardXp} XP*`);
}

async function handleColetarTreinoPet(sock, msg, jid) {
  const userId = await getUserId(msg, jid);
  if (!userId) return;
  const carteira = await getCarteira(userId, jid);
  const treino = carteira?.petTraining;
  if (!treino?.trainingId) return responder(sock, jid, msg, '⚠️ Você não tem treinamento para recolher.');

  const agora = new Date();
  if (new Date(treino.endsAt).getTime() > agora.getTime()) {
    return responder(sock, jid, msg, '⏳ O treinamento ainda não terminou. Use *!treinoativo* para consultar o tempo restante.');
  }

  const colecao = await getPetCollection(userId, jid);
  const indice = colecao.findIndex(pet => pet.petId === treino.petId);
  if (indice < 0) return responder(sock, jid, msg, '⚠️ O personagem deste treinamento não está mais na sua coleção. O treino foi mantido para verificação.');

  const original = colecao[indice];
  const { pet: atualizado, desbloqueios } = aplicarExperienciaPet(original, treino.rewardXp);
  const novaColecao = colecao.map((pet, i) => i === indice ? atualizado : pet);
  const ativoOriginal = carteira.pet?.petId;
  const novoAtivo = ativoOriginal === atualizado.petId ? atualizado : carteira.pet;

  // Uma única escrita no documento garante que XP e remoção do treino sejam aplicados juntos.
  const resultado = await CarteiraGrupo.updateOne(
    {
      _id: carteira._id,
      'petTraining.trainingId': treino.trainingId,
      'petTraining.endsAt': { $lte: agora },
    },
    { $set: { pets: novaColecao, pet: novoAtivo || null, petTraining: null } }
  );
  if (!resultado.matchedCount || !resultado.modifiedCount) {
    return responder(sock, jid, msg, '⚠️ Este treinamento já foi recolhido ou sofreu uma alteração. Consulte *!treinoativo*.');
  }

  invalidarCachePet(userId, jid);
  const subiu = atualizado.level > (original.level || 1);
  return replyWithPetImage(sock, jid, msg, atualizado,
    `🎉 *TREINAMENTO RECOLHIDO!*\n\n🎭 Personagem: *${atualizado.name}*\n✨ Experiência recebida: *+${treino.rewardXp} XP*\n⭐ Nível: *${original.level || 1} → ${atualizado.level}*` +
    (subiu ? '\n🚀 Seu personagem evoluiu de nível!' : '') +
    (desbloqueios.length ? `\n🔓 Habilidade(s) desbloqueada(s): ${desbloqueios.join(', ')}` : ''),
    { context: 'treino-recolhido' }
  );
}

async function handleVerPetColecao(sock, msg, jid, caption = '') {
  const userId = await getUserId(msg, jid);
  if (!userId) return;
  const argumento = argumentoDoComando(caption, 'verpet');
  if (!argumento) return responder(sock, jid, msg, '📖 Use *!verpet <número>* para ver os detalhes de um personagem da sua coleção.');
  const colecao = await getPetCollection(userId, jid);
  const pet = localizarPet(colecao, argumento);
  if (!pet) return responder(sock, jid, msg, '⚠️ Personagem não encontrado. Consulte *!colecaopet* e informe um número válido ou um nome único.');

  const def = getPersonagem(pet);
  const stats = obterAtributosCombate(pet, def);
  const vitorias = pet.battlesWon || 0;
  const derrotas = pet.battlesLost || 0;
  return replyWithPetImage(sock, jid, msg, pet,
    `📖 *FICHA DO PERSONAGEM*\n\n🎭 Nome: *${pet.name}*\n💠 Raridade: *${pet.rarity || 'COMUM'}*\n⭐ Nível: *${pet.level || 1}*\n✨ XP: *${pet.xp || 0}*\n\n⚔️ Ataque: *${stats.attack}*\n🛡️ Defesa: *${stats.defense}*\n💨 Velocidade: *${stats.speed}*\n🌟 Habilidade: *${pet.ability || def.ability || 'Instinto de Batalha'}*\n\n🏆 Vitórias: *${vitorias}*\n💔 Derrotas: *${derrotas}*\n📈 Aproveitamento: *${vitorias + derrotas ? Math.round(vitorias / (vitorias + derrotas) * 100) : 0}%*`,
    { context: 'ver-personagem' }
  );
}

async function handleBuscarPetColecao(sock, msg, jid, caption = '') {
  const userId = await getUserId(msg, jid);
  if (!userId) return;
  const termo = argumentoDoComando(caption, 'buscarpet');
  if (!termo) return responder(sock, jid, msg, '🔎 Use *!buscarpet <nome>* para procurar um personagem na sua coleção.');
  const colecao = await getPetCollection(userId, jid);
  const normalizado = termo.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const encontrados = colecao
    .map((pet, indice) => ({ pet, indice: indice + 1 }))
    .filter(({ pet }) => String(pet.name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().includes(normalizado));
  if (!encontrados.length) return responder(sock, jid, msg, `🔎 Não encontrei *${termo}* na sua coleção.`);
  const linhas = encontrados.map(({ pet, indice }) =>
    `${indice}. *${pet.name}* — ${pet.rarity || 'COMUM'} | nível ${pet.level || 1}`).join('\n');
  return responder(sock, jid, msg, `🔎 *RESULTADO DA BUSCA*\n\n${linhas}\n\nUse *!verpet <número>* para abrir a ficha.`);
}

module.exports = {
  TEMPO_TREINO_MS,
  handleIniciarTreinoPet,
  handleStatusTreinoPet,
  handleColetarTreinoPet,
  handleVerPetColecao,
  handleBuscarPetColecao,
};
