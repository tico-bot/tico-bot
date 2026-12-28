'use strict';

const path          = require('path');
const crypto        = require('node:crypto');
const CarteiraGrupo = require(path.join(__dirname, '..', '..', '..', 'models', 'CarteiraGrupo'));
const { getCarteira } = require(path.join(__dirname, '..', '..', '..', 'utils', 'carteira'));
const { resolveDisplayName } = require('../../../utils/identity');
const { prefixoDoComando, enviarAjudaTico } = require('../../../utils/tico-help');
const { obterEstagioPet } = require('../../../utils/petNeeds');
const { obterAtributosCombate } = require('../../../utils/petRpg');
const { sendNativeFlowList } = require('../../utilidade/play-interactive');
const { escolherAvisoInterativo } = require('../../utilidade/avisos-interativos');

const {
  PERSONAGENS,
  getPersonagem,
  replyWithPetImage,
  RARITY_EMOJI,
  MEDALS,
  getUserId,
  formatarMensagemPet,
  reply,
  getRankScore,
  comTimestamp,
} = require('./comum');
const { petCache, getPet, savePet, getPetCollection } = require('./persistencia');
const { getSpawnAtivo } = require('./captura');
const { handleSelecionarPet } = require('./treino');

// ─── CONFIG ───────────────────────────────────────────────────────────────────
const colecoesInterativasPendentes = new Map();

const TEMPO_MENU_COLECAO_PET_MS = 2 * 60 * 1000;

// !renomearpet / !nomearpet <nome>
async function handleRenomearPet(sock, msg, jid, caption) {
  const userId = await getUserId(msg, jid);
  if (!userId) return;

  const novoNome = caption
    .replace(/^[!.,/]?(?:renomearpet|nomearpet)\s*/i, '')
    .trim();

  if (!novoNome) {
    const comandoUsado = /^([!.,/])nomearpet\b/i.test(String(caption || '')) ? 'nomearpet' : 'renomearpet';
    return enviarAjudaTico(sock, msg, jid, {
      comando: comandoUsado,
      prefixo: prefixoDoComando(caption, comandoUsado),
      titulo: 'RENOMEAR SEU PERSONAGEM',
      descricao: 'Escolha um novo nome para o pet ativo neste grupo.',
      formato: '<novo nome>',
      exemplos: ['Farofa', 'Tico Jr.'],
      observacoes: ['O nome deve ter entre 2 e 24 caracteres.', 'Você precisa ter um personagem ativo neste grupo.'],
      relacionados: [prefixoDoComando(caption, comandoUsado) + 'statuspet'],
    });
  }

  if (novoNome.length < 2 || novoNome.length > 24) {
    return reply(sock, jid, msg,
      `⚠️ Nome deve ter entre *2 e 24 caracteres*.\n_Atual: ${novoNome.length} caractere(s)._`
    );
  }

  let pet;
  try {
    pet = await getPet(userId, jid);
  } catch (err) {
    console.error('[renomear] Erro ao buscar pet:', err);
    return reply(sock, jid, msg, '❌ Erro interno ao buscar seu personagem. Tente novamente!');
  }

  if (!pet?.name) {
    return reply(sock, jid, msg,
      '⚠️ Você não tem um pet para renomear!\n_Use *!capturapet* quando um aparecer._'
    );
  }

  if (pet.name.toLowerCase() === novoNome.toLowerCase()) {
    return reply(sock, jid, msg, `⚠️ *${pet.name}* já tem esse nome!`);
  }

  const nomeAntigo    = pet.name;
  const petAtualizado = comTimestamp({ ...pet, name: novoNome });

  petCache.delete(`${userId}:${jid}`);

  try {
    await savePet(userId, jid, petAtualizado);
  } catch (err) {
    console.error('[renomear] Erro ao salvar pet:', err);
    petCache.set(`${userId}:${jid}`, pet);
    return reply(sock, jid, msg, '❌ Erro interno ao renomear. Tente novamente!');
  }

  const def = getPersonagem(pet);

  return replyWithPetImage(sock, jid, msg, petAtualizado,
    `✅ *Pet renomeado com sucesso!*\n\n` +
    `${def.emoji} *${nomeAntigo}* → *${novoNome}*\n\n` +
    `_Use *!statuspet* para ver seu pet atualizado!_`,
    { context: 'renomear' }
  );
}

