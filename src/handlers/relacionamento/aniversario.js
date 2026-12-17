/**
 * Handler de Aniversários
 * Comandos: !reganiversario, !excluiraniversario, !meuaniversario,
 *           !listaniversarios, !sistemaniversario, !menuaniversario
 */

const Aniversario = require('../../models/relationships/Aniversario');
const GrupoConfig = require('../../models/groups/GrupoConfig');
const { normalizarJid, normalizarJidUsuario, resolveDisplayName, getParticipantJids, resolveIdentityAliases } = require('../../utils/identity/identity');
const { enviarMenuComandos } = require('../menus/helpers');

// ─── Helpers ──────────────────────────────────────────────────────────────────

function getAnoAtual() {
  return new Date().getFullYear();
}

/**
  * Calcula a idade exata levando em conta o dia e mês de nascimento.
  */
function calcularIdade(dayNum, monthNum, yearNum) {
  const hoje = new Date();
  let idade = hoje.getFullYear() - yearNum;
  const mesAtual = hoje.getMonth() + 1;
  const diaAtual = hoje.getDate();

  if (mesAtual < monthNum || (mesAtual === monthNum && diaAtual < dayNum)) {
    idade--;
  }
  return Math.max(0, idade);
}

function validarData(dateStr) {
  if (!dateStr || typeof dateStr !== 'string') return null;
  const dateRegex = /^(\d{2})\/(\d{2})\/(\d{4})$/;
  const match = dateStr.trim().match(dateRegex);
  if (!match) return null;

  const [, day, month, year] = match;
  const dayNum   = parseInt(day, 10);
  const monthNum = parseInt(month, 10);
  const yearNum  = parseInt(year, 10);

  const testDate = new Date(yearNum, monthNum - 1, dayNum);
  if (testDate.getDate() !== dayNum || testDate.getMonth() !== monthNum - 1) return null;
  if (yearNum < 1900 || yearNum > getAnoAtual()) return null;

  return { day, month, year, dayNum, monthNum, yearNum };
}

function reply(sock, chatJid, msg, text, extra = {}) {
  return sock.sendMessage(chatJid, { text, ...extra }, { quoted: msg });
}

function cartaoAniversario(titulo, linhas = []) {
  return [
    `┏━ ${titulo} ━┓`,
    ...linhas.map(linha => `┋• ${linha}`),
    '┋━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
  ].join('\n');
}

// ─── !reganiversario ──────────────────────────────────────────────────────────

async function handleRegAniversario(sock, msg, jid, caption, author, senderJid) {
  if (!senderJid) return;
  const senderJidNormalizado = normalizarJidUsuario(senderJid);
  const chatJid              = normalizarJid(jid);

  const dateStr = (caption || '').replace(/^[!.,/]reganiversario\s*/i, '').trim();

  if (!dateStr) {
    return reply(sock, chatJid, msg,
      cartaoAniversario('⚠️ COMO REGISTRAR SEU ANIVERSÁRIO', [
        'Use: *!reganiversario DD/MM/AAAA*',
        'Exemplo: *!reganiversario 20/01/1997*',
      ])
    );
  }

  const parsed = validarData(dateStr);
  if (!parsed) {
    return reply(sock, chatJid, msg,
      cartaoAniversario('⚠️ DATA DE ANIVERSÁRIO INVÁLIDA', [
        `Use *DD/MM/AAAA* com um ano entre 1900 e ${getAnoAtual()}.`,
      ])
    );
  }

  const { day, month, dayNum, monthNum, yearNum } = parsed;

  try {
    await Aniversario.findOneAndUpdate(
      { idWhatsApp: senderJidNormalizado },
      { idWhatsApp: senderJidNormalizado, nome: author || null, date: dateStr },
      { upsert: true, returnDocument: 'after', runValidators: true }
    );
  } catch (e) {
    console.error('⚠️ Erro ao salvar aniversário:', e.message);
    return reply(sock, chatJid, msg, '❌ Erro ao salvar aniversário. Tente novamente!');
  }

  const age       = calcularIdade(dayNum, monthNum, yearNum);
  const tagAuthor = author && author !== 'Usuário' ? author : await resolveDisplayName(senderJidNormalizado, sock, {}, { fallback: 'Você' });

  return reply(sock, chatJid, msg,
    cartaoAniversario('✅ ANIVERSÁRIO REGISTRADO!', [
      `🎂 ${tagAuthor} faz aniversário em *${day}/${month}*`,
      `📅 Idade atual: *${age} anos*`,
    ]),
    { mentions: [senderJidNormalizado] }
  );
}

