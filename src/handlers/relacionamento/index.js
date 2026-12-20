/**
 * Handler de Relacionamentos — Tico Bot
 * Comandos: !casar, !namorar, !euaceito, !eurecuso, !cancelarpedido,
 *           !cancelarcasamento, !terminar, !flores, !doces, !carta,
 *           !mimo, !beijo, !rankcasais, !fixar, !pinned, !desfixar,
 *           !abraco, !presente, !jantar, !cinema, !viajar,
 *           !declarar, !ciumento, !status, !aniversariocasal,
 *           !meupar, !xpdobro, !serenata, !duelodecasais, !surpresa
 */

const path = require('path');
const fs   = require('fs');
const crypto = require('node:crypto');
const { hojeStr } = require('../../utils/tempo');
const mongoose = require('mongoose');
const Usuario       = require(path.join(__dirname, '..', '..', 'models', 'Usuario'));
const CasalEstado   = require(path.join(__dirname, '..', '..', 'models', 'CasalEstado'));
const Relacionamento = require(path.join(__dirname, '..', '..', 'models', 'Relacionamento'));
const {
  normalizarRegistro,
  obterDatasRelacionamento,
  podeConverterNamoroEmCasamento,
} = require(path.join(__dirname, '..', '..', 'utils', 'relacionamentos'));
const {
  normalizarJid,
  normalizarJidUsuario,
  resolveDisplayName,
  resolvePhoneAndJid,
  sameWhatsAppIdentity,
  getAlternateSenderJids,
  getParticipantJids,
  resolveIdentityAliases,
} = require(path.join(__dirname, '..', '..', 'utils', 'identity'));
const { getGroupPrefix } = require(path.join(__dirname, '..', '..', 'utils', 'prefixos'));
const { enviarAjudaTico, prefixoDoComando } = require(path.join(__dirname, '..', '..', 'utils', 'tico-help'));
const { sameGroupParticipant, getGroupMetadataCached } = require('../grupo/helpers');
const { sendNativeFlowMenu } = require('../utilidade/play-interactive');
const { escolherAvisoInterativo } = require('../utilidade/avisos-interativos');

const IMAGENS_NAMORO = Object.freeze([
  'imagecasal.jpg',
  'imagecasal2.jpg',
  'imagecasal3.jpg',
  'imagecasal5.jpg',
  'imagecasal6.jpg',
]);
const IMAGENS_CASAMENTO_CONFIRMADO = Object.freeze([
  'casado.jpeg',
  'imagemaceitarcasar.jpg',
]);
const IMAGENS_RECUSA_RELACIONAMENTO = Object.freeze([
  'imagemcasalrecusar.jpeg',
  'imagemcasalrecusar1.jpg',
]);

function escolherImagemAleatoria(imagens) {
  return imagens[Math.floor(Math.random() * imagens.length)];
}

// ═══════════════════════════════════════════════════════════════
// ─── ESTADO GLOBAL ────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

function relKey(jid, a, b) { return [jid, ...[a, b].sort()].join('|'); }

async function resolverIdentidadesRel(jid, aliases = []) {
  const info = await resolvePhoneAndJid(jid).catch(() => null);
  return new Set([
    jid,
    ...(Array.isArray(aliases) ? aliases : [aliases]),
    info?.resolvedJid,
    info?.pnJid,
    info?.lidJid,
  ].map(valor => normalizarJidUsuario(valor)).filter(Boolean));
}

const IDENTIDADE_CASAMENTO_IMEDIATO = Object.freeze({
  principal: '5565993354137@s.whatsapp.net',
  mavi: '5514997282318@s.whatsapp.net',
});

async function resolverIdentidadesParticipanteGrupo(sock, grupoJid, participanteJid, aliases = []) {
  const identidades = [participanteJid, ...(Array.isArray(aliases) ? aliases : [aliases])]
    .map(normalizarJidUsuario)
    .filter(Boolean);

  try {
    const metadata = await getGroupMetadataCached(sock, grupoJid);
    const conhecidas = new Set(identidades);
    const participante = metadata?.participants?.find(item =>
      getParticipantJids(item).some(id => conhecidas.has(id))
    );
    if (participante) identidades.push(...getParticipantJids(participante));
  } catch {}

  return new Set(await resolveIdentityAliases(identidades, { includeBrazilianVariants: true }));
}

async function isCasalComCasamentoImediato(sock, grupoJid, jidA, jidB, aliasesA = [], aliasesB = []) {
  const [identidadesA, identidadesB] = await Promise.all([
    resolverIdentidadesParticipanteGrupo(sock, grupoJid, jidA, aliasesA),
    resolverIdentidadesParticipanteGrupo(sock, grupoJid, jidB, aliasesB),
  ]);

  const aEhPrincipal = identidadesA.has(IDENTIDADE_CASAMENTO_IMEDIATO.principal);
  const aEhMavi = identidadesA.has(IDENTIDADE_CASAMENTO_IMEDIATO.mavi);
  const bEhPrincipal = identidadesB.has(IDENTIDADE_CASAMENTO_IMEDIATO.principal);
  const bEhMavi = identidadesB.has(IDENTIDADE_CASAMENTO_IMEDIATO.mavi);

  return (aEhPrincipal && bEhMavi) || (aEhMavi && bEhPrincipal);
}

async function findPendingRequest(jid, msg, pedidosPendentes) {
  const identidades = await resolverIdentidadesRel(jid, getAlternateSenderJids(msg));
  for (const [key, pedido] of pedidosPendentes) {
    const identidade = normalizarJidUsuario(key);
    if (identidade && identidades.has(identidade)) return { key, pedido };
  }
  return null;
}

async function hasPendingRequestForMessage(jid, msg, pedidosPendentes) {
  return Boolean(await findPendingRequest(normalizarJidUsuario(jid), msg, pedidosPendentes));
}

function removePendingRequest(pedidosPendentes, pedido, key) {
  for (const [pendingKey, current] of pedidosPendentes) {
    if (current === pedido) pedidosPendentes.delete(pendingKey);
  }
  if (key && pedidosPendentes.get(key) === pedido) pedidosPendentes.delete(key);
}

const xpCasais      = new Map(); // relKey → number
const bloqueados    = new Map(); // jid → timestamp_expiry
const diariosUsados = new Map(); // `${relKey}:${cmd}:YYYY-MM-DD` → true
const ciumentosMap  = new Map(); // jid → timestamp (cooldown de 1h)
const xpBonus       = new Map(); // relKey → { ativo: bool, expiry: number }

// ═══════════════════════════════════════════════════════════════
// ─── HELPERS ──────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

/** Data de hoje no fuso comum de Brasília. */
function hoje() {
  return hojeStr();
}

// ─── Limpeza periódica de memória ─────────────────────────────
function limparDiariosAntigos() {
  const hojeStr = hoje();
  let removidos = 0;
  for (const chave of diariosUsados.keys()) {
    const dataNaChave = chave.slice(-10);
    if (dataNaChave !== hojeStr) {
      diariosUsados.delete(chave);
      removidos++;
    }
  }
  if (removidos > 0) {
    console.log(`🧹 [relacionamento] ${removidos} entrada(s) antiga(s) removida(s) de diariosUsados.`);
  }
}

