'use strict';

const path          = require('path');
const Usuario       = require(path.join(__dirname, '..', '..', '..', 'models', 'Usuario'));
const { resolverChaveCatalogo, extrairArgumentosComando } = require('../../../utils/commandItem');
const { prepareDailyMissionState } = require('../missoes');

const {
  CONFIG,
  replyWithPetImage,
  getUserId,
  reply,
  clamp,
  comTimestamp,
  buildXpBar,
  aplicarExperienciaPet,
} = require('./comum');
const { checkCooldown, clearCooldown, formatarTempo } = require('./cooldowns');
const { getPet, savePet } = require('./persistencia');
const { consumirItemPet, devolverItemPet, textoItemPet } = require('./itens');

// --------------- !alimentar ---------------------------------

/**
 * Alimenta o pet do usuário, consumindo 1 unidade de comida do inventário.
 * Aumenta fullness (+30) e happiness (+10).
 */
async function handleAlimentarPet(sock, msg, jid) {
  const userId = await getUserId(msg, jid);
  if (!userId) return;
  const espera = checkCooldown(`${userId}:${jid}`, 'alimentar', CONFIG.COOLDOWN_ALIMENTAR);
  if (espera > 0) return reply(sock, jid, msg, `⏳ Aguarde *${formatarTempo(espera)}* para alimentar novamente!`);

  let pet;
  try { pet = await getPet(userId, jid); }
  catch (err) {
    console.error('[alimentar] Erro ao buscar pet:', err);
    return reply(sock, jid, msg, '❌ Erro interno ao buscar seu personagem. Tente novamente!');
  }
  if (!pet?.name) return reply(sock, jid, msg, '⚠️ Você não tem um personagem ativo neste grupo. Use *!colecaopet* para ver sua coleção.');
  if (pet.fullness >= CONFIG.STAT_MAX) {
    clearCooldown(`${userId}:${jid}`, 'alimentar');
    return reply(sock, jid, msg, `❌ *${pet.name}* está completamente satisfeito (🍽️ 100%) e não quer comer agora!`);
  }

  const alimentos = {
    racaopremium: { fome: 45, felicidade: 10 },
    carnefresh: { fome: 40, felicidade: 10 },
    peixe: { fome: 35, felicidade: 12 },
    racao: { fome: 30, felicidade: 5 },
    leite: { fome: 20, felicidade: 15 },
    comida: { fome: 20, felicidade: 5 }, // item legado
  };
  let item;
  try { item = await consumirItemPet(userId, jid, Object.keys(alimentos)); }
  catch (err) {
    clearCooldown(`${userId}:${jid}`, 'alimentar');
    console.error('[alimentar] Erro ao consumir alimento:', err);
    return reply(sock, jid, msg, '❌ Não consegui acessar seu estoque de alimentos. Tente novamente.');
  }
  if (!item) {
    clearCooldown(`${userId}:${jid}`, 'alimentar');
    return reply(sock, jid, msg, '❌ Você não tem alimentos para pets! Compre ração na *!lojapet*.');
  }

  const efeito = alimentos[item.chave];
  const atualizado = comTimestamp({
    ...pet,
    fullness: clamp(pet.fullness + efeito.fome),
    happiness: clamp(pet.happiness + efeito.felicidade),
  });
  try { await savePet(userId, jid, atualizado); }
  catch (err) {
    try { await devolverItemPet(userId, jid, item); }
    catch (rollbackErr) { console.error('[alimentar] Falha ao devolver alimento:', rollbackErr); }
    clearCooldown(`${userId}:${jid}`, 'alimentar');
    console.error('[alimentar] Erro ao salvar pet:', err);
    return reply(sock, jid, msg, '❌ Erro ao alimentar o pet. O alimento foi devolvido quando possível.');
  }
  await prepareDailyMissionState(userId).then(() => Usuario.updateOne(
    { idWhatsApp: userId }, { $inc: { 'dailyMissions.progress.pet10': 1 } }
  )).catch(err => console.warn('[alimentar] Não foi possível atualizar a missão diária:', err.message));

  return replyWithPetImage(sock, jid, msg, atualizado,
    `🍖 Você alimentou *${atualizado.name}* com *${textoItemPet(item.chave)}*!\n\n` +
    `🍽️ Fome: *${atualizado.fullness}%*\n😊 Felicidade: *${atualizado.happiness}%*\n` +
    `❤️ Saúde: *${atualizado.health ?? 100}%*`,
    { context: 'alimentar' }
  );
}