// ─── !excluiraniversario ──────────────────────────────────────────────────────

async function handleExcluirAniversario(sock, msg, jid, author, senderJid) {
  if (!senderJid) return;
  const senderJidNormalizado = normalizarJidUsuario(senderJid);
  const chatJid              = normalizarJid(jid);

  let deletado;
  try {
    deletado = await Aniversario.findOneAndDelete({ idWhatsApp: senderJidNormalizado });
  } catch (e) {
    console.error('⚠️ Erro ao excluir aniversário:', e.message);
    return reply(sock, chatJid, msg, '❌ Erro ao excluir aniversário. Tente novamente!');
  }

  if (!deletado) {
    return reply(sock, chatJid, msg,
      cartaoAniversario('⚠️ NENHUM ANIVERSÁRIO REGISTRADO', [
        'Não há uma data cadastrada para remover.',
      ])
    );
  }

  const tagAuthor = author && author !== 'Usuário' ? author : await resolveDisplayName(senderJidNormalizado, sock, {}, { fallback: 'Você' });
  return reply(sock, chatJid, msg,
    cartaoAniversario('✅ ANIVERSÁRIO REMOVIDO!', [
      `O aniversário de *${tagAuthor}* foi removido com sucesso!`,
    ]),
    { mentions: [senderJidNormalizado] }
  );
}

// ─── !meuaniversario ──────────────────────────────────────────────────────────

async function handleMeuAniversario(sock, msg, jid, author, senderJid) {
  if (!senderJid) return;
  const senderJidNormalizado = normalizarJidUsuario(senderJid);
  const chatJid              = normalizarJid(jid);

  let entry;
  try {
    entry = await Aniversario.findOne({ idWhatsApp: senderJidNormalizado }).lean();
  } catch (e) {
    console.error('⚠️ Erro ao buscar aniversário:', e.message);
    return reply(sock, chatJid, msg, '❌ Erro ao buscar seu aniversário. Tente novamente!');
  }

  if (!entry || !entry.date) {
    return reply(sock, chatJid, msg,
      cartaoAniversario('⚠️ ANIVERSÁRIO NÃO REGISTRADO', [
        'Você ainda não tem uma data cadastrada.',
        'Use: *!reganiversario DD/MM/AAAA*',
      ])
    );
  }

  const parsed = validarData(entry.date);
  if (!parsed) {
    return reply(sock, chatJid, msg,
      cartaoAniversario('⚠️ DATA DE ANIVERSÁRIO INVÁLIDA', [
        'O registro encontrado está num formato inválido.',
      ])
    );
  }

  const { day, month, year, dayNum, monthNum, yearNum } = parsed;
  const age       = calcularIdade(dayNum, monthNum, yearNum);
  const tagAuthor = author && author !== 'Usuário' ? author : await resolveDisplayName(senderJidNormalizado, sock, {}, { fallback: 'Você' });

  return reply(sock, chatJid, msg,
    cartaoAniversario('🎂 SEU ANIVERSÁRIO', [
      `👤 ${tagAuthor}`,
      `📅 Data: *${day}/${month}/${year}*`,
      `📊 Idade atual: *${age} anos*`,
    ]),
    { mentions: [senderJidNormalizado] }
  );
}

// ─── !listaniversarios ────────────────────────────────────────────────────────