function limparExpirados() {
  let removidos = 0;

  for (const [key, bonus] of xpBonus.entries()) {
    if (!bonus.ativo || Date.now() > bonus.expiry) {
      xpBonus.delete(key);
      removidos++;
    }
  }

  for (const [jid, expiry] of ciumentosMap.entries()) {
    if (Date.now() > expiry) {
      ciumentosMap.delete(jid);
      removidos++;
    }
  }

  for (const [jid, expiry] of bloqueados.entries()) {
    if (Date.now() > expiry) {
      bloqueados.delete(jid);
      removidos++;
    }
  }

  if (removidos > 0) {
    console.log(`🧹 [relacionamento] ${removidos} entrada(s) expirada(s) removida(s).`);
  }
}

setInterval(limparDiariosAntigos, 60 * 60 * 1000);
setInterval(limparExpirados, 15 * 60 * 1000);

function isBloqueado(jid) {
  const norm = normalizarJidUsuario(jid);
  if (!bloqueados.has(norm)) return false;
  if (Date.now() > bloqueados.get(norm)) { bloqueados.delete(norm); return false; }
  return true;
}

function minutosRestantes(jid) {
  const norm = normalizarJidUsuario(jid);
  if (!bloqueados.has(norm)) return 0;
  return Math.ceil((bloqueados.get(norm) - Date.now()) / (1000 * 60));
}

function getRelacionamento(jid, a, b, relacionamentos) {
  return relacionamentos.get(relKey(normalizarJid(jid), normalizarJidUsuario(a), normalizarJidUsuario(b))) || null;
}

async function syncCasamentoToDb(jidA, jidB, tipo = 'casamento', desde = Date.now(), idGrupo = null, nomeA = '', nomeB = '', xpInicial = 0, datas = {}) {
  const normA = normalizarJidUsuario(jidA);
  const normB = normalizarJidUsuario(jidB);
  const registro = normalizarRegistro({
    idGrupo,
    jidA: normA,
    jidB: normB,
    tipo,
    desde,
    namoroDesde: datas.namoroDesde ?? (tipo === 'namoro' ? desde : null),
    casamentoDesde: datas.casamentoDesde ?? (tipo === 'casamento' ? desde : null),
    nomeA,
    nomeB,
    xpCasal: xpInicial,
  });

  if (!registro) {
    throw new TypeError('Dados inválidos: não foi possível persistir o relacionamento.');
  }

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      await Relacionamento.updateOne(
        { chave: registro.chave },
        { $set: registro },
        { upsert: true, session }
      );

      const dataDesde = registro.desde;
      await Usuario.updateOne(
        { idWhatsApp: normA },
        { $set: { casadoCom: normB, casadoTipo: tipo, casadoDesde: dataDesde, casadoNamoroDesde: registro.namoroDesde, casadoCasamentoDesde: registro.casamentoDesde, casadoGrupo: idGrupo, xpCasal: xpInicial, idWhatsApp: normA } },
        { upsert: true, session }
      );
      await Usuario.updateOne(
        { idWhatsApp: normB },
        { $set: { casadoCom: normA, casadoTipo: tipo, casadoDesde: dataDesde, casadoNamoroDesde: registro.namoroDesde, casadoCasamentoDesde: registro.casamentoDesde, casadoGrupo: idGrupo, xpCasal: xpInicial, idWhatsApp: normB } },
        { upsert: true, session }
      );
    });
  } catch (e) {
    console.error('⚠️ Erro ao sincronizar relacionamento no MongoDB:', e.message);
    throw e;
  } finally {
    await session.endSession();
  }
}

async function clearCasamentoDb(jidA, jidB, idGrupo) {
  const normA = normalizarJidUsuario(jidA);
  const normB = normalizarJidUsuario(jidB);
  if (!idGrupo || !String(idGrupo).endsWith('@g.us')) {
    throw new TypeError('O grupo é obrigatório para encerrar o relacionamento.');
  }

  const chave = relKey(idGrupo, normA, normB);
  const limpar = { $set: { casadoCom: null, casadoTipo: null, casadoDesde: null, casadoNamoroDesde: null, casadoCasamentoDesde: null, casadoGrupo: null, xpCasal: 0 } };
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      await Relacionamento.deleteOne({ chave }, { session });
      await CasalEstado.deleteOne({ chave: `bonus:${chave}` }, { session });
      await Usuario.updateOne(
        { idWhatsApp: normA, casadoCom: normB, casadoGrupo: idGrupo },
        limpar,
        { session }
      );
      await Usuario.updateOne(
        { idWhatsApp: normB, casadoCom: normA, casadoGrupo: idGrupo },
        limpar,
        { session }
      );
    });
  } catch (e) {
    console.error('⚠️ Erro ao limpar relacionamento no MongoDB:', e.message);
    throw e;
  } finally {
    await session.endSession();
  }
}

async function findRelByJid(jid, userJid, relacionamentos, alternateJids = []) {
  // Resolve apenas aliases PN/LID confirmados; o domínio faz parte da identidade.
  const identidades = await resolverIdentidadesRel(userJid, alternateJids);
  if (!identidades.size) return null;

  for (const [key, rel] of relacionamentos) {
    if (!key.startsWith(jid + '|')) continue;
    const [, chaveA, chaveB] = key.split('|'); // chave = grupo|jidA|jidB
    const idA = normalizarJidUsuario(rel?.jidA || chaveA);
    const idB = normalizarJidUsuario(rel?.jidB || chaveB);
    if ((idA && identidades.has(idA)) || (idB && identidades.has(idB))) {
      return { key, rel };
    }
  }
  return null;
}

function temXpBonus(key) {
  if (!xpBonus.has(key)) return false;
  const b = xpBonus.get(key);
  if (!b.ativo || Date.now() >= b.expiry) { xpBonus.delete(key); return false; }
  return true;
}

function calcularXpCasal(key, xpBase) {
  const base = Math.max(0, Number(xpBase) || 0);
  const temBonus = Boolean(key) && temXpBonus(key);
  return { temBonus, ganho: temBonus ? base * 2 : base };
}

function formatarTempo(ms) {
  const totalSegundos = Math.floor(Math.max(0, Number(ms) || 0) / 1000);
  const dias = Math.floor(totalSegundos / 86400);
  const horas = Math.floor((totalSegundos % 86400) / 3600);
  const mins = Math.floor((totalSegundos % 3600) / 60);
  const segundos = totalSegundos % 60;

  if (dias > 0) return `${dias} dia(s), ${horas}h, ${mins}min e ${segundos}s`;
  if (horas > 0) return `${horas}h, ${mins}min e ${segundos}s`;
  if (mins > 0) return `${mins}min e ${segundos}s`;
  return `${segundos}s`;
}

/** Prefixo configurado no grupo (com fallback seguro para "!"). */
function prefixo(jid) {
  try {
    const p = getGroupPrefix(jid);
    return typeof p === 'string' && p ? p : '!';
  } catch {
    return '!';
  }
}

/**
 * Recarrega do Mongo o estado dos casais que estava só em memória.
 * Chamar UMA vez depois que `relacionamentos` já foi carregado (ver bot.js).
 *  - xpCasais: usa o maior Usuario.xpCasal entre os dois parceiros
 *  - xpBonus:  restaura o XP Dobro que ainda não expirou
 */
