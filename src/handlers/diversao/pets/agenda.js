'use strict';
const {petsLegadoAtivo,comandoPetLegado,mensagemPetLegado,itemPetLegado}=require('../../../config/tico-creatures/legado');

const path          = require('path');
const Usuario       = require(path.join(__dirname, '..', '..', '..', 'models', 'Usuario'));
const CarteiraGrupo = require(path.join(__dirname, '..', '..', '..', 'models', 'CarteiraGrupo'));
const { limparPetsExpiradosDoAbrigo } = require('../../../utils/petShelter');
const GrupoConfig = require('../../../models/GrupoConfig');
const { enviarMensagemSemCartao } = require('../tico-ui');
const PetSpawn = require('../../../models/PetSpawn');
const { agoraLocal, TZ: FUSO_PET } = require('../../../utils/tempo');

const {
  PERSONAGENS,
  RARIDADES_PET,
  PET_SYSTEM,
  getPetImage,
  sortearRaridadePet,
  RARITY_EMOJI,
  formatarMensagemPet,
} = require('./comum');
const { spawnedPets } = require('./captura');

// ─── TRIGGER MANUAL (compatibilidade + uso interno do scheduler) ──────────────

// ─── SPAWN DE PETS ────────────────────────────────────────────────────────────

/**
 * Dispara um spawn de pet selvagem num grupo.
 * Retorna true em sucesso, false em falha (sem lançar exceção).
 */
async function grupoPodeReceberSpawn(groupJid) {
  if(!petsLegadoAtivo())return false;
  const config = await GrupoConfig.findOne({ idGrupo: groupJid }).select('botAtivo').lean();
  // Grupo sem configuração ainda segue o padrão do roteador: bot ligado.
  return config?.botAtivo !== false;
}

