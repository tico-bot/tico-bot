'use strict';

const { gerarPetId } = require('../../../utils/petNeeds');
const { gerarAtributosIniciais } = require('../../../utils/petRpg');
const { sendNativeFlowList } = require('../../utilidade/play-interactive');
const PetSpawn = require('../../../models/PetSpawn');

const {
  CONFIG,
  PERSONAGENS,
  RARIDADES_PET,
  PET_SYSTEM,
  replyWithPetImage,
  sortearRaridadePet,
  RARITY_EMOJI,
  getUserId,
  formatarMensagemPet,
  reply,
} = require('./comum');
const { addPetToCollection } = require('./persistencia');
const { consumirItemPet, devolverItemPet, resolverBolaCaptura } = require('./itens');

// ─── ESTADO EM MEMÓRIA ────────────────────────────────────────────────────────
const spawnedPets = new Map();

/**
 * Spawna um novo pet selvagem para um grupo.
 * Remove o spawn automaticamente após 1 hora.
 * @param {string} jid — JID do grupo
 * @returns {object} dados do spawn
 */
function spawnNovoPet(jid) {
  const raridade = sortearRaridadePet();
  const personagem = PERSONAGENS[Math.floor(Math.random() * PERSONAGENS.length)];
  const spawn = { type: personagem.type, rarity: raridade.rarity, spawnedAt: Date.now() };

  spawnedPets.set(jid, spawn);

  // Só remove se ainda for este mesmo spawn (evita apagar spawn mais recente)
  setTimeout(() => {
    if (spawnedPets.get(jid)?.spawnedAt === spawn.spawnedAt) {
      spawnedPets.delete(jid);
    }
  }, 60 * 60 * 1000);

  return spawn;
}

/**
 * Retorna o spawn ativo de um grupo, ou null se não houver.
 * @param {string} jid
 * @returns {object|null}
 */
function getSpawnAtivo(jid) {
  return spawnedPets.get(jid) ?? null;
}

// --------------- !capturar ----------------------------------

/**
 * Captura o personagem que está ativo no grupo (jid).
 * Falha se o usuário já tiver um personagem ou se não houver spawn ativo.
 */