async function hidratarEstadoCasais(relacionamentos) {
  try {
    const jids = new Set();
    for (const [, r] of relacionamentos.entries()) {
      if (r.jidA) jids.add(normalizarJidUsuario(r.jidA));
      if (r.jidB) jids.add(normalizarJidUsuario(r.jidB));
    }

    let casaisRestaurados = 0;
    if (jids.size > 0) {
      const docs = await Usuario.find(
        { idWhatsApp: { $in: [...jids] } },
        { idWhatsApp: 1, xpCasal: 1 }
      ).lean();
      const xpPorJid = new Map(docs.map(d => [d.idWhatsApp, d.xpCasal || 0]));

      for (const [key, r] of relacionamentos.entries()) {
        if (xpCasais.has(key)) continue; // já tem valor em memória: não sobrescreve
        const xpA = xpPorJid.get(normalizarJidUsuario(r.jidA)) || 0;
        const xpB = xpPorJid.get(normalizarJidUsuario(r.jidB)) || 0;
        xpCasais.set(key, Math.max(xpA, xpB));
        casaisRestaurados++;
      }
    }

    const bonus = await CasalEstado.find({ tipo: 'xpBonus', expiry: { $gt: new Date() } }).lean();
    const chavesAtivas = new Set(relacionamentos.keys());
    let bonusRestaurados = 0;
    let bonusOrfaos = 0;
    for (const b of bonus) {
      const key = String(b.chave || '').replace(/^bonus:/, '');
      const expiry = new Date(b.expiry).getTime();
      if (!key || !chavesAtivas.has(key) || !Number.isFinite(expiry) || expiry <= Date.now()) {
        bonusOrfaos++;
        await CasalEstado.deleteOne({ chave: b.chave }).catch(error => {
          console.error('[relacionamento] Não foi possível limpar XP Dobro sem casal ativo:', error.message);
        });
        continue;
      }
      xpBonus.set(key, { ativo: true, expiry });
      bonusRestaurados++;
    }

    console.log(
      '[relacionamento] XP restaurado para ' + casaisRestaurados + ' casal(is); ' +
      bonusRestaurados + ' XP Dobro ativo(s) restaurado(s); ' +
      bonusOrfaos + ' bônus órfão(s) removido(s).'
    );
  } catch (e) {
    console.error('⚠️ [relacionamento] Erro ao hidratar estado dos casais:', e.message);
  }
}

// ─── Mapa: comando → item obrigatório no inventário ────────────
const ITEM_NECESSARIO = {
  flores:   { key: 'flores',   nome: 'Flores 🌹'                },
  doces:    { key: 'morango',  nome: 'Morango com Chocolate 🍓'  },
  carta:    { key: 'carta',    nome: 'Carta de Amor 💌'          },
  mimo:     { key: 'caixa',    nome: 'Caixa Presente Luxo 🎁'    },
  jantar:   { key: 'taça',     nome: 'Taça para Vinho 🍷'        },
  cinema:   { key: 'almofada', nome: 'Almofada Casal 🛋️'         },
  viajar:   { key: 'garrafa',  nome: 'Garrafa Vinho Tinto 🍾'    },
  serenata: { key: 'vela',     nome: 'Vela Aromática 🕯️'         },
  anel:     { key: 'anel',     nome: 'Anel 💍'                      },
};

const CARINHOS_SEM_ITEM = new Set(['abraco', 'beijo']);
const CARINHOS_SEM_RELACIONAMENTO = new Set(['abraco']);