// !rankpet
async function handlePetRank(sock, msg, jid, contactNames = {}) {
  // ── Garantir que é grupo ──────────────────────────────────
  if (!jid?.endsWith('@g.us')) {
    return reply(sock, jid, msg, '⚠️ Este comando só pode ser usado em grupos.');
  }

  try {
    // ── Buscar membros do grupo ───────────────────────────────
    let metadata;
    try {
      metadata = await sock.groupMetadata(jid);
    } catch (err) {
      console.error('[PetRank] Erro ao buscar metadata do grupo:', err);
      return reply(sock, jid, msg, '⚠️ Não consegui acessar os dados do grupo. Tente novamente.');
    }

    if (!metadata?.participants?.length) {
      return reply(sock, jid, msg,
        `🐾 *RANKING DE PETS*\n\nNão foi possível obter os membros do grupo.`
      );
    }

    // ── JIDs reais dos membros atuais — sem reconstruir @lid como telefone ──
const membrosAtuais = new Set(
  metadata.participants
    .map(p => p.id?.toLowerCase())
    .filter(Boolean)
);

    if (membrosAtuais.size === 0) {
      return reply(sock, jid, msg, `🐾 *RANKING DE PETS*\n\nNenhum membro encontrado no grupo.`);
    }

    // ── Buscar usuários com pet ───────────────────────────────
    const carteiras = await CarteiraGrupo.find({
      idGrupo:     jid,
      idWhatsApp:  { $in: [...membrosAtuais] },
      'pet.name':  { $exists: true, $nin: [null, ''] },
      'pet.level': { $exists: true },
    })
      .select('idWhatsApp pet')
      .lean();

    if (!carteiras.length) {
      return reply(sock, jid, msg,
        `🐾 *RANKING DE PETS — ESTE GRUPO*\n\nNenhum pet registrado ainda.\n\n_Use *!capturapet* para conseguir o seu!_`
      );
    }

    const ranks = carteiras
      .map(c => ({ ...c, score: getRankScore(c.pet) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 10);

    const linhas = await Promise.all(ranks.map(async (entry, i) => {
      const nome = await resolveDisplayName(entry.idWhatsApp, sock, contactNames, { fallback: 'Tutor' });
      const def = getPersonagem(entry.pet);
      const re    = RARITY_EMOJI[entry.pet.rarity] ?? '⭐';
      const nivel = entry.pet.level ?? 1;
      const xp    = entry.pet.xp    ?? 0;
      const stats = obterAtributosCombate(entry.pet, def);

      return (
        MEDALS[i] + ' *' + nome + '*\n' +
        `   ${def.emoji} *${entry.pet.name}* ${re} (${entry.pet.rarity ?? '?'})\n` +
        `   🏆 Nível *${nivel}* | ✨ XP *${xp}*\n` +
        `   ⚔️ ${stats.attack} | 🛡️ ${stats.defense} | 💨 ${stats.speed}`
      );
    }));

    const texto =
      `🐾 *RANKING DE PETS — TOP ${ranks.length}* 🐾\n` +
      `━━━━━━━━━━━━━━━━\n\n` +
      linhas.join('\n\n') +
      `\n\n━━━━━━━━━━━━━━━━\n` +
      `_Use *!capturapet* para entrar no ranking!_`;

    return sock.sendMessage(jid, { text: formatarMensagemPet(texto) }, { quoted: msg });

  } catch (e) {
    console.error('[PetRank] Erro geral:', e);
    return reply(sock, jid, msg, '⚠️ Erro ao carregar o ranking de pets. Tente novamente.');
  }
}

// !pets — coleção particular do jogador neste grupo
async function handlePets(sock, msg, jid, caption = '', interfaceOptions = {}) {
  const userId = await getUserId(msg, jid);
  if (!userId) return;
  try {
    const colecao = await getPetCollection(userId, jid);
    if (!colecao.length) {
      return reply(sock, jid, msg,
        `🎒 *SUA COLEÇÃO DE PERSONAGENS*\n\nVocê ainda não capturou nenhum personagem neste grupo.\n\n` +
        `Use *!catalogopet* para ver o catálogo e *!capturapet* quando um aparecer.`
      );
    }

    const carteira = await getCarteira(userId, jid);
    const ativoId = carteira?.pet?.petId;

    if (interfaceOptions?.modoInterface === 'interativo') {
      const disponiveis = colecao
        .map((pet, indice) => ({ pet, indice }))
        .filter(entry => entry.pet.petId !== ativoId);
      if (!disponiveis.length) {
        return reply(sock, jid, msg, '🎒 Sua coleção tem apenas o personagem activo. Capture outros personagens para poderes alternar entre eles.');
      }
      const paginaSolicitada = Number(caption.trim().split(/\s+/)[1]) || 1;
      const itensPorPagina = 8;
      const totalPaginas = Math.max(1, Math.ceil(disponiveis.length / itensPorPagina));
      const pagina = Math.min(totalPaginas, Math.max(1, paginaSolicitada));
      const inicio = (pagina - 1) * itensPorPagina;
      const selecionados = disponiveis.slice(inicio, inicio + itensPorPagina);
      const interactiveToken = crypto.randomBytes(8).toString('hex');
      const agora = Date.now();
      for (const [tokenAntigo, menuAntigo] of colecoesInterativasPendentes) {
        if (menuAntigo.expiraEm <= agora) colecoesInterativasPendentes.delete(tokenAntigo);
      }
      colecoesInterativasPendentes.set(interactiveToken, {
        userId,
        groupId: jid,
        expiraEm: agora + TEMPO_MENU_COLECAO_PET_MS,
        avisados: new Set(),
      });
      const rows = [];
      if (pagina > 1) rows.push({
        title: '⬅️ Página anterior',
        description: 'Página ' + (pagina - 1) + ' de ' + totalPaginas,
        id: 'tico:pet:collection:page:' + interactiveToken + ':' + (pagina - 1),
      });
      rows.push(...selecionados.map(({ pet, indice }) => {
        const stats = obterAtributosCombate(pet, getPersonagem(pet));
        return {
          title: String(pet.name).slice(0, 24),
          description: (pet.rarity || 'COMUM') + ' · Nv. ' + (pet.level || 1) +
            ' · ⚔️ ' + stats.attack + ' 🛡️ ' + stats.defense + ' 💨 ' + stats.speed,
          id: 'tico:pet:collection:activate:' + interactiveToken + ':' + (indice + 1),
        };
      }));
      if (pagina < totalPaginas) rows.push({
        title: '➡️ Página seguinte',
        description: 'Página ' + (pagina + 1) + ' de ' + totalPaginas,
        id: 'tico:pet:collection:page:' + interactiveToken + ':' + (pagina + 1),
      });

      const petAtivo = colecao.find(pet => pet.petId === ativoId);
      const statsAtivo = petAtivo
        ? obterAtributosCombate(petAtivo, getPersonagem(petAtivo))
        : null;
      const resumoAtivo = petAtivo
        ? [
            '✅ *PERSONAGEM ACTIVO:* ' + petAtivo.name,
            '⭐ ' + (petAtivo.rarity || 'COMUM') + ' · Nível ' + (petAtivo.level || 1) + ' · ' + obterEstagioPet(petAtivo),
            '⚔️ Ataque ' + statsAtivo.attack + ' · 🛡️ Defesa ' + statsAtivo.defense + ' · 💨 Velocidade ' + statsAtivo.speed,
          ]
        : ['✅ *PERSONAGEM ACTIVO:* ainda não escolheste um.'];
      const resumoPagina = selecionados.map(({ pet }) => {
        const stats = obterAtributosCombate(pet, getPersonagem(pet));
        return '• ' + pet.name + ' — ' + (pet.rarity || 'COMUM') +
          ', nível ' + (pet.level || 1) + ', ' + obterEstagioPet(pet) +
          ' | ⚔️ ' + stats.attack + ' 🛡️ ' + stats.defense + ' 💨 ' + stats.speed;
      });
      const enviado = await sendNativeFlowList(sock, jid, {
        title: '🎒 COLEÇÃO DE PERSONAGENS',
        subtitle: colecao.length + ' no total · ' + disponiveis.length + ' disponíveis',
        bodyText: [
          '🎒 *A TUA COLECÇÃO NESTE GRUPO*',
          'Personagens guardados: *' + colecao.length + '* · Para escolher nesta lista: *' + disponiveis.length + '*.',
          '',
          ...resumoAtivo,
          '',
          '📋 *PERSONAGENS DESTA PÁGINA*',
          ...resumoPagina,
          '',
          '📲 Toca no nome de um personagem para o tornar activo. A troca não apaga nem vende o personagem.',
          'O personagem actualmente activo fica de fora da lista. Usa as opções de página para consultar o restante elenco.',
        ].join('\n'),
        footer: 'Tico Pets · Página ' + pagina + ' de ' + totalPaginas + ' · Menu válido por 2 minutos',
        buttonTitle: 'Seleccionar personagem',
        sections: [{ title: 'Personagens disponíveis', rows }],
      }).catch(error => {
        console.warn('[pets:colecao] Não foi possível enviar a lista interactiva:', error.message);
        return false;
      });
      if (enviado) return;
    }

    let texto = `🎒 *SUA COLEÇÃO — ESTE GRUPO* (${colecao.length})\n━━━━━━━━━━━━━━━━━━\n\n`;
    for (const [i, pet] of colecao.entries()) {
      const def = getPersonagem(pet);
      const raridade = RARITY_EMOJI[pet.rarity] ?? '⭐';
      const ativo = pet.petId === ativoId;
      texto += `${i + 1}. ${def.emoji} *${pet.name}* ${raridade}${ativo ? ' ✅ _ativo_' : ''}\n`;
      texto += `   └ ${pet.rarity ?? 'COMUM'} • Nível ${pet.level ?? 1} • ${obterEstagioPet(pet)}\n`;
      const stats = obterAtributosCombate(pet, def);
      texto += `   └ ⚔️ ${stats.attack} • 🛡️ ${stats.defense} • 💨 ${stats.speed}\n`;
      if (!ativo) texto += `   └ 📌 _!ativarpet ${i + 1}_\n`;
      texto += '\n';
    }
    texto += `━━━━━━━━━━━━━━━━━━\n`;
    texto += `📌 Para trocar o personagem ativo: *!ativarpet <número>*\n`;
    texto += `🌿 Para ver todos os personagens existentes: *!catalogopet*`;
    return reply(sock, jid, msg, texto);
  } catch (err) {
    console.error('[pets:colecao] Erro ao carregar coleção:', err);
    return reply(sock, jid, msg, '⚠️ Não foi possível carregar sua coleção agora. Tente novamente.');
  }
}

async function handleInteracaoColecaoPet(sock, msg, jid, acao, token, valor) {
  const menu = colecoesInterativasPendentes.get(String(token || '').toLowerCase());
  const userId = await getUserId(msg, jid);
  if (!menu || menu.groupId !== jid || menu.expiraEm <= Date.now()) {
    if (menu?.expiraEm <= Date.now()) colecoesInterativasPendentes.delete(String(token).toLowerCase());
    return reply(sock, jid, msg, '⌛ Esta lista de personagens expirou. Abre novamente com *!colecaopet*.');
  }
  if (menu.userId !== userId) {
    const identidade = userId || 'desconhecido';
    if (!menu.avisados.has(identidade)) {
      menu.avisados.add(identidade);
      const aviso = escolherAvisoInterativo([
        '😅 Ei, treinador curioso! Essa colecção é pessoal. Abre a tua com */colecaopet* para escolher os teus próprios personagens! 🐾',
        '🐾 Esse time tem treinador! Abre a tua própria colecção para escalar os teus personagens. 😎',
        '😂 Não vale convocar o Pet dos outros! Usa */colecaopet* e escolhe alguém do teu elenco.',
        '🎒 Mochila alheia não, treinador! Essa lista está ligada a quem a abriu. Consulta a tua!',
        '👀 O olheiro chegou cedo! Mas só o dono pode trocar o personagem activo dessa colecção. 🐾',
      ], menu.ultimoAvisoInterativo);
      menu.ultimoAvisoInterativo = aviso;
      return reply(sock, jid, msg, aviso);
    }
    return;
  }

  if (acao === 'page') {
    return handlePets(sock, msg, jid, '!colecaopet ' + String(Number(valor) || 1), { modoInterface: 'interativo' });
  }
  if (acao === 'activate') {
    colecoesInterativasPendentes.delete(String(token).toLowerCase());
    return handleSelecionarPet(sock, msg, jid, '!ativarpet ' + String(Number(valor) || 0));
  }
}

// !personagens — catálogo de espécies/personagens que podem surgir
async function handleCatalogoPersonagens(sock, msg, jid, caption = '') {
  const prefixMatch = caption.match(/^([!.,/])/);
  const prefix = prefixMatch ? prefixMatch[1] : '!';
  const grupos = { 'PERSONAGENS (RARIDADE ALEATÓRIA)': PERSONAGENS.map(p => `  🐾 *${p.nome}* — ⚔️ ${p.attack} | 🛡️ ${p.defense} | 💨 ${p.speed} | 🌟 ${p.ability}`) };
  const spawnAtivo = getSpawnAtivo(jid);
  const spawnAviso = spawnAtivo
    ? `\n🌿 *UM PERSONAGEM ESTÁ APARECIDO AGORA!* Use *${prefix}capturapet* rápido!\n`
    : '';
  let texto = `🎭 *CATÁLOGO DE PERSONAGENS* 🎭${spawnAviso}\n`;
  for (const [rar, lista] of Object.entries(grupos)) {
    if (!lista.length) continue;
    texto += `🎲 *${rar}* (${lista.length})\n${lista.join('\n')}\n\n`;
  }
  texto += `💡 _Um personagem pode surgir a cada 30 minutos, quando os spawns estão ativados no grupo._`;
  return reply(sock, jid, msg, texto);
}

module.exports = {
  handleRenomearPet,
  handlePetRank,
  handlePets,
  handleInteracaoColecaoPet,
  handleCatalogoPersonagens,
};