async function handleListAniversarios(sock, msg, jid, contactNames = {}) {
  const chatJid = normalizarJid(jid);

  let list;
  try {
    list = await Aniversario.find().lean();
  } catch (e) {
    console.error('⚠️ Erro ao listar aniversários:', e.message);
    return reply(sock, chatJid, msg, '❌ Erro ao carregar lista. Tente novamente!');
  }

  if (chatJid.endsWith('@g.us')) {
    try {
      const meta = await sock.groupMetadata(chatJid);
      const membrosSet = new Set(meta.participants.flatMap(getParticipantJids));
      const membrosAliases = await resolveIdentityAliases([...membrosSet]);
      for (const alias of membrosAliases) membrosSet.add(alias);
      const membrosSetLower = new Set([...membrosSet].map(id => id.toLowerCase()));
      list = list.filter(entry => entry.idWhatsApp && membrosSetLower.has(normalizarJidUsuario(entry.idWhatsApp).toLowerCase()));
    } catch (e) {
      console.error('⚠️ Erro ao filtrar aniversários por grupo:', e.message);
    }
  }

  if (!list.length) {
    return reply(sock, chatJid, msg,
      cartaoAniversario('📅 LISTA DE ANIVERSÁRIOS', [
        'Nenhum aniversário registrado ainda.',
      ])
    );
  }

  // Ordena cronologicamente por Mês e Dia (mais próximo no calendário)
  list.sort((a, b) => {
    const pA = validarData(a.date);
    const pB = validarData(b.date);
    if (!pA) return 1;
    if (!pB) return -1;
    if (pA.monthNum !== pB.monthNum) return pA.monthNum - pB.monthNum;
    return pA.dayNum - pB.dayNum;
  });

  const linhas = await Promise.all(list.map(async entry => {
    const parsed = validarData(entry.date);
    if (!parsed) return null;
    const { day, month, year, dayNum, monthNum, yearNum } = parsed;
    const idade = calcularIdade(dayNum, monthNum, yearNum);
    const nome = await resolveDisplayName(entry.idWhatsApp, sock, contactNames, {
      preferredName: entry.nome,
      fallback: 'Participante',
    });
    return '🎂 *' + nome + '* • *' + day + '/' + month + '/' + year + '* (' + idade + ' anos)';
  }));
  const linhasValidas = linhas.filter(Boolean);
  const texto = cartaoAniversario('📅 LISTA DE ANIVERSÁRIOS', [
    ...linhasValidas,
    `📊 Total: *${linhasValidas.length}* aniversário(s) registrado(s)`,
  ]);

  return reply(sock, chatJid, msg, texto);
}

// ─── !sistemaniversario ───────────────────────────────────────────────────────

async function handleSistemaAniversario(sock, msg, jid, isGroupAdmin) {
  const chatJid = normalizarJid(jid);

  if (!isGroupAdmin) {
    return reply(sock, chatJid, msg, '⚠️ Apenas admins podem usar esse comando.');
  }

  try {
    const config = await GrupoConfig.findOneAndUpdate(
      { idGrupo: chatJid },
      [{ $set: { sistemaAniversario: { $not: '$sistemaAniversario' } } }],
      { returnDocument: 'after', upsert: true }
    );

    const status = config.sistemaAniversario ? '✅ ativado' : '❌ desativado';
    return reply(sock, chatJid, msg,
      cartaoAniversario('⚙️ SISTEMA DE ANIVERSÁRIOS', [
        `O sistema foi ${status} para este grupo!`,
      ])
    );
  } catch (e) {
    console.error('⚠️ Erro ao alterar sistema de aniversário:', e.message);
    return reply(sock, chatJid, msg, '❌ Erro ao alterar configuração. Tente novamente!');
  }
}

// ─── !menuaniversario ─────────────────────────────────────────────────────────

async function handleMenuAniversario(sock, msg, jid, getPrefix) {
  const chatJid = normalizarJid(jid);
  const P       = typeof getPrefix === 'function' ? getPrefix(chatJid) : '!';

  const menu =
`┏━ 🎂 MENU DE ANIVERSÁRIOS ━┓
┋• 📝 *REGISTRO*
┋  ▸ ${P}reganiversario <DD/MM/AAAA>
┋  ▸ ${P}excluiraniversario
┋
┋• 📊 *CONSULTAS*
┋  ▸ ${P}meuaniversario
┋  ▸ ${P}listaniversarios
┋
┋• ⚙️ *SISTEMA*
┋  ▸ ${P}sistemaniversario
┋━━━━━━━━━━━━━━━━━━━━━━━━━━━━`;

  return enviarMenuComandos(sock, msg, chatJid, menu);
}

// ─── Exportar ─────────────────────────────────────────────────────────────────

module.exports = {
  handleRegAniversario,
  handleExcluirAniversario,
  handleMeuAniversario,
  handleListAniversarios,
  handleSistemaAniversario,
  handleMenuAniversario,
};