async function triggerSpawn(sock, groupJid) {
  let spawn;
  try {
    // O scheduler deve respeitar /bot off, mesmo que !pet on continue configurado.
    if (!(await grupoPodeReceberSpawn(groupJid))) {
      console.log(`[triggerSpawn] Bot desligado em ${groupJid}; spawn cancelado.`);
      return false;
    }

    // Garante o documento e reivindica o espaço apenas se não houver personagem válido.
    await PetSpawn.obterOuCriar(groupJid);
    const agora = Date.now();
    spawn = {
      type: PERSONAGENS[Math.floor(Math.random() * PERSONAGENS.length)].type,
      rarity: sortearRaridadePet().rarity,
      spawnedAt: agora,
    };
    const reivindicado = await PetSpawn.findOneAndUpdate(
      {
        idGrupo: groupJid,
        $or: [
          { personagemAtivo: null },
          { 'personagemAtivo.spawnedAt': { $exists: false } },
          { 'personagemAtivo.spawnedAt': { $lte: agora - 60 * 60 * 1000 } },
        ],
      },
      { $set: { personagemAtivo: spawn } },
      { returnDocument: 'after' }
    );
    if (!reivindicado) {
      console.log(`[triggerSpawn] Já existe personagem ativo em ${groupJid}; spawn ignorado.`);
      return false;
    }
    spawnedPets.set(groupJid, spawn);
    setTimeout(() => {
      if (spawnedPets.get(groupJid)?.spawnedAt === spawn.spawnedAt) spawnedPets.delete(groupJid);
    }, 60 * 60 * 1000);
  } catch (err) {
    console.error('[triggerSpawn] Não foi possível reservar personagem ativo:', err.message || err);
    spawnedPets.delete(groupJid);
    return false;
  }
  const def   = PET_SYSTEM[spawn.type];
  const re    = RARITY_EMOJI[spawn.rarity] ?? '⭐';

  if (!def) {
    console.error(`[triggerSpawn] Tipo de pet inválido após spawn: "${spawn.type}"`);
    spawnedPets.delete(groupJid); // limpa spawn inválido
    return false;
  }

  // Evita anunciar caso /bot off tenha sido ativado durante a reserva do personagem.
  try {
    if (!(await grupoPodeReceberSpawn(groupJid))) {
      spawnedPets.delete(groupJid);
      await PetSpawn.updateOne(
        { idGrupo: groupJid, 'personagemAtivo.spawnedAt': spawn.spawnedAt },
        { $unset: { personagemAtivo: '' } }
      );
      console.log(`[triggerSpawn] Bot desligado durante a reserva em ${groupJid}; spawn cancelado.`);
      return false;
    }
  } catch (err) {
    spawnedPets.delete(groupJid);
    try {
      await PetSpawn.updateOne(
        { idGrupo: groupJid, 'personagemAtivo.spawnedAt': spawn.spawnedAt },
        { $unset: { personagemAtivo: '' } }
      );
    } catch (cleanupErr) {
      console.error('[triggerSpawn] Falha ao liberar reserva após erro de configuração:', cleanupErr.message || cleanupErr);
    }
    console.error('[triggerSpawn] Não foi possível confirmar se o bot está ligado:', err.message || err);
    return false;
  }

  // Mensagem varia levemente por raridade para dar mais impacto
  const abertura = {
    'COMUM':      '🌿 *UM PERSONAGEM APARECEU!* 🌿',
    'RARO':       '🌟 *UM PERSONAGEM RARO SURGIU DAS SOMBRAS!* 🌟',
    'ULTRA-RARO': '💎 *UM PERSONAGEM ULTRA-RARO EMERGIU!* 💎',
    'LENDÁRIO':   '👑 *UM PERSONAGEM LENDÁRIO DESCEU DOS CÉUS!* 👑',
  }[spawn.rarity] ?? '🌿 *UM PERSONAGEM APARECEU!* 🌿';

  try {
    await enviarMensagemSemCartao(sock, groupJid, {
      image: getPetImage(def),
      caption: formatarMensagemPet(
        `${abertura}\n\n` +
        `*${def.nome}* ${re} (${spawn.rarity})\n\n` +
        `⚡ Digite *!capturapet* para tentar capturar!\n` +
        `📊 Taxa de captura: *${Math.round((RARIDADES_PET.find(r => r.rarity === spawn.rarity)?.catchRate ?? 0.5) * 100)}%*\n` +
        `⏳ Vai embora em *1 hora*.\n\n` +
        `_Seja rápido — só um jogador pode capturá-lo!_`
      ),
    });
    return true;
  } catch (err) {
    console.error(`[triggerSpawn] Falha ao enviar mensagem para ${groupJid}:`, err.message ?? err);
    // Remove o spawn do mapa se não conseguiu nem avisar o grupo
    spawnedPets.delete(groupJid);
    try { await PetSpawn.updateOne({ idGrupo: groupJid, 'personagemAtivo.spawnedAt': spawn.spawnedAt }, { $unset: { personagemAtivo: '' } }); } catch (cleanupErr) { console.error('[triggerSpawn] Falha ao limpar personagem não enviado:', cleanupErr.message || cleanupErr); }
    return false;
  }
}

// ─── REGISTRO DE GRUPOS ATIVOS ────────────────────────────────────────────────

const activeGroups = new Set();

/**
 * Registra um grupo como ativo para receber spawns periódicos.
 * Idempotente — chamar múltiplas vezes com o mesmo JID não duplica.
 */
function registerActiveGroup(jid) {
  if(!petsLegadoAtivo())return;
  if (!jid?.endsWith('@g.us')) return; // ignora JIDs inválidos silenciosamente
  activeGroups.add(jid);
}

// ─── HELPERS DO SCHEDULER ─────────────────────────────────────────────────────

/**
 * Verifica se o socket está pronto para enviar mensagens.
 */
function isSockReady(sock) {
  return !!(sock?.user);
}

/**
 * Aguarda N milissegundos.
 */
const sleep = (ms) => new Promise(res => setTimeout(res, ms));

/**
 * Tenta disparar o spawn com retentativas em caso de falha de conexão.
 * Não lança exceção — erros são logados e absorvidos.
 *
 * @param {object} sock
 * @param {string} jid
 * @param {number} tentativas — máximo de tentativas (padrão 3)
 * @param {number} delayMs    — espera entre tentativas em ms (padrão 15s)
 */