async function handleCarinh(sock, msg, jid, author, senderJid, relacionamentos, cmd, emoji, verbo, xpValor = 5, imagemNome = null, videoNome = null) {
  const senderJidNormalizado = normalizarJidUsuario(senderJid);
  const found = await findRelByJid(jid, senderJidNormalizado, relacionamentos, getAlternateSenderJids(msg));
  const P = prefixo(jid); // prefixo configurado no grupo

  let key, rel;
  let jidANormalizado = null;
  let jidBNormalizado = null;
  let parcJid = null;
  const temRelacionamento = !!found;

  if (found) {
    ({ key, rel } = found);
    jidANormalizado = rel.jidA ? normalizarJidUsuario(rel.jidA) : null;
    jidBNormalizado = rel.jidB ? normalizarJidUsuario(rel.jidB) : null;
    const aliasesRemetente = getAlternateSenderJids(msg);
    const [remetenteEhA, remetenteEhB] = await Promise.all([
      sameWhatsAppIdentity(jidANormalizado, senderJidNormalizado, sock, [], aliasesRemetente),
      sameWhatsAppIdentity(jidBNormalizado, senderJidNormalizado, sock, [], aliasesRemetente),
    ]);

    // O relacionamento precisa apontar para exatamente duas identidades distintas.
    // Se ambas forem verdadeiras, o registro representa a própria pessoa nos dois lados.
    // Se ambas forem falsas, não é seguro adivinhar qual participante é o remetente.
    if (remetenteEhA === remetenteEhB) {
      await sock.sendMessage(jid, {
        text: remetenteEhA
          ? `🤔 Você não pode fazer esse carinho em si mesmo(a)!`
          : `⚠️ Não consegui identificar com segurança o seu par. O comando foi cancelado para evitar uma ação na pessoa errada.`,
      }, { quoted: msg });
      return;
    }

    parcJid = remetenteEhA ? jidBNormalizado : jidANormalizado;
  } else {
    if (!CARINHOS_SEM_RELACIONAMENTO.has(cmd)) {
      await sock.sendMessage(jid, {
        text: `💔 Você precisa estar em um relacionamento para usar *${P}${cmd}*!\n_Use *${P}casar @alguem* ou *${P}namorar @alguem* primeiro._`,
      }, { quoted: msg });
      return;
    }

    const mentionedJid =
      msg.message?.extendedTextMessage?.contextInfo?.mentionedJid?.[0] ||
      msg.message?.extendedTextMessage?.contextInfo?.participant ||
      null;

    if (!mentionedJid) {
      await enviarAjudaTico(sock, msg, jid, {
        comando: cmd,
        prefixo: P,
        titulo: 'ENVIAR UM ABRAÇO',
        descricao: 'Escolha quem receberá o carinho. O abraço pode ser enviado mesmo sem relacionamento.',
        formato: '@pessoa',
        exemplos: ['@fulano'],
        observacoes: ['Marque a pessoa ou responda a uma mensagem dela.', 'Você não pode enviar um abraço para si mesmo(a).'],
      });
      return;
    }

    parcJid = normalizarJidUsuario(mentionedJid);

    jidANormalizado = senderJidNormalizado;
    jidBNormalizado = parcJid;
    key = relKey(jid, senderJidNormalizado, parcJid);
  }

  // Abraço também aceita destinatário marcado sem relacionamento; protege esse caminho
  // contra menções à própria conta, inclusive quando ela chega como alias PN/LID.
  if (!found && parcJid && await sameWhatsAppIdentity(
    parcJid,
    senderJidNormalizado,
    sock,
    [],
    getAlternateSenderJids(msg),
  )) {
    await sock.sendMessage(jid, {
      text: '🤔 Você não pode fazer esse carinho em si mesmo(a)!',
    }, { quoted: msg });
    return;
  }

  // ── 1. Verifica Cooldown Diário PRIMEIRO (Evita consumo/consultas desnecessárias) ──
  const diarioKey = `${key}:${cmd}:${hoje()}`;

  const avisarCooldown = () => sock.sendMessage(jid, {
    text: cmd === 'abraco'
      ? `⏰ Vocês já trocaram um abraço hoje! Volte amanhã para mais um carinho. 🤗`
      : `⏰ Você já usou *${P}${cmd}* hoje! Volte amanhã, ansioso(a)! 😊`,
  }, { quoted: msg });

  // Cache em memória (rápido)
  if (diariosUsados.has(diarioKey)) {
    await avisarCooldown();
    return;
  }

  // Reserva o uso diário no Mongo (índice único em "chave"): sobrevive a restart e
  // impede que duas mensagens simultâneas consumam o item duas vezes.
  try {
    await CasalEstado.create({
      chave:  `diario:${diarioKey}`,
      tipo:   'diario',
      expiry: new Date(Date.now() + 48 * 60 * 60 * 1000), // o TTL do Mongo limpa depois
    });
  } catch (e) {
    if (e?.code === 11000) { // chave duplicada → já usou hoje (mesmo após restart)
      diariosUsados.set(diarioKey, true);
      await avisarCooldown();
      return;
    }
    // Se o Mongo falhar por outro motivo, segue só com a trava em memória.
    console.error(`[handleCarinh:${cmd}] Erro ao reservar uso diário no DB:`, e.message);
  }

  diariosUsados.set(diarioKey, true);
  const liberarUso = () => {
    diariosUsados.delete(diarioKey);
    CasalEstado.deleteOne({ chave: `diario:${diarioKey}` }).catch(() => {});
  };

  // ── 2. Define e consome item (se o comando exigir) ──
  const itemInfo  = ITEM_NECESSARIO[cmd] || null;
  const exigeItem = !CARINHOS_SEM_ITEM.has(cmd) && !!itemInfo;
  const itemKey   = itemInfo?.key  ?? cmd;
  const itemNome  = itemInfo?.nome ?? cmd;

  let consumo = null;

  if (exigeItem) {
    try {
      const userDoc = await Usuario.findOne(
        { idWhatsApp: senderJidNormalizado },
        { [`inventory.${itemKey}`]: 1 }
      ).lean();

      const qtdItem = userDoc?.inventory?.[itemKey] ?? 0;

      if (qtdItem < 1) {
        liberarUso();
        await sock.sendMessage(jid, {
          text: `🛒 Você não tem *${itemNome}* para dar!\nCompre na *${P}lojacasal* e surpreenda seu par! 💝`,
        }, { quoted: msg });
        return;
      }

      consumo = await Usuario.findOneAndUpdate(
        { idWhatsApp: senderJidNormalizado, [`inventory.${itemKey}`]: { $gte: 1 } },
        { $inc: { [`inventory.${itemKey}`]: -1 } },
        { returnDocument: 'after' }
      );

      if (!consumo) {
        liberarUso();
        await sock.sendMessage(jid, {
          text: `⚠️ Não foi possível usar o item agora. Tente novamente.`,
        }, { quoted: msg });
        return;
      }
    } catch (e) {
      liberarUso();
      throw e;
    }
  }

  // ── 3. Cálculo e Persistência de XP ──
  const xpCalculado = calcularXpCasal(temRelacionamento ? key : null, xpValor);
  const temBonus = xpCalculado.temBonus;
  const ganho = xpCalculado.ganho;
  const xpAtual  = (xpCasais.get(key) || 0) + ganho;

  xpCasais.set(key, xpAtual);

  const jidsParaXp = temRelacionamento
    ? [jidANormalizado, jidBNormalizado].filter(Boolean)
    : [senderJidNormalizado];

  const persistirXp = [
    temRelacionamento
      ? Usuario.updateMany(
          { idWhatsApp: { $in: jidsParaXp }, casadoCom: { $in: jidsParaXp }, casadoGrupo: jid },
          { $inc: { xpCasal: ganho } }
        )
      : Usuario.updateOne(
          { idWhatsApp: senderJidNormalizado },
          { $inc: { xpCasal: ganho } }
        ),
  ];
  if (temRelacionamento) {
    persistirXp.push(Relacionamento.updateOne({ chave: key }, { $inc: { xpCasal: ganho } }));
  }
  Promise.all(persistirXp).catch(e => console.error(`[handleCarinh:${cmd}] Erro ao persistir XP no DB:`, e.message));

  // ── 4. Formatação da Resposta ──
  const [nomeRemetente, nomeParceiro] = await Promise.all([
    resolveDisplayName(senderJidNormalizado, sock, {}, { preferredName: author || msg.pushName, fallback: 'Participante' }),
    parcJid
      ? resolveDisplayName(parcJid, sock, {}, { fallback: 'Parceiro(a)' })
      : Promise.resolve(rel?.nomeA === author ? rel?.nomeB : rel?.nomeA || 'Parceiro(a)'),
  ]);

  const bonusStr = temBonus ? ` _(XP Duplo ativo! +${xpValor} bônus)_` : '';
  const inventarioStr = exigeItem
    ? `\n🎒 *${itemNome}* restantes no seu inventário: *${consumo.inventory?.[itemKey] ?? 0}*`
    : '';
  const xpLabel = temRelacionamento ? 'Total do casal' : 'Seu total';

  const mensagem =
    `💞 *${nomeRemetente}* ${verbo} para *${nomeParceiro}*! 💕\n\n` +
    `💰 *+${ganho} XP*${bonusStr} | ${xpLabel}: *${xpAtual} XP*` +
    inventarioStr;

  if (videoNome) {
    try {
      const videoPath = path.join(__dirname, '..', '..', '..', 'Audio-Image', videoNome);
      const videoBuffer = fs.readFileSync(videoPath);
      await sock.sendMessage(jid, { video: videoBuffer, caption: mensagem }, { quoted: msg });
      return;
    } catch (error) {
      console.warn(`[handleCarinh:${cmd}] Não consegui enviar o vídeo ${videoNome}:`, error.message);
    }
  }

  if (imagemNome) {
    try {
      const imagemPath = path.join(__dirname, '..', '..', '..', 'Audio-Image', imagemNome);
      const imageBuffer = fs.readFileSync(imagemPath);
      await sock.sendMessage(jid, { image: imageBuffer, caption: mensagem }, { quoted: msg });
      return;
    } catch (error) {
      console.warn(`[handleCarinh:${cmd}] Não consegui enviar a imagem ${imagemNome}:`, error.message);
    }
  }

  await sock.sendMessage(jid, { text: mensagem }, { quoted: msg });
}

