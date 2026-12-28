'use strict';

const path          = require('path');
const fs            = require('fs');
const { resolverJidCarteira } = require(path.join(__dirname, '..', '..', '..', 'utils', 'carteira'));
const { calcularHumorPet } = require('../../../utils/petNeeds');
const { obterAtributosCombate } = require('../../../utils/petRpg');
const { formatarCartaoTicoOrnamentado, compactarCabecalhoCartaoTico } = require('../../../utils/mensagens');

const somenteGrupo = (jid) => jid?.endsWith('@g.us') ?? false;

const CONFIG = {
  STAT_MAX:           100,
  NIVEL_MAX:          100,
  COOLDOWN_ALIMENTAR: 30 * 60 * 1000,  // 30 min
  COOLDOWN_BRINCAR:   20 * 60 * 1000,  // 20 min
  COOLDOWN_CURAR:     60 * 60 * 1000,  // 1 hora
};

// ─── CATÁLOGO DE PERSONAGENS ──────────────────────────────────────────────────
// Os nomes e imagens vêm de /image/Pet. A raridade é sorteada no spawn.
const PET_IMAGE_DIR = path.resolve(__dirname, '../../../..', 'image', 'Pet');

const PERSONAGENS = [
  { type: 'arrogante', nome: 'Arrogante', arquivo: 'Arrogante.png', attack: 78, defense: 48, speed: 70, ability: 'Presença Imponente', passiveStat: 'attack', passiveBonus: 5 },
  { type: 'bolsonaro', nome: 'Bolsonaro', arquivo: 'Bolsonaro.png', attack: 66, defense: 76, speed: 44, ability: 'Resistência', passiveStat: 'defense', passiveBonus: 7 },
  { type: 'douglas', nome: 'Douglas', arquivo: 'Douglas.png', attack: 55, defense: 74, speed: 58, ability: 'Cabeça Fria', passiveStat: 'defense', passiveBonus: 4 },
  { type: 'flavio-bolsonaro', nome: 'Flávio Bolsonaro', arquivo: 'FlávioBolsonaro.jpeg', attack: 65, defense: 56, speed: 63, ability: 'Articulação', passiveStat: 'speed', passiveBonus: 4 },
  { type: 'lula', nome: 'Lula', arquivo: 'Lula.jpeg', attack: 74, defense: 70, speed: 58, ability: 'Discurso Longo', passiveStat: 'attack', passiveBonus: 4 },
  { type: 'manoel-gomes-judeo', nome: 'Manoel Gomes Judeo', arquivo: 'Manoel Gomes Judeo.png', attack: 88, defense: 46, speed: 79, ability: 'Caneta Azul', passiveStat: 'attack', passiveBonus: 7 },
  { type: 'oruam', nome: 'Oruam', arquivo: 'Oruam.png', attack: 82, defense: 48, speed: 86, ability: 'Ritmo Acelerado', passiveStat: 'speed', passiveBonus: 7 },
  { type: 'rodney', nome: 'Rodney', arquivo: 'Rodney.png', attack: 68, defense: 79, speed: 49, ability: 'Casca Grossa', passiveStat: 'defense', passiveBonus: 6 },
  { type: 'seu-ze', nome: 'Seu Zé', arquivo: 'SeuZé.png', attack: 57, defense: 91, speed: 38, ability: 'Persistência', passiveStat: 'defense', passiveBonus: 8 },
  { type: 'mbappeditador', nome: 'Mbappé Ditador', arquivo: 'mbappeditador.png', attack: 89, defense: 52, speed: 96, ability: 'Arrancada', passiveStat: 'speed', passiveBonus: 8 },
  { type: 'yuri22', nome: 'Yuri 22', arquivo: 'yuri22.png', attack: 68, defense: 62, speed: 76, ability: 'Improviso', passiveStat: 'attack', passiveBonus: 4 },
];

const RARIDADES_PET = [
  { rarity: 'COMUM', peso: 45, xpMult: 1.0, pontMult: 1.0, catchRate: 0.75 },
  { rarity: 'RARO', peso: 30, xpMult: 1.2, pontMult: 1.1, catchRate: 0.50 },
  { rarity: 'ULTRA-RARO', peso: 18, xpMult: 1.5, pontMult: 1.4, catchRate: 0.30 },
  { rarity: 'LENDÁRIO', peso: 7, xpMult: 2.0, pontMult: 2.0, catchRate: 0.12 },
];

const PET_SYSTEM = Object.fromEntries(PERSONAGENS.map(personagem => [personagem.type, {
  ...personagem, emoji: '🐾', desc: `Personagem ${personagem.nome}.`, rarity: 'COMUM',
  xpMult: 1.0, pontMult: 1.0, catchRate: 0.75,
}]));