async function tentarSpawnComRetry(sock, jid, tentativas = 3, delayMs = 15_000) {
  for (let i = 1; i <= tentativas; i++) {

    // Aguarda a conexão estar pronta antes de tentar
    if (!isSockReady(sock)) {
      console.warn(
        `[PetScheduler] Socket não pronto para ${jid} ` +
        `(tentativa ${i}/${tentativas}). Aguardando ${delayMs / 1000}s...`
      );
      await sleep(delayMs);
      continue;
    }

    const ok = await triggerSpawn(sock, jid);

    if (ok) {
      if (i > 1) console.log(`[PetScheduler] Spawn concluído para ${jid} na tentativa ${i}.`);
      return true;
    }

    // triggerSpawn retornou false — verifica se vale tentar de novo
    if (i < tentativas) {
      console.warn(
        `[PetScheduler] Spawn falhou para ${jid} ` +
        `(tentativa ${i}/${tentativas}). Nova tentativa em ${delayMs / 1000}s...`
      );
      await sleep(delayMs);
    } else {
      console.error(
        `[PetScheduler] Spawn abandonado para ${jid} após ${tentativas} tentativa(s).`
      );
    }
  }
  return false;
}

const INTERVALO_MS = 30 * 60 * 1000;

// 30 minutos
const CHECK_INTERVAL = 30 * 1000;

// verifica cooldowns a cada 30s
const GROUP_REFRESH_INTERVAL = 10 * 60 * 1000;

// atualiza grupos no máximo a cada 10 min
// Pausa automática das 22:00 às 09:00, no fuso central de Brasília.
function dentroDaPausaDeSpawn(data = new Date()) {
  const hora = agoraLocal(data).hora;
  return hora >= 22 || hora < 9;
}

/**
 * Inicia o scheduler de spawn de pets com persistência no MongoDB.
 * O timestamp do último spawn é salvo por grupo, então reinicializações
 * do servidor não resetam o cooldown. Grupos com spawnAtivo=false
 * (definido via !pet off) são pulados automaticamente.
 */