// ═══════════════════════════════════════════════════════════════
// ─── PEDIDO DE CASAMENTO / NAMORO ─────────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleRelacionamento(sock, msg, content, jid, author, tipo, relacionamentos, pedidosPendentes, contactNames, interfaceOptions = {}) {
  if (!String(jid || '').endsWith('@g.us')) {
    await sock.sendMessage(jid, {
      text: '💑 Os comandos /namoro e /casar precisam ser iniciados dentro do grupo em que o relacionamento ficará registrado.',
    }, { quoted: msg });
    return;
  }

  const senderJid    = normalizarJidUsuario(msg.key.participant || msg.key.remoteJid);
  const contextInfo  = content.extendedTextMessage?.contextInfo;
  const mentionedJid = contextInfo?.mentionedJid || [];

  if (mentionedJid.length === 0) {
    const comando = tipo === 'casamento' ? 'casar' : 'namorar';
    const textoComando = content?.conversation || content?.extendedTextMessage?.text || '';
    const prefixoUsado = prefixoDoComando(textoComando, comando);
    await enviarAjudaTico(sock, msg, jid, {
      comando,
      prefixo: prefixoUsado,
      titulo: tipo === 'casamento' ? 'PEDIR ALGUÉM EM CASAMENTO' : 'PEDIR ALGUÉM EM NAMORO',
      descricao: tipo === 'casamento'
        ? 'Faça um pedido de casamento a alguém do grupo. A pessoa poderá aceitar ou recusar.'
        : 'Faça um pedido de namoro a alguém do grupo. A pessoa poderá aceitar ou recusar.',
      formato: '@pessoa',
      exemplos: ['@fulano'],
      observacoes: ['Marque a pessoa que receberá o pedido.', 'O pedido é enviado no próprio grupo e precisa ser respondido por quem foi marcado.'],
      relacionados: [prefixoUsado + 'euaceito', prefixoUsado + 'eurecuso'],
      usarCartaoOficial: true,
      compactarCabecalho: true,
    });
    return;
  }

  const alvoJid = normalizarJidUsuario(mentionedJid[0]);
  if (!alvoJid || !alvoJid.includes('@')) {
    await sock.sendMessage(jid, { text: '⚠️ Não consegui identificar a pessoa marcada. Tente mencionar novamente.' }, { quoted: msg });
    return;
  }
  const nomeAlvo = await resolveDisplayName(alvoJid, sock, contactNames);
  const casamentoImediatoAutorizado = tipo === 'casamento' && await isCasalComCasamentoImediato(
    sock,
    jid,
    senderJid,
    alvoJid,
    getAlternateSenderJids(msg),
  );

  if (await sameGroupParticipant(sock, jid, senderJid, alvoJid, getAlternateSenderJids(msg))) {
    const frases = [
      '😅 Narcisista demais! Procura alguém de verdade!',
      '🤡 Casamento consigo mesmo? Tá ouvindo voz?',
      '💀 Auto-sabotagem extrema detected!',
    ];
    await sock.sendMessage(jid, {
      text: frases[Math.floor(Math.random() * frases.length)],
    }, { quoted: msg });
    return;
  }

  if (isBloqueado(senderJid)) {
    const frases = [
      `🚫 TÁ CANCELADO(A)! Sua ex te largou! Aguarde *${minutosRestantes(senderJid)} minuto(s)* para a poeira baixar! 💔`,
      `😤 Respira! Você precisa de *${minutosRestantes(senderJid)} minuto(s)* de terapia antes de tentar de novo!`,
      `💀 Seu histórico de divórcio rápido tá te perseguindo! Volta em *${minutosRestantes(senderJid)} minuto(s)*!`,
    ];
    await sock.sendMessage(jid, {
      text: frases[Math.floor(Math.random() * frases.length)],
    }, { quoted: msg });
    return;
  }

  if (isBloqueado(alvoJid)) {
    const frases = [
      `🚫 *${nomeAlvo}* tá em RECLUSÃO! O término ainda tá fresco! Volta em *${minutosRestantes(alvoJid)} minuto(s)* seu(ua) insensível! 😤`,
      `💔 Ué, qual é? *${nomeAlvo}* tá recuperando o coração! Espera *${minutosRestantes(alvoJid)} minuto(s)* pra propor!`,
    ];
    await sock.sendMessage(jid, {
      text: frases[Math.floor(Math.random() * frases.length)],
      mentions: [alvoJid],
    }, { quoted: msg });
    return;
  }

  const relacionamentoAtual = getRelacionamento(jid, senderJid, alvoJid, relacionamentos);
  const chaveDoPar = relKey(jid, senderJid, alvoJid);
  let atualizandoNamoro = false;

  if (tipo === 'casamento') {
    const tresDiasMs = 3 * 24 * 60 * 60 * 1000;
    if (!relacionamentoAtual || relacionamentoAtual.tipo !== 'namoro') {
      const mensagem = relacionamentoAtual?.tipo === 'casamento'
        ? '💍 Vocês já estão casados! Renovação de votos fica para outra ocasião. ❤️'
        : casamentoImediatoAutorizado
          ? `💍 Antes de casar, vocês precisam iniciar o namoro. Use *${prefixo(jid)}namorar* com *${nomeAlvo}* primeiro.`
          : `💍 Calma lá! Antes de casar, vocês precisam estar namorando há pelo menos *3 dias*. Use *${prefixo(jid)}namorar* com *${nomeAlvo}* primeiro.`;
      await sock.sendMessage(jid, { text: mensagem, mentions: [alvoJid] }, { quoted: msg });
      return;
    }

    const inicioNamoro = Number(relacionamentoAtual.desde) || new Date(relacionamentoAtual.desde).getTime();
    const tempoNamoro = Date.now() - inicioNamoro;
    if (!casamentoImediatoAutorizado && (!Number.isFinite(inicioNamoro) || tempoNamoro < tresDiasMs)) {
      const restanteMs = tresDiasMs - Math.max(0, tempoNamoro);
      const horasRestantes = Math.ceil(restanteMs / (60 * 60 * 1000));
      await sock.sendMessage(jid, {
        text: `⏳ Pedido de casamento bloqueado! Vocês precisam namorar por *3 dias completos*. Ainda faltam aproximadamente *${horasRestantes} hora(s)*. 💕`,
        mentions: [alvoJid],
      }, { quoted: msg });
      return;
    }
    atualizandoNamoro = true;
  }

  if (relacionamentoAtual && tipo !== 'casamento') {
    const frases = [
      `😂 Vocês já tão juntos, mas quer fazer um evento de renovação de votos? Que romântico... ou dramático!`,
      `😒 Tá querendo propor NOVAMENTE? Já era pra ter pedido em outro lugar!`,
      `😂 Vocês já tão tão casadinhos que nem precisa mais disso!`,
    ];
    await sock.sendMessage(jid, {
      text: frases[Math.floor(Math.random() * frases.length)],
    }, { quoted: msg });
    return;
  }

  const jaSender = await findRelByJid(jid, senderJid, relacionamentos, getAlternateSenderJids(msg));
  const jaAlvoAtual = await findRelByJid(jid, alvoJid, relacionamentos);
  const mesmoCasal = atualizandoNamoro && podeConverterNamoroEmCasamento({
    tipoPedido: tipo,
    chave: chaveDoPar,
    relacionamento: relacionamentoAtual,
    relA: jaSender,
    relB: jaAlvoAtual,
    ignorarPrazo: casamentoImediatoAutorizado,
  });

  if (jaSender && !mesmoCasal) {
    const frases = [
      `💔 TRAIDOR(A)! Você já tem alguém! Quer derramar todo o drama com *${prefixo(jid)}terminar*? 😤`,
      `🤡 Boa tentativa de bigamia! Termina seu relacionamento primeiro, seu(ua) miserável!`,
      `😒 Seu(ua) parceiro(a) tá aqui vendo isso... prepare-se para a guerra! 💀`,
    ];
    await sock.sendMessage(jid, {
      text: frases[Math.floor(Math.random() * frases.length)],
    }, { quoted: msg });
    return;
  }

  const jaAlvo = await findRelByJid(jid, alvoJid, relacionamentos);
  if (jaAlvo && !mesmoCasal) {
    const frases = [
      `😂 *${nomeAlvo}* JÁ tá comprometido(a)! Vai afastar esse lobisomem aí!`,
      `💔 Deprimente! *${nomeAlvo}* tá numa relação! Esse é o seu sinal pra desistir!`,
      `🚫 *${nomeAlvo}*: "Não, muito obrigado(a)! Já tenho meu/minha babe!"`,
    ];
    await sock.sendMessage(jid, {
      text: frases[Math.floor(Math.random() * frases.length)],
      mentions: [alvoJid],
    }, { quoted: msg });
    return;
  }

  const identidadesAlvo = await resolverIdentidadesRel(alvoJid);
  const pedidoExistente = [...pedidosPendentes.keys()].some(key => {
    const identidade = normalizarJidUsuario(key);
    return identidade && identidadesAlvo.has(identidade);
  });
  if (pedidoExistente) {
    await sock.sendMessage(jid, {
      text: '⏳ *' + nomeAlvo + '* já tem um pedido pendente aguardando resposta.',
      mentions: [alvoJid],
    }, { quoted: msg });
    return;
  }

  const nomePedinte = String(author || msg.pushName || 'Participante').trim();
  const normalizarNome = valor => String(valor || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLocaleLowerCase('pt-BR');
  // Dois contactos podem ter o mesmo nome salvo. Evita que o texto pareça
  // um pedido para si mesmo quando os JIDs já foram confirmados como distintos.
  const nomeAlvoMensagem = normalizarNome(nomeAlvo) === normalizarNome(nomePedinte)
    ? 'a pessoa marcada'
    : nomeAlvo;

  const pedido = {
    tipo,
    interactiveToken: interfaceOptions?.modoInterface === 'interativo'
      ? crypto.randomBytes(8).toString('hex')
      : null,
    avisosInterativos: new Set(),
    jidPedinte: senderJid,
    jidPedinteAliases: getAlternateSenderJids(msg),
    nomePedinte,
    jid,
    casamentoImediatoAutorizado,
  };
  pedidosPendentes.set(alvoJid, pedido);

  // O timer fica guardado no próprio pedido (pedido.timer): aceitar, recusar e cancelar
  // conseguem cancelá-lo. E ele só expira ESTE pedido — nunca um pedido novo feito depois.
  pedido.timer = setTimeout(() => {
    if (pedidosPendentes.get(alvoJid) !== pedido) return;
    pedidosPendentes.delete(alvoJid);
    sock.sendMessage(jid, {
      text: '⌛ O pedido de *' + nomePedinte + '* para *' + nomeAlvoMensagem + '* expirou sem resposta. Que falta de respeito!',
      mentions: [alvoJid],
    }).catch(() => {});
  }, 5 * 60 * 1000);

  const tipoEmoji = tipo === 'casamento' ? '💍' : '💝';
  const tipoVerbo = tipo === 'casamento' ? 'casar' : 'namorar';
  const caption =
    tipoEmoji + ' *' + nomePedinte + '* está pedindo *' + nomeAlvoMensagem + '* em ' + tipo + '!\n\n' +
    '*' + nomeAlvoMensagem + '*, você aceita ' + tipoVerbo + ' com *' + nomePedinte + '*? 🥺\n\n' +
    `Use *${prefixo(jid)}euaceito* ou *${prefixo(jid)}eurecuso*\n_⏰ Expira em 5 minutos_`;

  const imagemNome = tipo === 'casamento'
    ? 'pedidocasamento.jpeg'
    : escolherImagemAleatoria(IMAGENS_NAMORO);
  const imagemPath = path.join(__dirname, '..', '..', '..', 'Audio-Image', imagemNome);

  try {
    const imageBuffer = fs.readFileSync(imagemPath);
    if (interfaceOptions?.modoInterface === 'interativo') {
      await sock.sendMessage(jid, {
        text: '💌 @' + alvoJid.split('@')[0] + ', recebeste um pedido. Responde nos botões da mensagem seguinte.',
        mentions: [alvoJid],
      }, { quoted: msg }).catch(() => {});
      const enviado = await sendNativeFlowMenu(sock, jid, {
        title: tipo === 'casamento' ? '💍 PEDIDO DE CASAMENTO' : '💝 PEDIDO DE NAMORO',
        subtitle: 'Resposta da pessoa mencionada',
        bodyText: caption + '\n\n🔒 *RESPOSTA RESTRITA* — apenas a pessoa mencionada pode aceitar ou recusar este pedido. Os outros participantes podem acompanhar, mas não decidir por ela.',
        footer: 'Este pedido expira em 5 minutos',
        imageBuffer,
        buttons: [
          { label: '❤️ Aceitar', id: 'tico:relationship:accept:' + pedido.interactiveToken },
          { label: '💔 Recusar', id: 'tico:relationship:reject:' + pedido.interactiveToken },
        ],
      }).catch(error => {
        console.warn('[relacionamento] Não foi possível enviar os botões do pedido:', error.message);
        return false;
      });
      if (enviado) return;
    }
    await sock.sendMessage(jid, {
      image: imageBuffer,
      caption,
      mentions: [alvoJid],
    }, { quoted: msg });
  } catch {
    await sock.sendMessage(jid, {
      text: caption,
      mentions: [alvoJid],
    }, { quoted: msg });
  }
}

