'use strict';

const path          = require('path');
const CarteiraGrupo = require(path.join(__dirname, '..', '..', '..', 'models', 'CarteiraGrupo'));
const { resolverJidCarteira } = require(path.join(__dirname, '..', '..', '..', 'utils', 'carteira'));
const { resolveDisplayName } = require('../../../utils/identity');
const { prefixoDoComando, enviarAjudaTico } = require('../../../utils/tico-help');
const { normalizarNomeComando, resolverChaveCatalogo, extrairArgumentosComando } = require('../../../utils/commandItem');
const { obterEstagioPet } = require('../../../utils/petNeeds');

const {
  replyWithPetImage,
  getUserId,
  reply,
  clamp,
  comTimestamp,
  extrairMencao,
  aplicarExperienciaPet,
} = require('./comum');
const { checkCooldown, clearCooldown, formatarTempo } = require('./cooldowns');
const { getPet, savePet, getPetCollection } = require('./persistencia');
const { consumirItemPet, devolverItemPet, textoItemPet } = require('./itens');

async function handleSelecionarPet(sock, msg, jid, caption = '') {
  const userId = await getUserId(msg, jid);
  if (!userId) return;
  const nomeBusca = caption.replace(/^[!.,/]\s*(?:petselecionar|ativarpet)\s*/i, '').trim().replace(/^['"]|['"]$/g, '');
  if (!nomeBusca) {
    return enviarAjudaTico(sock, msg, jid, {
      comando: 'ativarpet',
      prefixo: prefixoDoComando(caption, 'ativarpet'),
      titulo: 'ESCOLHER SEU PERSONAGEM',
      descricao: 'Selecione como personagem ativo um integrante da sua coleção deste grupo.',
      formato: '<número da coleção>',
      exemplos: ['1', '2', '3'],
      observacoes: ['Consulte sua coleção com pets e use o nome exibido nela.', 'O nome pode ser informado completo ou por um trecho que identifique apenas um personagem.'],
      relacionados: [prefixoDoComando(caption, 'ativarpet') + 'colecaopet', prefixoDoComando(caption, 'ativarpet') + 'statuspet'],
    });
  }
  try {
    const colecao = await getPetCollection(userId, jid);
    const normalizar = normalizarNomeComando;
    const porNumero = /^\d+$/.test(nomeBusca) ? colecao[Number(nomeBusca) - 1] : null;
    const exatos = colecao.filter(p => normalizar(p.name) === normalizar(nomeBusca));
    const parciais = colecao.filter(p => normalizar(p.name).includes(normalizar(nomeBusca)));
    const pet = porNumero || exatos[0] || (parciais.length === 1 ? parciais[0] : null);
    if (!pet) return reply(sock, jid, msg, parciais.length > 1 ? '⚠️ Há vários personagens com esse trecho de nome. Informe o nome completo.' : `❌ Você não tem *${nomeBusca}* na coleção deste grupo. Use *!colecaopet*.`);
    await savePet(userId, jid, pet);
    return replyWithPetImage(sock, jid, msg, pet, `✅ *${pet.name}* agora é seu personagem ativo!\n\nUse *!statuspet* para consultar os atributos.`, { context: 'selecionar' });
  } catch (err) {
    console.error('[petselecionar] Erro:', err);
    return reply(sock, jid, msg, '❌ Não foi possível trocar o personagem ativo. Tente novamente.');
  }
}

async function handleBanharPet(sock, msg, jid) {
  const userId = await getUserId(msg, jid);
  if (!userId) return;
  const pet = await getPet(userId, jid).catch(err => { console.error('[banhar] Erro ao buscar pet:', err); return null; });
  if (!pet?.name) return reply(sock, jid, msg, '⚠️ Você não tem um personagem ativo neste grupo.');
  if ((pet.hygiene ?? 100) >= 100) return reply(sock, jid, msg, `🧼 *${pet.name}* já está limpinho!`);
  let item;
  try { item = await consumirItemPet(userId, jid, ['shampoo', 'sabonete']); }
  catch (err) { console.error('[banhar] Erro ao consumir higiene:', err); }
  if (!item) return reply(sock, jid, msg, '❌ Você precisa de Shampoo Especial ou Sabonete Pet. Compre na *!lojapet*.');
  const higiene = item.chave === 'shampoo' ? 70 : 40;
  const atualizado = comTimestamp({ ...pet, hygiene: clamp((pet.hygiene ?? 0) + higiene), happiness: clamp((pet.happiness ?? 0) + 5) });
  try { await savePet(userId, jid, atualizado); }
  catch (err) {
    await devolverItemPet(userId, jid, item).catch(e => console.error('[banhar] Falha no estorno:', e));
    return reply(sock, jid, msg, '❌ Não foi possível salvar o banho. O item foi devolvido quando possível.');
  }
  return replyWithPetImage(sock, jid, msg, atualizado, `🧼 *${atualizado.name}* tomou banho com ${textoItemPet(item.chave)}!\n✨ Higiene: *${atualizado.hygiene}%*\n😊 Felicidade: *${atualizado.happiness}%*`, { context: 'banhar' });
}

async function handleVacinarPet(sock, msg, jid) {
  const userId = await getUserId(msg, jid);
  if (!userId) return;
  const pet = await getPet(userId, jid).catch(err => { console.error('[vacinar] Erro ao buscar pet:', err); return null; });
  if (!pet?.name) return reply(sock, jid, msg, '⚠️ Você não tem um personagem ativo neste grupo.');
  if ((pet.health ?? 100) >= 100 && pet.lastVaccinatedAt && Date.now() - new Date(pet.lastVaccinatedAt).getTime() < 30 * 24 * 60 * 60 * 1000) {
    return reply(sock, jid, msg, `✅ *${pet.name}* já está saudável e vacinado recentemente.`);
  }
  let item;
  try { item = await consumirItemPet(userId, jid, ['vacina']); }
  catch (err) { console.error('[vacinar] Erro ao consumir vacina:', err); }
  if (!item) return reply(sock, jid, msg, '❌ Você não tem Vacina! Compre na *!lojapet*.');
  const atualizado = comTimestamp({ ...pet, health: clamp((pet.health ?? 100) + 45, 1), lastVaccinatedAt: new Date() });
  try { await savePet(userId, jid, atualizado); }
  catch (err) {
    await devolverItemPet(userId, jid, item).catch(e => console.error('[vacinar] Falha no estorno:', e));
    return reply(sock, jid, msg, '❌ Não foi possível registrar a vacinação. O item foi devolvido quando possível.');
  }
  return replyWithPetImage(sock, jid, msg, atualizado, `💉 *${atualizado.name}* foi vacinado!\n❤️ Saúde: *${atualizado.health}%*\n📅 Vacinação registrada.`, { context: 'vacinar' });
}

async function handleEquiparPet(sock, msg, jid, caption = '') {
  const userId = await getUserId(msg, jid);
  if (!userId) return;
  const digitado = extrairArgumentosComando(caption, 'equiparpet');
  const catalogoAcessorios = { coleira: { nome: 'Coleira Colorida' }, coleiraouro: { nome: 'Coleira de Ouro' }, bandana: { nome: 'Bandana' }, coroa: { nome: 'Coroa Pet' } };
  const chave = resolverChaveCatalogo(digitado, catalogoAcessorios);
  if (!chave) return reply(sock, jid, msg, `⚠️ Informe um acessório: *${Object.values(catalogoAcessorios).map(i => i.nome).join('*, *')}*.`);
  const pet = await getPet(userId, jid).catch(() => null);
  if (!pet?.name) return reply(sock, jid, msg, '⚠️ Você não tem um personagem ativo neste grupo.');
  if ((pet.accessories || []).includes(chave)) return reply(sock, jid, msg, `🎀 *${pet.name}* já está usando ${textoItemPet(chave)}.`);
  const item = await consumirItemPet(userId, jid, [chave]).catch(err => { console.error('[equiparpet] Erro no inventário:', err); return null; });
  if (!item) return reply(sock, jid, msg, `❌ Você não possui ${textoItemPet(chave)} neste grupo. Compre na *!lojapet*.`);
  const atualizado = comTimestamp({ ...pet, accessories: [...(pet.accessories || []), chave] });
  try { await savePet(userId, jid, atualizado); }
  catch (err) {
    await devolverItemPet(userId, jid, item).catch(e => console.error('[equiparpet] Falha no estorno:', e));
    return reply(sock, jid, msg, '❌ Não foi possível equipar o acessório. O item foi devolvido quando possível.');
  }
  return replyWithPetImage(sock, jid, msg, atualizado, `🎀 *${pet.name}* agora está usando *${textoItemPet(chave)}*!\nAcessórios: ${(atualizado.accessories || []).map(textoItemPet).join(', ')}`, { context: 'equipar' });
}

async function handleDesequiparPet(sock, msg, jid, caption = '') {
  const userId = await getUserId(msg, jid);
  if (!userId) return;
  const digitado = extrairArgumentosComando(caption, 'desequiparpet');
  const catalogoAcessorios = { coleira: { nome: 'Coleira Colorida' }, coleiraouro: { nome: 'Coleira de Ouro' }, bandana: { nome: 'Bandana' }, coroa: { nome: 'Coroa Pet' } };
  const chave = resolverChaveCatalogo(digitado, catalogoAcessorios);
  const pet = await getPet(userId, jid).catch(() => null);
  if (!pet?.name) return reply(sock, jid, msg, '⚠️ Você não tem um personagem ativo neste grupo.');
  const acessorios = pet.accessories || [];
  const item = acessorios.find(a => a === chave || textoItemPet(a).toLowerCase() === chave);
  if (!item) return reply(sock, jid, msg, `⚠️ *${pet.name}* não está usando esse acessório. Veja *!statuspet*.`);
  const atualizado = comTimestamp({ ...pet, accessories: acessorios.filter(a => a !== item) });
  try {
    await savePet(userId, jid, atualizado);
    await CarteiraGrupo.updateOne({ idWhatsApp: userId, idGrupo: jid }, { $inc: { [`itensPets.${item}`]: 1 } });
  } catch (err) {
    console.error('[desequiparpet] Erro:', err);
    return reply(sock, jid, msg, '❌ Não foi possível devolver o acessório ao inventário.');
  }
  return reply(sock, jid, msg, `✅ *${textoItemPet(item)}* foi retirado de *${pet.name}* e devolvido ao inventário deste grupo.`);
}

async function handlePassearPet(sock, msg, jid) {
  const userId = await getUserId(msg, jid);
  if (!userId) return;
  const espera = checkCooldown(`${userId}:${jid}`, 'passear', 60 * 60 * 1000);
  if (espera > 0) return reply(sock, jid, msg, `⏳ *${formatarTempo(espera)}* para passear novamente.`);
  const pet = await getPet(userId, jid).catch(err => { console.error('[passear] Erro:', err); return null; });
  if (!pet?.name) { clearCooldown(`${userId}:${jid}`, 'passear'); return reply(sock, jid, msg, '⚠️ Você não tem um personagem ativo neste grupo.'); }
  if ((pet.energy ?? 0) < 15 || (pet.fullness ?? 0) < 10) { clearCooldown(`${userId}:${jid}`, 'passear'); return reply(sock, jid, msg, `⚠️ *${pet.name}* precisa descansar ou comer antes do passeio.`); }
  const { pet: comXp, desbloqueios } = aplicarExperienciaPet(pet, 25 * (pet.xpMult ?? 1));
  const atualizado = comTimestamp({ ...comXp, energy: clamp(pet.energy - 10), fullness: clamp(pet.fullness - 5), happiness: clamp(pet.happiness + 12) });
  const encontrou = Math.random() < 0.25;
  try {
    await savePet(userId, jid, atualizado);
    if (encontrou) await CarteiraGrupo.updateOne({ idWhatsApp: userId, idGrupo: jid }, { $inc: { 'itensPets.racao': 1 } });
  } catch (err) { console.error('[passear] Erro ao registrar passeio:', err); return reply(sock, jid, msg, '❌ Não foi possível concluir o passeio.'); }
  return replyWithPetImage(sock, jid, msg, atualizado,
    `🌳 Você passeou com *${atualizado.name}*!\n😊 Felicidade: *${atualizado.happiness}%*\n⚡ Energia: *${atualizado.energy}%*\n✨ XP: +25` +
    (encontrou ? '\n🎁 Vocês encontraram uma Ração Normal no caminho!' : '') +
    (desbloqueios.length ? `\n🔓 Habilidade${desbloqueios.length > 1 ? 's' : ''} desbloqueada${desbloqueios.length > 1 ? 's' : ''}: ${desbloqueios.join(', ')}` : ''),
    { context: 'passear' }
  );
}

async function handleTreinarPet(sock, msg, jid) {
  const userId = await getUserId(msg, jid);
  if (!userId) return;
  const espera = checkCooldown(`${userId}:${jid}`, 'treinar', 30 * 60 * 1000);
  if (espera > 0) return reply(sock, jid, msg, `⏳ Aguarde *${formatarTempo(espera)}* para treinar novamente.`);
  const pet = await getPet(userId, jid).catch(err => { console.error('[treinar] Erro:', err); return null; });
  if (!pet?.name) { clearCooldown(`${userId}:${jid}`, 'treinar'); return reply(sock, jid, msg, '⚠️ Você não tem um personagem ativo neste grupo.'); }
  if ((pet.energy ?? 0) < 25 || (pet.fullness ?? 0) < 15) { clearCooldown(`${userId}:${jid}`, 'treinar'); return reply(sock, jid, msg, `⚠️ *${pet.name}* precisa de energia e comida para treinar.`); }
  const { pet: comXp, desbloqueios } = aplicarExperienciaPet(pet, 35 * (pet.xpMult ?? 1));
  const atualizado = comTimestamp({ ...comXp, energy: clamp(pet.energy - 20), fullness: clamp(pet.fullness - 10), happiness: clamp(pet.happiness + 5) });
  try { await savePet(userId, jid, atualizado); }
  catch (err) { console.error('[treinar] Erro ao salvar:', err); return reply(sock, jid, msg, '❌ Não foi possível salvar o treino.'); }
  return replyWithPetImage(sock, jid, msg, atualizado,
    `🏋️ *${atualizado.name}* terminou o treino!\n🏆 Nível: *${atualizado.level}*\n✨ XP: *${atualizado.xp}*\n⚡ Energia: *${atualizado.energy}%*` +
    (desbloqueios.length ? `\n🔓 Habilidade${desbloqueios.length > 1 ? 's' : ''} desbloqueada${desbloqueios.length > 1 ? 's' : ''}: ${desbloqueios.join(', ')}` : ''),
    { context: 'treinar' }
  );
}

async function handleVisitarPet(sock, msg, jid, caption = '') {
  const alvoRaw = extrairMencao(msg, caption);
  if (!alvoRaw) return reply(sock, jid, msg, '⚠️ Marque a pessoa cujo personagem deseja visitar. Exemplo: *!visitarpet @pessoa*');
  const alvoId = await resolverJidCarteira(alvoRaw, jid);
  const pet = await getPet(alvoId, jid).catch(err => { console.error('[visitarpet] Erro:', err); return null; });
  if (!pet?.name) return reply(sock, jid, msg, '😕 Essa pessoa não tem um personagem ativo neste grupo.');
  const nomeDono = await resolveDisplayName(alvoId, sock, {}, { fallback: 'Jogador' });
  return replyWithPetImage(sock, jid, msg, pet,
    `👋 Você visitou o personagem de *${nomeDono}*!\n🐾 *${pet.name}* (${pet.rarity ?? 'COMUM'})\n🏆 Nível ${pet.level ?? 1} • ${obterEstagioPet(pet)}\n😊 ${pet.happiness ?? 0}% • ⚡ ${pet.energy ?? 0}% • ❤️ ${pet.health ?? 100}%`,
    { context: 'visitar' }
  );
}

module.exports = {
  handleSelecionarPet,
  handleBanharPet,
  handleVacinarPet,
  handleEquiparPet,
  handleDesequiparPet,
  handlePassearPet,
  handleTreinarPet,
  handleVisitarPet,
};