async function handleCapturarPet(sock, msg, jid, caption = '', interfaceOptions = {}) {
  const userId = await getUserId(msg, jid);
  if (!userId) return;
  const argumentoBolaDigitado = caption.replace(/^[!.,/]\s*(?:capturapet|capturar)\b/i, '').trim().toLowerCase();
  const argumentoNormalizado = resolverBolaCaptura(argumentoBolaDigitado);
  const usarBolaPadrao = argumentoNormalizado === 'padrao';
  const argumentoBola = usarBolaPadrao ? '' : argumentoNormalizado;
  const bolasCaptura = {
    pokebola: { bonus: 0.10, nome: 'Esfera Íris' },
    superbola: { bonus: 0.20, nome: 'Esfera Aurora' },
    ultrabola: { bonus: 0.35, nome: 'Esfera Eclipse' },
  };
  if (argumentoBola && !bolasCaptura[argumentoBola]) {
    return reply(sock, jid, msg, '⚠️ Esfera inválida. Use *!capturapet iris*, *!capturapet aurora* ou *!capturapet eclipse*.');
  }

  // MongoDB é a fonte da verdade; o cache local pode estar desatualizado.
  let spawn;
  try {
    const registroSpawn = await PetSpawn.findOne({ idGrupo: jid }).select('personagemAtivo').lean();
    const ativo = registroSpawn?.personagemAtivo;
    if (ativo?.type && ativo?.rarity && ativo?.spawnedAt && Date.now() - ativo.spawnedAt < 60 * 60 * 1000) {
      spawn = { type: ativo.type, rarity: ativo.rarity, spawnedAt: ativo.spawnedAt };
      spawnedPets.set(jid, spawn);
    }
  } catch (err) {
    console.error('[capturar] Erro ao buscar personagem ativo:', err.message || err);
    return reply(sock, jid, msg, '❌ Não consegui verificar o personagem agora. Tente novamente.');
  }
  if (!spawn) {
    spawnedPets.delete(jid);
    return reply(sock, jid, msg, '❌ Nenhum personagem apareceu por aqui ainda. Aguarde o próximo personagem!');
  }

  const def = PET_SYSTEM[spawn.type];
  const rarityDef = RARIDADES_PET.find(r => r.rarity === spawn.rarity) || RARIDADES_PET[0];
  if (!def) {
    console.error(`[capturar] Tipo de personagem desconhecido: ${spawn.type}`);
    return reply(sock, jid, msg, '❌ Erro interno: personagem inválido.');
  }

  if (interfaceOptions?.modoInterface === 'interativo' && !argumentoBolaDigitado) {
    const enviado = await sendNativeFlowList(sock, jid, {
      title: '🐾 CAPTURA DE PERSONAGEM',
      subtitle: def.nome + ' · ' + spawn.rarity,
      bodyText: formatarMensagemPet([
        '🌿 *UM PERSONAGEM APARECEU NO GRUPO!*',
        '',
        def.emoji + ' *Personagem:* ' + def.nome,
        '⭐ *Raridade:* ' + spawn.rarity,
        '📖 *Descrição:* ' + def.desc,
        '',
        '🎯 *CHANCE DE CAPTURA*',
        'Sem bola especial: ' + Math.round((rarityDef.catchRate ?? 0.5) * 100) + '% de chance nesta raridade.',
        'Esfera Íris: +10 pontos percentuais.',
        'Esfera Aurora: +20 pontos percentuais.',
        'Esfera Eclipse: +35 pontos percentuais.',
        'A chance final pode chegar a 98%, mas nenhuma bola garante a captura.',
        '',
        '🎒 *SOBRE OS ITENS*',
        'A bola especial escolhida é consumida quando a tentativa é realizada. Se outro jogador reservar o personagem primeiro, o item é devolvido quando possível.',
        '',
        '📲 Escolhe uma opção abaixo. Só uma pessoa poderá capturar este personagem.',
      ].join('\n')),
      footer: 'Tico Pets · A captura depende da raridade e da bola escolhida',
      buttonTitle: 'Escolher bola',
      sections: [{
        title: 'Método de captura',
        rows: [
          { title: 'Capturar sem especial', description: 'Sem consumir item adicional', id: 'tico:pet:catch:normal' },
          { title: 'Esfera Íris', description: '+10% de chance · consome 1 unidade', id: 'tico:pet:catch:pokebola' },
          { title: 'Esfera Aurora', description: '+20% de chance · consome 1 unidade', id: 'tico:pet:catch:superbola' },
          { title: 'Esfera Eclipse', description: '+35% de chance · consome 1 unidade', id: 'tico:pet:catch:ultrabola' },
        ],
      }],
    }).catch(error => {
      console.warn('[capturar] Não foi possível enviar as opções de captura:', error.message);
      return false;
    });
    if (enviado) return;
  }

  // A bola é opcional. Quando escolhida, é consumida apenas se houver um encontro disponível.
  let itemCaptura = null;
  const bonusCaptura = argumentoBola ? bolasCaptura[argumentoBola].bonus : 0;
  if (argumentoBola) {
    try { itemCaptura = await consumirItemPet(userId, jid, [argumentoBola]); }
    catch (err) { console.error('[capturar] Erro ao consumir bola:', err); }
    if (!itemCaptura) return reply(sock, jid, msg, `⚠️ Você não tem *${bolasCaptura[argumentoBola].nome}*. Compre na *!lojapet* ou tente capturar sem usar uma bola especial.`);
  }

  // O jogador pode colecionar vários personagens; apenas um fica ativo por vez.
  // 2. Reserva atomicamente o personagem: apenas uma captura pode vencer.
  let reservado;
  try {
    reservado = await PetSpawn.findOneAndUpdate(
      { idGrupo: jid, 'personagemAtivo.spawnedAt': spawn.spawnedAt },
      { $unset: { personagemAtivo: '' } },
      { returnDocument: 'before' }
    );
  } catch (err) {
    console.error('[capturar] Não foi possível reservar personagem:', err.message || err);
    await devolverItemPet(userId, jid, itemCaptura).catch(() => {});
    return reply(sock, jid, msg, '❌ Não consegui reservar o personagem. A bola foi devolvida quando possível.');
  }
  if (!reservado) {
    spawnedPets.delete(jid);
    await devolverItemPet(userId, jid, itemCaptura).catch(() => {});
    return reply(sock, jid, msg, '⚠️ Outro jogador já capturou ou reservou esse personagem. Sua bola foi devolvida.');
  }
  spawnedPets.delete(jid);

  // 3. Sistema de taxa de captura
  const taxasRaridade = { 'COMUM': 0.75, 'RARO': 0.50, 'ULTRA-RARO': 0.30, 'LENDÁRIO': 0.12 };
  const chanceBase = rarityDef.catchRate ?? taxasRaridade[spawn.rarity] ?? 0.50;
  const chanceSucesso = Math.min(0.98, chanceBase + bonusCaptura);

  if (Math.random() > chanceSucesso) {
    return replyWithPetImage(sock, jid, msg, def,
      `💨 *O PERSONAGEM FUGIU!*\n\nVocê tentou se aproximar de fininho, mas o *${def.nome}* se assustou e correu para longe! 🌲`,
      { context: 'capturar' }
    );
  }

  // 4. Instanciação do novo pet capturado
  const agora = new Date();
  const atributosIniciais = gerarAtributosIniciais(def, spawn.rarity);
  const novoPet = {
    petId:           gerarPetId(),
    type:            spawn.type,
    name:            def.nome,
    rarity:          spawn.rarity,
    ...atributosIniciais,
    xpMult:          rarityDef.xpMult,
    pontMult:        rarityDef.pontMult,
    level:           1,
    xp:              0,
    happiness:       50,
    energy:          100,
    fullness:        100,
    health:          100,
    hygiene:         100,
    accessories:     [],
    skills:          [],
    capturedAt:      agora,
    lastInteraction: agora,
    lastNeedsUpdate: agora,
  };

  try {
    await addPetToCollection(userId, jid, novoPet, { activateIfEmpty: true });
  } catch (err) {
    console.error('[capturar] Erro ao salvar pet:', err);
    await devolverItemPet(userId, jid, itemCaptura).catch(() => {});
    spawnedPets.set(jid, spawn);
    try {
      await PetSpawn.updateOne(
        { idGrupo: jid, $or: [{ personagemAtivo: null }, { 'personagemAtivo.spawnedAt': { $exists: false } }] },
        { $set: { personagemAtivo: spawn } }
      );
    } catch (restoreErr) { console.error('[capturar] Não foi possível restaurar personagem ativo:', restoreErr.message || restoreErr); }
    return reply(sock, jid, msg, '❌ Erro ao guardar o personagem. Tente novamente!');
  }

  // 5. Retorno visual de sucesso para o chat
  const emoji = RARITY_EMOJI[spawn.rarity] ?? '⭐';
  const limiteNivel = typeof CONFIG !== 'undefined' && CONFIG.NIVEL_MAX ? CONFIG.NIVEL_MAX : 100;

  return replyWithPetImage(sock, jid, msg, novoPet,
    `${emoji} *${def.nome} CAPTURADO!* (${spawn.rarity}) ${emoji}\n\n` +
    `${def.emoji} _"${def.desc}"_\n\n` +
    `🏆 Nível: *1* | ✨ XP: *0 / ${limiteNivel > 1 ? '100' : '—'}*\n` +
    `⚔️ Ataque: *${novoPet.attack}* | 🛡️ Defesa: *${novoPet.defense}* | 💨 Velocidade: *${novoPet.speed}*\n` +
    `🌟 Habilidade: *${novoPet.ability}*\n\n` +
    `📖 Use *!colecaopet* para ver sua coleção ou *!verpet 1* para abrir a ficha do personagem.`,
    { context: 'capturar' }
  );
}

module.exports = { spawnedPets, getSpawnAtivo, handleCapturarPet };