function getPersonagem(petOrType) {
  const type = typeof petOrType === 'string' ? petOrType : petOrType?.type;
  if (PET_SYSTEM[type]) return PET_SYSTEM[type];
  const nome = String(typeof petOrType === 'object' ? (petOrType?.name || petOrType?.nome || '') : '');
  const normalizar = valor => valor.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const match = PERSONAGENS.find(p => normalizar(p.nome) === normalizar(nome));
  if (match) return PET_SYSTEM[match.type];
  const key = type || nome || 'personagem';
  const hash = [...key].reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) >>> 0, 0);
  return PET_SYSTEM[PERSONAGENS[hash % PERSONAGENS.length].type];
}

function getPetImage(personagem) {
  return fs.readFileSync(path.join(PET_IMAGE_DIR, personagem.arquivo));
}

async function replyWithPetImage(sock, jid, msg, pet, caption, options = {}) {
  const def = getPersonagem(pet);
  const legenda = formatarMensagemPet(caption);
  try {
    return await sock.sendMessage(jid, {
      image: getPetImage(def),
      caption: legenda,
      ...(options.mentions ? { mentions: options.mentions } : {}),
    }, { quoted: msg });
  } catch (err) {
    console.error(`[pets:${options.context || 'imagem'}] Não foi possível enviar imagem:`, err.message || err);
    return reply(sock, jid, msg, caption);
  }
}

function sortearRaridadePet() {
  const total = RARIDADES_PET.reduce((sum, item) => sum + item.peso, 0);
  let roll = Math.random() * total;
  for (const item of RARIDADES_PET) {
    roll -= item.peso;
    if (roll < 0) return item;
  }
  return RARIDADES_PET[0];
}

const RARITY_EMOJI = {
  'COMUM':      '⭐',
  'RARO':       '🌟',
  'ULTRA-RARO': '💎',
  'LENDÁRIO':   '👑',
};

const MEDALS = ['🥇','🥈','🥉','4️⃣','5️⃣','6️⃣','7️⃣','8️⃣','9️⃣','🔟'];

// ─── HELPERS ──────────────────────────────────────────────────────────────────

/**
 * Extrai e resolve o ID do usuário para a mesma carteira do grupo.
 * @param {object} msg
 * @param {string} [idGrupo]
 * @returns {Promise<string|null>}
 */
async function getUserId(msg, idGrupo) {
  const raw = msg?.key?.participant || msg?.key?.remoteJid;
  if (!raw) return null;
  return resolverJidCarteira(raw, idGrupo);
}

/**
 * Mantém as respostas curtas no mesmo padrão visual dos cartões do Tico:
 * título destacado, texto organizado e sem cabeçalhos repetitivos.
 */
function formatarMensagemPet(texto) {
  const conteudo = String(texto ?? '').trim();
  if (!conteudo) return conteudo;

  const linhas = conteudo.split(/\r?\n/u);
  const indiceTitulo = linhas.findIndex(linha => linha.trim());
  const primeiraLinha = indiceTitulo >= 0 ? linhas[indiceTitulo].trim() : '';
  const jaTemTitulo = /^(?:\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*\s*)?\*[^*]{3,90}\*(?:\s*(?:\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*|\(\d+\)))*\s*$/u.test(primeiraLinha);

  let titulo;
  if (jaTemTitulo) {
    titulo = primeiraLinha.replace(/\*/gu, '').replace(/\s+/gu, ' ').trim();
    linhas.splice(indiceTitulo, 1);
  } else {
    titulo = '🐾 TICO PETS';
    if (/^(?:⚠️|❌)/u.test(primeiraLinha)) titulo = '⚠️ ATENÇÃO';
    else if (/^(?:⏳|⌛)/u.test(primeiraLinha)) titulo = '⏳ AGUARDE UM POUCO';
    else if (/^🔎/u.test(primeiraLinha)) titulo = '🔎 BUSCA NA COLEÇÃO';
    else if (/^📖/u.test(primeiraLinha)) titulo = '📖 CONSULTA DE PERSONAGEM';
    else if (/^🏋️/u.test(primeiraLinha)) titulo = '🏋️ CENTRO DE TREINAMENTO';
    else if (/^(?:✅|🎉|🏆)/u.test(primeiraLinha)) titulo = '✅ AÇÃO CONCLUÍDA';
  }

  while (linhas.length && !linhas[0].trim()) linhas.shift();
  while (linhas.length && !linhas[linhas.length - 1].trim()) linhas.pop();

  const cartao = formatarCartaoTicoOrnamentado(titulo, linhas);
  return compactarCabecalhoCartaoTico(cartao);
}