// ═══════════════════════════════════════════════════════════════
// ─── ACEITAR OU RECUSAR PEDIDO ────────────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleRespostaPedidoInterativa(sock, msg, jid, senderJid, acao, token, relacionamentos, pedidosPendentes, contactNames) {
  const pedidoEntry = [...pedidosPendentes.entries()].find(([, pedido]) =>
    pedido?.interactiveToken === String(token || '').toLowerCase() && pedido?.jid === jid
  );
  if (!pedidoEntry) {
    await sock.sendMessage(jid, {
      text: '⌛ Esse pedido já expirou ou foi respondido. O coração não espera para sempre! 😅',
    }, { quoted: msg });
    return;
  }

  const [jidAlvo, pedido] = pedidoEntry;
  const remetenteEhAlvo = await sameWhatsAppIdentity(
    jidAlvo,
    normalizarJidUsuario(senderJid),
    sock,
    [],
    getAlternateSenderJids(msg),
  );
  if (!remetenteEhAlvo) {
    const identidade = normalizarJidUsuario(senderJid) || String(senderJid || 'desconhecido');
    if (!pedido.avisosInterativos.has(identidade)) {
      pedido.avisosInterativos.add(identidade);
      const aviso = escolherAvisoInterativo([
        '😂 Calma, cupido! Este pedido tem destinatário certo. Deixa a pessoa marcada responder — não é enquete do grupo! 💌',
        '👀 Ei, coração apressado! O pedido não foi para ti. Quem foi marcado é que decide! 💘',
        '😅 Segura a emoção! Esse “sim” ou “não” é só de quem recebeu o pedido. Nada de votação popular! 💍',
        '🏹 O Cupido agradece o entusiasmo, mas acertou outra pessoa desta vez. Deixa o alvo responder! 😂',
        '🤭 Participação especial não autorizada! O pedido está à espera da pessoa marcada. 💌',
      ], pedido.ultimoAvisoInterativo);
      pedido.ultimoAvisoInterativo = aviso;
      await sock.sendMessage(jid, { text: aviso }, { quoted: msg });
    }
    return;
  }

  if (acao === 'accept') {
    return handleEuAceito(sock, msg, jid, senderJid, relacionamentos, pedidosPendentes, contactNames);
  }
  if (acao === 'reject') {
    return handleEuRecuso(sock, msg, jid, senderJid, pedidosPendentes, contactNames);
  }
}

