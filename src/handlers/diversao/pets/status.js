'use strict';

const { isAdmin } = require('../../grupo/helpers');
const { getAlternateSenderJids } = require('../../../utils/identity');
const { obterEstagioPet } = require('../../../utils/petNeeds');
const { obterAtributosCombate } = require('../../../utils/petRpg');
const PetSpawn = require('../../../models/PetSpawn');

const {
  CONFIG,
  PET_SYSTEM,
  getPersonagem,
  getPetImage,
  RARITY_EMOJI,
  getUserId,
  formatarMensagemPet,
  reply,
  getHumor,
  buildXpBar,
} = require('./comum');
const { spawnedPets } = require('./captura');
const { _cooldownMap, formatarTempo } = require('./cooldowns');
const { getPet } = require('./persistencia');
const { textoItemPet } = require('./itens');
const { triggerSpawn, registerActiveGroup } = require('./agenda');

// !statuspet
async function handleStatusPet(sock, msg, jid, caption = '') {
  const userId = await getUserId(msg, jid);
  if (!userId) return;

  const prefixMatch = caption?.match(/^([!.,/])/);
  const prefix = prefixMatch ? prefixMatch[1] : '!';

  // ── Buscar pet ────────────────────────────────────────────
  let pet;
  try {
    pet = await getPet(userId, jid);
  } catch (err) {
    console.error('[statuspet] Erro ao buscar pet:', err);
    return reply(sock, jid, msg, '❌ Erro interno ao buscar seu personagem. Tente novamente!');
  }

  if (!pet?.name) {
    return reply(sock, jid, msg,
      `⚠️ Você ainda não tem um personagem.\n\n_Aguarde um surgimento e use *${prefix}capturapet* para tentar capturá-lo._`
    );
  }

  // ── Dados do pet ──────────────────────────────────────────
  const def   = getPersonagem(pet);
  const re    = RARITY_EMOJI[pet.rarity] ?? '⭐';
  const humor = getHumor(pet);
  const nivel = pet.level ?? 1;
  const xp    = pet.xp    ?? 0;

  // Nível máximo → barra cheia; caso contrário, XP até o próximo nível
  const xpMax = nivel < CONFIG.NIVEL_MAX ? nivel * 100 : null;
  const xpBar = xpMax !== null ? buildXpBar(xp, xpMax) : '👑 *NÍVEL MÁXIMO*';
  const statsCombate = obterAtributosCombate(pet, def);
  const vitorias = pet.battlesWon || 0;
  const derrotas = pet.battlesLost || 0;

  // ── Barra visual de atributos ─────────────────────────────
  const barraAtributo = (val) => {
    const v       = Math.max(0, Math.min(100, val ?? 0));
    const cheio   = Math.round(v / 10);
    const vazio   = 10 - cheio;
    const cor     = v >= 60 ? '🟩' : v >= 30 ? '🟨' : '🟥';
    return `${cor.repeat(cheio)}${'⬛'.repeat(vazio)} *${v}%*`;
  };

  // ── Cooldowns ─────────────────────────────────────────────
  const tempoRestante = (cmd, cooldownMs) => {
    const last  = _cooldownMap.get(`${userId}:${jid}:${cmd}`);
    if (!last) return '✅ Pronto';
    const resto = cooldownMs - (Date.now() - last);
    return resto > 0 ? `⏳ ${formatarTempo(resto)}` : '✅ Pronto';
  };

  const cdAlimentar = tempoRestante('alimentar', CONFIG.COOLDOWN_ALIMENTAR);
  const cdBrincar   = tempoRestante('brincar',   CONFIG.COOLDOWN_BRINCAR);
  const cdCurar     = tempoRestante('curar',     CONFIG.COOLDOWN_CURAR);

  // ── Alertas de estado crítico ─────────────────────────────
  const alertas = [];
  if ((pet.fullness  ?? 0) <= 20) alertas.push(`🍽️ _${pet.name} está com fome! Use *${prefix}alimentar*._`);
  if ((pet.energy    ?? 0) <= 20) alertas.push(`⚡ _${pet.name} está sem energia! Use *${prefix}curar*._`);
  if ((pet.happiness ?? 0) <= 20) alertas.push(`😟 _${pet.name} está triste! Use *${prefix}brincar*._`);
  if ((pet.health ?? 100) <= 30) alertas.push(`❤️ _${pet.name} está com a saúde baixa! Use *${prefix}curar* ou *${prefix}vacinar*._`);
  if ((pet.hygiene ?? 100) <= 25) alertas.push(`🧼 _${pet.name} precisa de um banho! Use *${prefix}banhar*._`);

  const alertaTexto = alertas.length > 0
    ? `\n⚠️ *AVISOS URGENTES:*\n${alertas.join('\n')}\n`
    : '';

  // ── Tempo desde última interação ──────────────────────────
  let ultimaInteracao = '_Nunca interagiu_';
  if (pet.lastInteraction) {
    const diffMs  = Date.now() - new Date(pet.lastInteraction).getTime();
    ultimaInteracao = diffMs < 60_000
      ? 'Agora há pouco'
      : `há ${formatarTempo(diffMs)}`;
  }

  // ── Montar resposta ───────────────────────────────────────
  const statusTexto =
    `📊 *STATUS DO PERSONAGEM*\n\n` +
    `🐾 *${PET_SYSTEM[pet.type] ? (pet.name || def.nome) : def.nome}* ${re}\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `📋 *Tipo    :* ${def.nome} (${pet.rarity ?? '?'})\n` +
    `🌱 *Estágio :* ${obterEstagioPet(pet)}\n` +
    `🌟 *Habilidade:* ${pet.ability || def.ability || 'Instinto de Batalha'}\n` +
    `🏆 *Nível   :* ${nivel}/${CONFIG.NIVEL_MAX}\n` +
    `✨ *XP      :* ${xpBar}\n` +
    `⚔️ *Ataque  :* ${statsCombate.attack} | 🛡️ *Defesa:* ${statsCombate.defense}\n` +
    `💨 *Velocidade:* ${statsCombate.speed}\n` +
    `🥇 *Vitórias:* ${vitorias} | 💔 *Derrotas:* ${derrotas} | 🤝 *Empates:* ${pet.battlesDrawn || 0}\n` +
    `🕒 *Última  :* ${ultimaInteracao}\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `❤️ *Saúde:* ${barraAtributo(pet.health ?? 100)}\n` +
    `⚡ *Energia:* ${barraAtributo(pet.energy ?? 100)}\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `⏱️ *Cooldowns:*\n` +
    `  🍖 Alimentar : ${cdAlimentar}\n` +
    `  🎾 Brincar   : ${cdBrincar}\n` +
    `  💊 Curar     : ${cdCurar}\n` +
    `━━━━━━━━━━━━━━━━━━` +
    alertaTexto +
    (alertaTexto ? '' : '\n') +
    `📌 *Comandos:*\n` +
    `  *${prefix}alimentar* | *${prefix}brincar* | *${prefix}curar*\n` +
    `  *${prefix}banhar* | *${prefix}vacinar* | *${prefix}passear* | *${prefix}treinar*\n` +
    `  *${prefix}enviartreino <número>* | *${prefix}treinoativo* | *${prefix}resgatartreino*\n` +
    `  *${prefix}ativarpet* | *${prefix}verpet* | *${prefix}buscarpet*\n` +
    `  *${prefix}equiparpet* | *${prefix}desequiparpet*\n` +
    `  *${prefix}renomearpet* | *${prefix}abrigo deixar*` +
    (pet.accessories?.length ? `\n🎀 *Acessórios:* ${pet.accessories.map(textoItemPet).join(', ')}` : '');
  return sock.sendMessage(jid, {
    image: getPetImage(def),
    caption: formatarMensagemPet(statusTexto),
  }, { quoted: msg });
}

// ─── !pet on / !pet off ───────────────────────────────────────────────────────
//
// Liga ou desliga o spawn automático de pets selvagens no grupo.
// Apenas admins podem usar. Quando desativado, o cicloSpawn pula o grupo
// mesmo que ele esteja em activeGroups.
//
// Persistido no MongoDB (model PetSpawn) para sobreviver a reinícios.
// ────────────────────────────────────────────────────────────────────────────

// !pet on / !pet off / !pet status
async function handlePetToggle(sock, msg, jid, caption = '') {
  if (!jid?.endsWith('@g.us')) {
    return reply(sock, jid, msg, '⚠️ Este comando só pode ser usado em grupos.');
  }

  // ── Extrai o argumento (on/off/status) ─────────────────────
  // Remove o prefixo (!, ., /, ,) + "pet" + espaços, deixando só o argumento
  const arg = caption
    .replace(/^[!.,/]\s*pet\b/i, '')
    .trim()
    .toLowerCase();

  if (!['on', 'off', 'status', 'spawn'].includes(arg)) {
    return reply(sock, jid, msg,
      `⚠️ Uso incorreto!\n\n` +
      `*!pet on* — ativa o spawn automático neste grupo\n` +
      `*!pet off* — desativa o spawn automático neste grupo\n` +
      `*!pet status* — vê o status atual\n` +
      `*!pet spawn* — admin pode invocar um pet manualmente, inclusive na pausa noturna`
    );
  }

  // ── Status: qualquer membro pode consultar ──────────────────
  if (arg === 'status') {
    let registro;
    try {
      registro = await PetSpawn.findOne({ idGrupo: jid }).select('spawnAtivo').lean();
    } catch (err) {
      console.error('[handlePetToggle] Erro ao buscar status:', err.message);
      return reply(sock, jid, msg, '❌ Erro ao consultar status. Tente novamente!');
    }

    const ativo = registro?.spawnAtivo === true; // default false se nunca configurado
    return reply(sock, jid, msg,
      `🐾 *SPAWN DE PETS — STATUS*\n\n` +
      `${ativo ? '✅ *Ativado*' : '❌ *Desativado*'} neste grupo.\n\n` +
      `_Use *!pet ${ativo ? 'off' : 'on'}* para ${ativo ? 'desativar' : 'ativar'}._`
    );
  }

  // ── Ligar/Desligar exige admin ───────────────────────────────
  const senderJid = msg.key.participant || msg.key.remoteJid;
  if (!senderJid) {
    return reply(sock, jid, msg, '❌ Não foi possível identificar quem enviou o comando.');
  }

  const souAdmin = await isAdmin(sock, jid, senderJid, getAlternateSenderJids(msg));

  if (!souAdmin) {
    return reply(sock, jid, msg, '❌ Apenas administradores podem usar este comando!');
  }

  if (arg === 'spawn') {
    if (spawnedPets.has(jid)) {
      return reply(sock, jid, msg, 'Já existe um personagem neste grupo. Capture-o antes de invocar outro.');
    }
    const enviado = await triggerSpawn(sock, jid);
    if (!enviado) {
      return reply(sock, jid, msg, '❌ Não foi possível invocar o personagem. Tente novamente.');
    }
    try {
      await PetSpawn.findOneAndUpdate(
        { idGrupo: jid },
        { $set: { ultimoSpawn: new Date() }, $inc: { totalSpawns: 1 } },
        { upsert: true }
      );
    } catch (err) {
      console.error('[handlePetToggle] Pet invocado, mas falhou ao registrar horário:', err.message);
    }
    return reply(sock, jid, msg, '✅ Personagem invocado manualmente pelo administrador!');
  }

  const novoEstado = arg === 'on';

  // ── Upsert direto com findOneAndUpdate + retorno do doc anterior ──
  // Evita race condition entre "ler estado atual" e "escrever novo estado"
  // (dois admins clicando ao mesmo tempo não geram leituras desatualizadas).
  let docAnterior;
  try {
    docAnterior = await PetSpawn.findOneAndUpdate(
      { idGrupo: jid },
      { $set: { spawnAtivo: novoEstado } },
      { upsert: true, returnDocument: 'before' } // new:false retorna o doc ANTES da atualização
    ).select('spawnAtivo').lean();
  } catch (err) {
    console.error('[handlePetToggle] Erro ao salvar:', err.message);
    return reply(sock, jid, msg, '❌ Erro interno ao salvar configuração. Tente novamente!');
  }

  const estadoAnterior = docAnterior?.spawnAtivo === true; // default false se documento não existia
  if (estadoAnterior === novoEstado) {
    return reply(sock, jid, msg,
      `ℹ️ O spawn de pets já está *${novoEstado ? 'ativado' : 'desativado'}* neste grupo!`
    );
  }

  if (novoEstado) {
    registerActiveGroup(jid); // garante que volta a ser monitorado pelo scheduler
  }

  return reply(sock, jid, msg,
    novoEstado
      ? `✅ *Spawn de pets ATIVADO* neste grupo! 🐾\n\n_Pets selvagens voltarão a aparecer periodicamente._`
      : `❌ *Spawn de pets DESATIVADO* neste grupo.\n\n_Nenhum pet selvagem vai mais aparecer aqui até reativar com *!pet on*._`
  );
}

module.exports = { handleStatusPet, handlePetToggle };