/**
 * Responde uma mensagem com quote.
 * @param {object} sock
 * @param {string} jid
 * @param {object} msg
 * @param {string} text
 */
function reply(sock, jid, msg, text) {
  return sock.sendMessage(jid, { text: formatarMensagemPet(text) }, { quoted: msg });
}

/**
 * Retorna o estado de humor do pet com base na média dos atributos.
 * @param {object} pet
 * @returns {string}
 */
function getHumor(pet) {
  return calcularHumorPet(pet);
}

/**
 * Calcula o score de ranking do pet (nível tem peso maior que XP).
 * @param {object} pet
 * @returns {number}
 */
function getRankScore(pet) {
  const atributos = obterAtributosCombate(pet, getPersonagem(pet));
  const historico = (pet.battlesWon || 0) * 80 - (pet.battlesLost || 0) * 15;
  const poder = atributos.attack + atributos.defense + atributos.speed;
  return ((pet.level ?? 1) * 1000 + (pet.xp ?? 0) + poder * 8 + historico) * (pet.pontMult ?? 1);
}

// ============================================================
//  PET HANDLERS — capturar / alimentar / brincar / curar
// ============================================================

// --------------- helpers internos ---------------------------

/**
 * Garante que um valor numérico fique entre 0 e CONFIG.STAT_MAX.
 */
const clamp = (val, min = 0, max = CONFIG.STAT_MAX) =>
  Math.min(max, Math.max(min, val));

/**
 * Retorna um objeto pet com lastInteraction atualizado para agora.
 */
const comTimestamp = (pet) => ({
  ...pet,
  lastInteraction: new Date().toISOString(),
});

// Barra de progresso de XP  ex: [████░░░░░░] 40/100
function buildXpBar(xpAtual, xpTotal, tamanho = 10) {
  if (!xpTotal || xpTotal <= 0) return `[██████████] MAX`;
  const preenchido = Math.min(Math.round((xpAtual / xpTotal) * tamanho), tamanho);
  const vazio      = tamanho - preenchido;
  return `[${'█'.repeat(preenchido)}${'░'.repeat(vazio)}] ${xpAtual}/${xpTotal}`;
}

function extrairMencao(msg, caption = '') {
  const contexto = msg?.message?.extendedTextMessage?.contextInfo
    || msg?.message?.imageMessage?.contextInfo
    || msg?.message?.videoMessage?.contextInfo
    || {};
  const mencionados = contexto.mentionedJid || [];
  if (mencionados[0]) return mencionados[0];
  const match = String(caption).match(/@([0-9]{5,})/);
  return match ? `${match[1]}@s.whatsapp.net` : null;
}

function aplicarExperienciaPet(pet, quantidade) {
  const nivelAnterior = Math.max(1, pet.level || 1);
  let level = nivelAnterior;
  let xp = Math.max(0, pet.xp || 0) + Math.max(0, quantidade);
  while (level < CONFIG.NIVEL_MAX && xp >= level * 100) {
    xp -= level * 100;
    level++;
  }
  const pontosDeEvolucao = Math.max(0, Math.floor(level / 5) - Math.floor(nivelAnterior / 5));
  const base = getPersonagem(pet);
  const attack = (pet.attack ?? base.attack ?? 50) + pontosDeEvolucao;
  const defense = (pet.defense ?? base.defense ?? 50) + pontosDeEvolucao;
  const speed = (pet.speed ?? base.speed ?? 50) + pontosDeEvolucao;
  const skills = new Set(pet.skills || []);
  const desbloqueios = [
    [5, 'Truques'], [10, 'Agilidade'], [20, 'Companheiro Experiente'], [50, 'Lenda do Grupo'],
  ].filter(([nivel, nome]) => level >= nivel && !skills.has(nome));
  for (const [, nome] of desbloqueios) skills.add(nome);
  return {
    pet: { ...pet, level, xp, attack, defense, speed, skills: [...skills] },
    desbloqueios: desbloqueios.map(([, nome]) => nome),
  };
}

module.exports = {
  somenteGrupo,
  CONFIG,
  PERSONAGENS,
  RARIDADES_PET,
  PET_SYSTEM,
  getPersonagem,
  getPetImage,
  replyWithPetImage,
  sortearRaridadePet,
  RARITY_EMOJI,
  MEDALS,
  getUserId,
  formatarMensagemPet,
  reply,
  getHumor,
  getRankScore,
  clamp,
  comTimestamp,
  buildXpBar,
  extrairMencao,
  aplicarExperienciaPet,
};