async function handleEuAceito(sock, msg, jid, senderJid, relacionamentos, pedidosPendentes, contactNames) {
  const senderNorm = normalizarJidUsuario(senderJid);
  const pendingEntry = await findPendingRequest(senderNorm, msg, pedidosPendentes);
  const pedido = pendingEntry?.pedido;
  if (!pedido) {
    await sock.sendMessage(jid, { text: '⚠️ Você não tem nenhum pedido pendente.' }, { quoted: msg });
    return;
  }

  const nomeAlvo = await resolveDisplayName(senderNorm, sock, contactNames, {
    preferredName: msg.pushName,
  });
  const { jidPedinte, nomePedinte, jid: jidOrigem, tipo } = pedido;
  const pedinteNorm = normalizarJidUsuario(jidPedinte);
  const grupoOrigem = jidOrigem || jid;
  const relSender = await findRelByJid(grupoOrigem, senderNorm, relacionamentos, getAlternateSenderJids(msg));
  const relPedinte = await findRelByJid(
    grupoOrigem,
    pedinteNorm,
    relacionamentos,
    pedido.jidPedinteAliases || [],
  );

  // Se ambos os participantes apontam para o mesmo registo, reutiliza a sua
  // chave canónica PN/LID. A chave montada a partir do remetente pode diferir
  // quando o WhatsApp entrega a resposta pelo alias LID.
  const chaveRelacionamentoCompartilhada = relSender?.key && relSender.key === relPedinte?.key
    ? relSender.key
    : null;
  const key = chaveRelacionamentoCompartilhada || relKey(grupoOrigem, senderNorm, pedinteNorm);
  const relacionamentoAnterior = chaveRelacionamentoCompartilhada
    ? relSender.rel
    : (relacionamentos.get(key) || null);

  const identidadesSender = await resolverIdentidadesRel(senderNorm, getAlternateSenderJids(msg));
  const identidadesPedinte = await resolverIdentidadesRel(pedinteNorm, pedido.jidPedinteAliases || []);
  const idsRelacionamentoAnterior = [
    relacionamentoAnterior?.jidA,
    relacionamentoAnterior?.jidB,
  ].map(normalizarJidUsuario).filter(Boolean);
  const senderPersistido = idsRelacionamentoAnterior.find(id => identidadesSender.has(id)) || senderNorm;
  const pedintePersistido = idsRelacionamentoAnterior.find(id => identidadesPedinte.has(id)) || pedinteNorm;

  const atualizandoNamoro = podeConverterNamoroEmCasamento({
    tipoPedido: tipo,
    chave: key,
    relacionamento: relacionamentoAnterior,
    relA: relSender,
    relB: relPedinte,
    ignorarPrazo: pedido.casamentoImediatoAutorizado === true,
  });

  // O pedido de casamento é a única transição permitida sobre um relacionamento
  // existente: o mesmo casal pode converter namoro em casamento após 3 dias.
  if ((relSender || relPedinte) && !atualizandoNamoro) {
    if (pedido.timer) clearTimeout(pedido.timer);
    removePendingRequest(pedidosPendentes, pedido, pendingEntry?.key);
    await sock.sendMessage(jid, {
      text: '⚠️ Um de vocês já está em outro relacionamento. O pedido foi cancelado.',
    }, { quoted: msg });
    return;
  }

  if (tipo === 'casamento' && !atualizandoNamoro) {
    if (pedido.timer) clearTimeout(pedido.timer);
    removePendingRequest(pedidosPendentes, pedido, pendingEntry?.key);
    await sock.sendMessage(jid, {
      text: '⚠️ O namoro não está mais elegível para casamento. O pedido foi cancelado.',
    }, { quoted: msg });
    return;
  }

  const agora = Date.now();
  const tipoFinal = tipo || 'casamento';
  const datasRelacionamento = obterDatasRelacionamento({
    tipo: tipoFinal,
    agora,
    relacionamentoAtual: atualizandoNamoro ? relacionamentoAnterior : null,
  });
  const { desde: inicioRelacionamento, namoroDesde: inicioNamoro, casamentoDesde: inicioCasamento } = datasRelacionamento;
  try {
    // Persistir primeiro: se o MongoDB falhar, não anuncia nem ativa um estado
    // que desapareceria no próximo reinício.
    await syncCasamentoToDb(
      pedintePersistido,
      senderPersistido,
      tipoFinal,
      inicioRelacionamento,
      grupoOrigem,
      nomePedinte,
      nomeAlvo,
      atualizandoNamoro ? (xpCasais.get(key) || 0) : 0,
      { namoroDesde: inicioNamoro, casamentoDesde: inicioCasamento }
    );
  } catch (error) {
    await sock.sendMessage(jid, {
      text: '⚠️ Não consegui salvar o relacionamento no banco de dados. Nada foi alterado; tente aceitar novamente em alguns instantes.',
    }, { quoted: msg });
    return;
  }

  if (pedido.timer) clearTimeout(pedido.timer);
  removePendingRequest(pedidosPendentes, pedido, pendingEntry?.key);

  const xpAnterior = xpCasais.get(key) || 0;
  relacionamentos.set(key, {
    tipo: tipoFinal,
    nomeA: nomePedinte,
    nomeB: nomeAlvo,
    jidA: pedintePersistido,
    jidB: senderPersistido,
    desde: inicioRelacionamento,
    namoroDesde: inicioNamoro,
    casamentoDesde: inicioCasamento,
    idGrupo: grupoOrigem,
  });
  // A conversão de namoro para casamento conserva todo o XP já conquistado.
  xpCasais.set(key, atualizandoNamoro ? xpAnterior : 0);

  const frases = [
    `💍 CARALHOOOOO! *${nomePedinte}* e *${nomeAlvo}* são CASADOS AGORA! Corre gritando que ninguém acreditava! 😂💍`,
    `💕🏆 É NAMORO! *${nomePedinte}* e *${nomeAlvo}* tão beijando por aí! Que cena constrangedora... bora ver mais! 😏`,
    `🥳 *${nomePedinte}* conseguiu prender *${nomeAlvo}*! Tomara que a corrente segure! 🔐💍`,
    `🌟 UAUUU! Contra todos os prognósticos, *${nomePedinte}* ganhou o coração de *${nomeAlvo}*! Que surpresa! 😱`,
  ];
  const idx     = tipo === 'namoro' ? [1, 3][Math.floor(Math.random() * 2)] : [0, 2][Math.floor(Math.random() * 2)];
  const caption = frases[idx] + '\n\n💪 *Ganhem XP juntos com os comandos! Um casal fraco não vira lenda!*';

  const imagemNome = tipoFinal === 'casamento'
    ? escolherImagemAleatoria(IMAGENS_CASAMENTO_CONFIRMADO)
    : escolherImagemAleatoria(IMAGENS_NAMORO);
  const imagemPath = path.join(__dirname, '..', '..', '..', 'Audio-Image', imagemNome);

  try {
    const imageBuffer = fs.readFileSync(imagemPath);
    await sock.sendMessage(grupoOrigem, {
      image: imageBuffer,
      caption,
    });
  } catch {
    await sock.sendMessage(grupoOrigem, {
      text: caption,
    });
  }
}