function initPetScheduler(sock) {
  if(!petsLegadoAtivo())return;
  let currentSock = sock;
  let cicloEmAndamento = false;
  let timerInicial = null;
  let ultimaAtualizacaoGrupos = 0;

  initPetScheduler.updateSock = (newSock) => {
    currentSock = newSock;
    console.log('[PetScheduler] Socket atualizado após reconexão.');
  };

  async function cicloSpawn() {
    if (cicloEmAndamento||!petsLegadoAtivo()) return;
    cicloEmAndamento = true;
    try {
    // Atualiza a lista de grupos com limite de frequência. Consultar o WhatsApp
    // a cada ciclo (30s) causa rate-overlimit; em caso de erro, mantém os grupos
    // já conhecidos e aguarda o próximo intervalo antes de tentar novamente.
    const agoraRefresh = Date.now();
    if (
      isSockReady(currentSock) &&
      typeof currentSock.groupFetchAllParticipating === 'function' &&
      agoraRefresh - ultimaAtualizacaoGrupos >= GROUP_REFRESH_INTERVAL
    ) {
      ultimaAtualizacaoGrupos = agoraRefresh;
      try {
        const grupos = await currentSock.groupFetchAllParticipating();
        for (const jid of Object.keys(grupos || {})) registerActiveGroup(jid);
      } catch (err) {
        console.warn('[PetScheduler] Não foi possível atualizar grupos; mantendo a lista em cache:', err.message);
      }
    }

    // Expira personagens do abrigo a cada ciclo, mesmo quando não há grupos
    // ativos ou quando os spawns automáticos estão na pausa noturna.
    try {
      const [removidosAbrigo, removidosAbrigoLegado] = await Promise.all([
        limparPetsExpiradosDoAbrigo(CarteiraGrupo),
        limparPetsExpiradosDoAbrigo(Usuario),
      ]);
      const totalRemovidos = removidosAbrigo + removidosAbrigoLegado;
      if (totalRemovidos > 0) {
        console.log(`[PetScheduler] Abrigo: ${totalRemovidos} personagem(ns) expirado(s) após 20 minutos.`);
      }
    } catch (err) {
      console.error('[PetScheduler] Falha ao limpar personagens expirados do abrigo:', err.message);
    }

    const total = activeGroups.size;

    if (total === 0) {
      console.log('[PetScheduler] Nenhum grupo ativo, ciclo ignorado.');
      return;
    }

    if (!isSockReady(currentSock)) {
      console.warn('[PetScheduler] Socket não pronto, ciclo ignorado.');
      return;
    }

    if (dentroDaPausaDeSpawn()) {
      console.log('[PetScheduler] Pausa noturna ativa (22:00–09:00, horário de Brasília); spawns automáticos suspensos.');
      return;
    }

    console.log(`[PetScheduler] Ciclo iniciado — ${total} grupo(s) ativo(s).`);

    const agora = Date.now();
    let sucessos   = 0;
    let ignorados  = 0;
    let desativados = 0;

    for (const jid of activeGroups) {
      try {
        // /bot off também pausa spawns automáticos, sem alterar a preferência !pet on/off.
        if (!(await grupoPodeReceberSpawn(jid))) {
          desativados++;
          continue;
        }

        // Busca o registro completo deste grupo no banco
        const registro = await PetSpawn.findOne({ idGrupo: jid }).lean();

        // ── Spawn desativado via !pet off — pula sem mexer no timestamp ──
        if (registro?.spawnAtivo !== true) {
          desativados++;
          continue;
        }

        const ultimoSpawn  = registro?.ultimoSpawn ? new Date(registro.ultimoSpawn).getTime() : 0;
        const tempoPassado = agora - ultimoSpawn;

        // Se ainda não passou o intervalo desde o último spawn, pula
        if (tempoPassado < INTERVALO_MS) {
          const falta = INTERVALO_MS - tempoPassado;
          const min   = Math.ceil(falta / 60000);
          console.log(`[PetScheduler] ${jid} — próximo spawn em ${min}min, pulando.`);
          ignorados++;
          continue;
        }

        // Só registra o horário quando a mensagem realmente foi enviada.
        // Falhas de conexão não devem consumir o intervalo de 30 minutos.
        const enviado = await tentarSpawnComRetry(currentSock, jid);
        if (enviado) {
          await PetSpawn.findOneAndUpdate(
            { idGrupo: jid },
            { $set: { ultimoSpawn: new Date() }, $inc: { totalSpawns: 1 } },
            { upsert: true }
          );
          sucessos++;
        } else {
          console.warn(`[PetScheduler] ${jid} não recebeu spawn; tentará novamente no próximo ciclo.`);
        }

        if (total > 1) await sleep(500);
      } catch (err) {
        console.error(`[PetScheduler] Erro ao processar spawn para ${jid}:`, err.message);
      }
    }

    console.log(
      `[PetScheduler] Ciclo concluído — ✅ ${sucessos} spawn(s) | ⏭️ ${ignorados} aguardando | 🔇 ${desativados} desativado(s).`
    );
    } finally {
      cicloEmAndamento = false;
    }
  }

  if (initPetScheduler._timer) clearInterval(initPetScheduler._timer);
  if (initPetScheduler._initialTimer) clearTimeout(initPetScheduler._initialTimer);

  // Primeira verificação rápida após conectar; depois checa a cada 30 segundos.
  initPetScheduler._initialTimer = setTimeout(() => {
    cicloSpawn().catch(err => console.error('[PetScheduler] Falha no ciclo:', err.message));
    initPetScheduler._timer = setInterval(() => {
      cicloSpawn().catch(err => console.error('[PetScheduler] Falha no ciclo:', err.message));
    }, CHECK_INTERVAL);
  }, 10 * 1000);

  console.log(`[PetScheduler] Iniciado. Intervalo entre spawns: ${INTERVALO_MS / 60000}min; pausa automática 22:00–09:00 (${FUSO_PET}); verificação a cada ${CHECK_INTERVAL / 1000}s.`);
}

module.exports = { grupoPodeReceberSpawn, triggerSpawn, registerActiveGroup, initPetScheduler };