// --------------- !brincar -----------------------------------

/**
 * Faz o usuário brincar com o pet, aumentando nível e felicidade,
 * mas consumindo energia e fome.
 */
async function handleBrincarPet(sock, msg, jid, caption = '') {
  const userId = await getUserId(msg, jid);
  if (!userId) return;
  const espera = checkCooldown(`${userId}:${jid}`, 'brincar', CONFIG.COOLDOWN_BRINCAR);
  if (espera > 0) return reply(sock, jid, msg, `⏳ Aguarde *${formatarTempo(espera)}* para brincar novamente!`);

  let pet;
  try { pet = await getPet(userId, jid); }
  catch (err) {
    console.error('[brincar] Erro ao buscar pet:', err);
    return reply(sock, jid, msg, '❌ Erro interno ao buscar seu personagem. Tente novamente!');
  }
  if (!pet?.name) return reply(sock, jid, msg, '⚠️ Você não tem um personagem ativo neste grupo. Use *!colecaopet* para ver sua coleção.');
  if ((pet.energy ?? 0) < 15) return reply(sock, jid, msg, `❌ *${pet.name}* está sem energia para brincar! Use *!curar* ou espere descansar.`);
  if ((pet.fullness ?? 0) <= 0) return reply(sock, jid, msg, `❌ *${pet.name}* está com fome demais para brincar! Use *!alimentar* primeiro.`);

  const brinquedos = {
    bolinha: { felicidade: 10, xp: 8, energia: 5 },
    pelucia: { felicidade: 12, xp: 5, energia: 0 },
    corda: { felicidade: 8, xp: 10, energia: 7 },
    disco: { felicidade: 10, xp: 12, energia: 8 },
    casabrinquedo: { felicidade: 15, xp: 15, energia: 0 },
  };
  const brinquedoDigitado = extrairArgumentosComando(caption, 'brincar').replace(/^['"]|['"]$/g, '').trim();
  let itemBrinquedo = null;
  if (brinquedoDigitado) {
    const catalogoBrinquedos = Object.fromEntries(Object.keys(brinquedos).map(chave => [chave, { nome: textoItemPet(chave) }]));
    const chaveBrinquedo = resolverChaveCatalogo(brinquedoDigitado, catalogoBrinquedos);
    if (!chaveBrinquedo) return reply(sock, jid, msg, `⚠️ Brinquedo desconhecido. Use: *${Object.keys(brinquedos).map(textoItemPet).join('*, *')}*.`);
    try { itemBrinquedo = await consumirItemPet(userId, jid, [chaveBrinquedo]); }
    catch (err) { console.error('[brincar] Erro ao consumir brinquedo:', err); }
    if (!itemBrinquedo) return reply(sock, jid, msg, `❌ Você não tem *${textoItemPet(chaveBrinquedo)}* no inventário deste grupo. Veja *!lojapet*.`);
  }

  const bonus = itemBrinquedo ? brinquedos[itemBrinquedo.chave] : { felicidade: 0, xp: 0, energia: 0 };
  const xpGanho = Math.round((20 + bonus.xp) * (pet.xpMult ?? 1));
  const { pet: petComXp, desbloqueios } = aplicarExperienciaPet(pet, xpGanho);
  const petAtualizado = comTimestamp({
    ...petComXp,
    happiness: clamp(pet.happiness + 20 + bonus.felicidade),
    energy: clamp(pet.energy - 15 - bonus.energia),
    fullness: clamp(pet.fullness - 10),
  });

  try { await savePet(userId, jid, petAtualizado); }
  catch (err) {
    if (itemBrinquedo) await devolverItemPet(userId, jid, itemBrinquedo).catch(e => console.error('[brincar] Falha ao devolver brinquedo:', e));
    console.error('[brincar] Erro ao atualizar:', err);
    return reply(sock, jid, msg, '❌ Erro interno ao brincar com o pet. O brinquedo foi devolvido quando possível.');
  }
  await prepareDailyMissionState(userId).then(() => Usuario.updateOne(
    { idWhatsApp: userId }, { $inc: { 'dailyMissions.progress.pet10': 1 } }
  )).catch(err => console.warn('[brincar] Não foi possível atualizar a missão diária:', err.message));

  const xpMax = petAtualizado.level < CONFIG.NIVEL_MAX ? petAtualizado.level * 100 : null;
  const xpBar = xpMax ? buildXpBar(petAtualizado.xp, xpMax) : '👑 *NÍVEL MÁXIMO*';
  const nivelMsg = petAtualizado.level > (pet.level ?? 1) ? `\n\n🎉 *${petAtualizado.name}* chegou ao nível *${petAtualizado.level}*!` : '';
  const habilidadeMsg = desbloqueios.length ? `\n🔓 Habilidade${desbloqueios.length > 1 ? 's' : ''} desbloqueada${desbloqueios.length > 1 ? 's' : ''}: ${desbloqueios.join(', ')}` : '';
  const brinquedoMsg = itemBrinquedo ? ` com *${textoItemPet(itemBrinquedo.chave)}*` : '';
  return replyWithPetImage(sock, jid, msg, petAtualizado,
    `🎾 Você brincou com *${petAtualizado.name}*${brinquedoMsg}!\n\n` +
    `😊 Felicidade: *${petAtualizado.happiness}%*\n⚡ Energia: *${petAtualizado.energy}%*\n` +
    `🍽️ Fome: *${petAtualizado.fullness}%*\n❤️ Saúde: *${petAtualizado.health ?? 100}%*\n` +
    `🏆 Nível: *${petAtualizado.level}/${CONFIG.NIVEL_MAX}*\n✨ XP: +${xpGanho} ${xpBar}${nivelMsg}${habilidadeMsg}`,
    { context: 'brincar' }
  );
}

// --------------- !curar -------------------------------------

/**
 * Usa um remédio do inventário para recuperar energia (+50) e felicidade (+20) do pet.
 */
async function handleCurarPet(sock, msg, jid) {
  const userId = await getUserId(msg, jid);
  if (!userId) return;
  const espera = checkCooldown(`${userId}:${jid}`, 'curar', CONFIG.COOLDOWN_CURAR);
  if (espera > 0) return reply(sock, jid, msg, `⏳ Aguarde *${formatarTempo(espera)}* para curar novamente!`);

  let pet;
  try { pet = await getPet(userId, jid); }
  catch (err) {
    console.error('[curar] Erro ao buscar pet:', err);
    return reply(sock, jid, msg, '❌ Erro interno ao buscar seu personagem. Tente novamente!');
  }
  if (!pet?.name) return reply(sock, jid, msg, '⚠️ Você não tem um personagem ativo neste grupo.');
  if ((pet.health ?? 100) >= 100 && (pet.energy ?? 0) >= 100 && (pet.happiness ?? 0) >= 100) {
    clearCooldown(`${userId}:${jid}`, 'curar');
    return reply(sock, jid, msg, `✅ *${pet.name}* já está completamente saudável!`);
  }

  let item;
  try { item = await consumirItemPet(userId, jid, ['remedio']); }
  catch (err) {
    clearCooldown(`${userId}:${jid}`, 'curar');
    console.error('[curar] Erro ao consumir remédio:', err);
    return reply(sock, jid, msg, '❌ Não consegui acessar seu estoque de remédios.');
  }
  if (!item) {
    clearCooldown(`${userId}:${jid}`, 'curar');
    return reply(sock, jid, msg, '❌ Você não tem Remédio Geral! Compre na *!lojapet*.');
  }

  const atualizado = comTimestamp({
    ...pet,
    health: clamp((pet.health ?? 100) + 50, 1),
    energy: clamp((pet.energy ?? 0) + 25),
    happiness: clamp((pet.happiness ?? 0) + 10),
  });
  try { await savePet(userId, jid, atualizado); }
  catch (err) {
    try { await devolverItemPet(userId, jid, item); }
    catch (rollbackErr) { console.error('[curar] Falha ao devolver remédio:', rollbackErr); }
    clearCooldown(`${userId}:${jid}`, 'curar');
    console.error('[curar] Erro ao salvar pet:', err);
    return reply(sock, jid, msg, '❌ Erro interno ao salvar a cura. O remédio foi devolvido quando possível.');
  }

  return replyWithPetImage(sock, jid, msg, atualizado,
    `💊 Você tratou *${atualizado.name}*!\n❤️ Saúde: *${atualizado.health}%*\n⚡ Energia: *${atualizado.energy}%*\n😊 Felicidade: *${atualizado.happiness}%*`,
    { context: 'curar' }
  );
}

module.exports = { handleAlimentarPet, handleBrincarPet, handleCurarPet };