async function handleEuRecuso(sock, msg, jid, senderJid, pedidosPendentes, contactNames) {
  const senderNorm = normalizarJidUsuario(senderJid);
  const pendingEntry = await findPendingRequest(senderNorm, msg, pedidosPendentes);
  const pedido = pendingEntry?.pedido;
  if (!pedido) {
    await sock.sendMessage(jid, { text: '⚠️ Você não tem nenhum pedido pendente.' }, { quoted: msg });
    return;
  }
  if (pedido.timer) clearTimeout(pedido.timer);
  removePendingRequest(pedidosPendentes, pedido, pendingEntry?.key);

  const { jidPedinte, jid: jidOrigem } = pedido;
  const pedinteNorm = normalizarJidUsuario(jidPedinte);

  const [nomeRecusante, nomePedinte] = await Promise.all([
    resolveDisplayName(senderNorm, sock, contactNames, { preferredName: msg.pushName, fallback: 'Participante' }),
    resolveDisplayName(pedinteNorm, sock, contactNames, { preferredName: pedido.nomePedinte, fallback: 'Participante' }),
  ]);
  const frases = [
    '💔 *' + nomeRecusante + '* COM TODA FORÇA recusou *' + nomePedinte + '*! DESTRUÍDO(A)! 😭😭😭',
    '🚫 *' + nomeRecusante + '* não quer nem saber! *' + nomePedinte + '* saiu de ré levando o balde de água! 🪣',
    '😒 Que MANCADA! *' + nomePedinte + '* tomou um fora espetacular de *' + nomeRecusante + '*! AHAHAHA! 😂',
    '🤡 CANCELAMENTO! *' + nomePedinte + '* é PERSONA NON GRATA na vida de *' + nomeRecusante + '*! 🚷',
  ];

  const caption = frases[Math.floor(Math.random() * frases.length)];
  const imagemNome = escolherImagemAleatoria(IMAGENS_RECUSA_RELACIONAMENTO);
  const imagemPath = path.join(__dirname, '..', '..', '..', 'Audio-Image', imagemNome);

  try {
    const imageBuffer = fs.readFileSync(imagemPath);
    await sock.sendMessage(jidOrigem || jid, {
      image: imageBuffer,
      caption,
      mentions: [senderNorm, pedinteNorm],
    });
  } catch {
    await sock.sendMessage(jidOrigem || jid, {
      text: caption,
      mentions: [senderNorm, pedinteNorm],
    });
  }
}

async function handleCancelarCasamento(sock, msg, jid, senderJid, relacionamentos) {
  const senderNorm = normalizarJidUsuario(senderJid);
  const found = await findRelByJid(jid, senderNorm, relacionamentos, getAlternateSenderJids(msg));
  if (!found) {
    await sock.sendMessage(jid, {
      text: '💔 Você não está em nenhum relacionamento para terminar.',
    }, { quoted: msg });
    return;
  }

  const { key, rel } = found;
  const remetenteEhA = await sameWhatsAppIdentity(rel.jidA, senderNorm, sock, [], getAlternateSenderJids(msg));
  const parcJid = normalizarJidUsuario(remetenteEhA ? rel.jidB : rel.jidA);
  const [nomeSelf, nomeParc] = await Promise.all([
    resolveDisplayName(senderNorm, sock, {}, { preferredName: msg.pushName, fallback: 'Participante' }),
    resolveDisplayName(parcJid, sock, {}, { fallback: 'Parceiro(a)' }),
  ]);

  try {
    // Só remove da memória depois que o término foi confirmado no MongoDB.
    await clearCasamentoDb(senderNorm, parcJid, rel.idGrupo || jid);
  } catch (error) {
    await sock.sendMessage(jid, {
      text: '⚠️ Não consegui registrar o término no banco de dados. O relacionamento continua ativo; tente novamente em alguns instantes.',
    }, { quoted: msg });
    return;
  }

  relacionamentos.delete(key);
  xpCasais.delete(key);
  xpBonus.delete(key); // o XP Dobro já foi removido no mesmo transaction do término.

  const expiry = Date.now() + 10 * 60 * 1000;
  bloqueados.set(senderNorm, expiry);
  bloqueados.set(parcJid,   expiry);

  const frases = [
    '💔 *' + nomeSelf + '* TERMINOU com *' + nomeParc + '*! Drama total! 🎭',
    '🚪 *' + nomeSelf + '* bateu a porta na cara de *' + nomeParc + '*! Sem volta! 😤',
    '💀 Fim de linha! *' + nomeSelf + '* e *' + nomeParc + '* se separaram. RIP ao casal! 🪦',
    '😭 *' + nomeParc + '* acabou de tomar um pé na bunda de *' + nomeSelf + '*! Que vexame! 🤡',
  ];

  const caption = frases[Math.floor(Math.random() * frases.length)] +
    `\n\n⏳ Ambos ficam bloqueados por *10 minutos* antes de se comprometer novamente.`;
  const imagemPath = path.join(__dirname, '..', '..', '..', 'Audio-Image', 'imagecasal4.jpg');

  try {
    const imageBuffer = fs.readFileSync(imagemPath);
    await sock.sendMessage(jid, {
      image: imageBuffer,
      caption,
    }, { quoted: msg });
  } catch {
    await sock.sendMessage(jid, { text: caption }, { quoted: msg });
  }
}

// ═══════════════════════════════════════════════════════════════
// ─── EXPORTS ──────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

const relacionamentoExtra = require(path.join(__dirname, 'extra'));
const relacionamentoFixar = require(path.join(__dirname, 'fixar'));

module.exports = Object.assign(
  {
    // ── estado compartilhado ──
    relKey,
    xpCasais,
    bloqueados,
    diariosUsados,
    ciumentosMap,
    xpBonus,

    // ── helpers ──
    hoje,
    isBloqueado,
    minutosRestantes,
    diasRestantes: minutosRestantes,
    getRelacionamento,
    syncCasamentoToDb,
    clearCasamentoDb,
    findRelByJid,
    temXpBonus,
    calcularXpCasal,
    formatarTempo,
    prefixo,
    hidratarEstadoCasais,

    // ── handlers deste arquivo ──
    handleCarinh,
    handleRelacionamento,
    handleEuAceito,
    handleEuRecuso,
    handleRespostaPedidoInterativa,
    hasPendingRequestForMessage,
    handleCancelarCasamento,
    IMAGENS_NAMORO,
    IMAGENS_CASAMENTO_CONFIRMADO,
    IMAGENS_RECUSA_RELACIONAMENTO,
    escolherImagemAleatoria,
  },
  relacionamentoExtra,
  relacionamentoFixar,
);
