'use strict';

const { getAggregateVotesInPollMessage } = require('@whiskeysockets/baileys');
const { resolveDisplayName, getParticipantJids } = require('../../utils/identity');
const { normalizarJidUsuario } = require('../../utils/identity');
const { prefixoDoComando, enviarAjudaTico } = require('../../utils/tico-help');
const { formatarCartaoTicoOrnamentado } = require('../../services/tico-messages/formatting');

const {
  somenteGrupo,
  checkAdmin,
  getGroupMetadataCached,
  isBotJid,
} = require('./helpers');

/** @type {Map<string, Array<{ texto: string, data: number }>>} */
const grupoAvisosMap = new Map();

// ═══════════════════════════════════════════════════════════════
// ─── !sorteio ──────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleSorteio(sock, msg, content, jid, botJid, contactNames, caption = '') {
  // Optional text after the command supplies the draw title.
  const titulo = String(caption || '').trim().replace(/^\S+\s*/, '').replace(/\s+/g, ' ').trim();
  if (titulo.length > 160) {
    await sock.sendMessage(jid, {
      text: '\u26A0\uFE0F O t\u00edtulo do sorteio deve ter no m\u00e1ximo *160 caracteres*.',
    }, { quoted: msg });
    return;
  }

  const mentions = content.extendedTextMessage?.contextInfo?.mentionedJid || [];
  const seen = new Set();
  let participantes = mentions.filter(p => {
    const base = normalizarJidUsuario(p) || p;
    if (seen.has(base)) return false;
    seen.add(base);
    return true;
  });

  if (participantes.length === 0 && somenteGrupo(jid)) {
    try {
      const meta = await getGroupMetadataCached(sock, jid);
      if (meta?.participants) {
        participantes = meta.participants
          .filter(p => p && !isBotJid(getParticipantJids(p)[0], botJid, getParticipantJids(p)))
          .map(p => getParticipantJids(p)[0])
          .filter(Boolean);
      }
    } catch (err) {
      console.error('[handleSorteio] Erro ao buscar metadata:', err.message);
    }
  }

  if (participantes.length < 2) {
    await sock.sendMessage(jid, {
      text: '\u26A0\uFE0F Preciso de pelo menos *2 participantes*!\nMarque quem vai concorrer ou use em um grupo com mais gente.',
    }, { quoted: msg });
    return;
  }

  const tituloLinha = titulo ? '\u{1F381} *' + titulo + '*\n\n' : '';
  await sock.sendMessage(jid, {
    text: tituloLinha + '\u{1F3B0} *SORTEANDO...*\n\nEntre *' + participantes.length + '* participante(s)...\n\n_Girando a roleta.._ \u{1F300}',
  }, { quoted: msg });
  await new Promise(r => setTimeout(r, 1500));

  const vencedor = participantes[Math.floor(Math.random() * participantes.length)];
  const vencedorJid = normalizarJidUsuario(vencedor) || vencedor;
  const vencedorNumero = vencedorJid.split('@')[0];
  const nome = await resolveDisplayName(vencedor, sock, contactNames);

  await sock.sendMessage(jid, {
    text:
      tituloLinha +
      '\u{1F389}\u{1F3C6} *RESULTADO DO SORTEIO* \u{1F3C6}\u{1F389}\n\n' +
      '\u{1F451} Vencedor: *@' + vencedorNumero + '* (' + nome + ')\n\n' +
      '\u{1F38A} Parab\u00e9ns, ' + nome + '! Voc\u00ea foi sorteado(a) entre *' + participantes.length + '* participante(s)!\n\n' +
      '_Boa sorte foi voc\u00ea que teve!_ \u{1F340}',
    mentions: [vencedorJid],
  }, { quoted: msg });
}

// ═══════════════════════════════════════════════════════════════
// ─── !enquete ──────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

const MAX_POLL_OPTIONS = 12;

// Map<messageKeyId, { message, question, options, jid, tallies, createdAt }>
const activePolls = new Map();

const POLL_TTL_MS = 24 * 60 * 60 * 1000; // enquetes "expiram" da memória após 24h

function limparPollsAntigos() {
  const agora = Date.now();
  for (const [id, poll] of activePolls.entries()) {
    if (agora - (poll.createdAt || 0) > POLL_TTL_MS) {
      activePolls.delete(id);
    }
  }
}

// Limpeza agendada automática a cada 30 minutos (evita vazamento de memória)
const pollCleanupTimer = setInterval(limparPollsAntigos, 30 * 60 * 1000);
// O temporizador não deve impedir o processo de encerrar em testes ou scripts.
pollCleanupTimer.unref?.();

async function handleEnquete(sock, msg, jid, caption) {
  limparPollsAntigos();

  const texto = String(caption || '').replace(/^[!.,\/#]enquete\s*/i, '').trim();
  if (!texto) {
    await enviarAjudaTico(sock, msg, jid, {
      comando: 'enquete',
      prefixo: prefixoDoComando(caption, 'enquete'),
      titulo: 'CRIAR UMA ENQUETE',
      descricao: 'Faça uma pergunta para o grupo e receba votos dos participantes.',
      formato: '<pergunta> | <opção 1> | <opção 2>',
      exemplos: ['Pizza ou hambúrguer?', 'Pizza ou hambúrguer? | Pizza | Hambúrguer', 'Cinema hoje? | Sim | Não | multi'],
      observacoes: ['Sem opções, o Tico cria automaticamente: Sim, Não e Talvez.', 'Adicione multi ao final para permitir múltiplas escolhas.', 'O WhatsApp aceita até 12 opções.'],
    });
    return;
  }

  const partes = texto.split('|').map(p => p.trim());
  const pergunta = partes.shift() || '';
  let opcoesBrutas = partes.filter(Boolean);

  if (pergunta.length > 255) {
    await sock.sendMessage(jid, { text: '⚠️ A pergunta da enquete deve ter no máximo 255 caracteres.' }, { quoted: msg });
    return;
  }
  if (opcoesBrutas.some(op => op.length > 100)) {
    await sock.sendMessage(jid, { text: '⚠️ Cada opção deve ter no máximo 100 caracteres.' }, { quoted: msg });
    return;
  }

  let isMulti = false;
  if (opcoesBrutas.length && /^multi(pla)?$/i.test(opcoesBrutas[opcoesBrutas.length - 1])) {
    isMulti = true;
    opcoesBrutas = opcoesBrutas.slice(0, -1);
  }

  const avisos = [];
  let opcoesFinais;

  if (opcoesBrutas.length === 0) {
    opcoesFinais = ['Sim', 'Não', 'Talvez'];
  } else {
    if (opcoesBrutas.length === 1) {
      await sock.sendMessage(jid, {
        text: '⚠️ Enquete precisa de pelo menos 2 opções (ou nenhuma, para Sim/Não/Talvez).',
      }, { quoted: msg });
      return;
    }

    const vistos = new Set();
    const semDuplicatas = [];
    const duplicatasRemovidas = [];
    for (const op of opcoesBrutas) {
      const chave = op.toLowerCase();
      if (vistos.has(chave)) {
        duplicatasRemovidas.push(op);
      } else {
        vistos.add(chave);
        semDuplicatas.push(op);
      }
    }
    if (duplicatasRemovidas.length) {
      avisos.push(`🔁 Opções duplicadas removidas: ${duplicatasRemovidas.join(', ')}`);
    }

    if (semDuplicatas.length > MAX_POLL_OPTIONS) {
      avisos.push(
        `✂️ WhatsApp permite no máximo ${MAX_POLL_OPTIONS} opções. ` +
        `Removidas: ${semDuplicatas.slice(MAX_POLL_OPTIONS).join(', ')}`
      );
    }
    opcoesFinais = semDuplicatas.slice(0, MAX_POLL_OPTIONS);

    if (opcoesFinais.length < 2) {
      await sock.sendMessage(jid, {
        text: '⚠️ Depois de remover duplicatas, sobrou menos de 2 opções válidas.',
      }, { quoted: msg });
      return;
    }
  }

  if (avisos.length) {
    await sock.sendMessage(jid, { text: avisos.join('\n') }, { quoted: msg });
  }

  const sent = await sock.sendMessage(jid, {
    poll: {
      name: pergunta,
      values: opcoesFinais,
      selectableCount: isMulti ? opcoesFinais.length : 1,
    },
  }, { quoted: msg });

  activePolls.set(sent.key.id, {
    message: sent,
    question: pergunta,
    options: opcoesFinais,
    jid,
    tallies: new Map(opcoesFinais.map(o => [o, 0])),
    createdAt: Date.now(),
  });
}

// ─── Vote tallying ────────────────────────────────────────────
function registerPollVoteHandler(sock) {
  sock.ev.on('messages.update', (updates) => {
    for (const { key, update } of updates) {
      if (!update.pollUpdates) continue;

      const poll = activePolls.get(key.id);
      if (!poll) continue;

      try {
        const aggregated = getAggregateVotesInPollMessage({
          message: poll.message,
          pollUpdates: update.pollUpdates,
        });

        for (const result of aggregated) {
          poll.tallies.set(result.name, result.voters.length);
        }
      } catch (err) {
        console.error('[registerPollVoteHandler] Erro ao computar voto de enquete:', err?.message || err);
      }
    }
  });
}

// ═══════════════════════════════════════════════════════════════
// ─── !todos ────────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleTodos(sock, msg, jid, caption) {
  if (!somenteGrupo(jid)) {
    await sock.sendMessage(jid, { text: '⚠️ Apenas em grupos.' }, { quoted: msg }); return;
  }
  if (!await checkAdmin(sock, msg, jid, 'todos')) return;

  let meta;
  try {
    meta = await getGroupMetadataCached(sock, jid);
  } catch (err) {
    console.error('[handleTodos] Erro:', err.message);
    await sock.sendMessage(jid, { text: '❌ Não consegui buscar os membros.' }, { quoted: msg }); return;
  }

  if (!meta?.participants) {
    await sock.sendMessage(jid, { text: '❌ Não consegui buscar os membros.' }, { quoted: msg }); return;
  }

  // Ghost Mention: keep JIDs only in the message metadata.
  // Usa um unico JID principal por participante; prioriza participant.id.
  const seenMembers = new Set();
  const members = meta.participants
    .map(participant => getParticipantJids(participant)[0])
    .filter(member => {
      if (!member || seenMembers.has(member)) return false;
      seenMembers.add(member);
      return true;
    });
  let mensagem = String(caption || '').replace(/^[!.,\/#]todos\s*/i, '').trim();
  const linhasMensagem = mensagem.split(/\r?\n/u);
  const possuiCabecalhoAntigo =
    /^\u250f\u2509+.*\u2513$/u.test(linhasMensagem[0] || '') &&
    /^\u250b\u2726\s.+\s\u2726$/u.test(linhasMensagem[1] || '') &&
    /^\u2517\u2509+.*\u251b$/u.test(linhasMensagem[2] || '');

  if (possuiCabecalhoAntigo) {
    mensagem = linhasMensagem.slice(3).join('\n').replace(/\n?\u250b\u2501{3,}\s*$/u, '').trim();
  }

  // Substitui a frase longa anterior pelo titulo compacto.
  if (/^(?:\u{1F4E2}\s*)?\*?Aten\u00e7\u00e3o galera!?\*?$/iu.test(mensagem)) mensagem = '';

  const texto = formatarCartaoTicoOrnamentado(
    '\u{1F4E2} Aten\u00e7\u00e3o!',
    mensagem ? mensagem.split(/\r?\n/u) : []
  );

  await sock.sendMessage(jid, {
    text: texto,
    mentions: members,
  }, { quoted: msg });
}

// ═══════════════════════════════════════════════════════════════
// ─── !avisar ──────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleAvisar(sock, msg, jid, caption) {
  if (!somenteGrupo(jid)) {
    await sock.sendMessage(jid, { text: '⚠️ Este comando só funciona em grupos.' }, { quoted: msg });
    return;
  }
  if (!await checkAdmin(sock, msg, jid, 'avisar')) return;

  const aviso = caption.replace(/^[!.,\/#]*avisar\s*/i, '').trim();
  if (!aviso) {
    await enviarAjudaTico(sock, msg, jid, {
      comando: 'avisar',
      prefixo: prefixoDoComando(caption, 'avisar'),
      titulo: 'PUBLICAR UM AVISO',
      descricao: 'Envie um comunicado ao grupo. O Tico menciona os participantes sem exibir os @números no texto.',
      formato: '<mensagem>',
      exemplos: ['Reunião hoje às 20h!', 'A manutenção começará às 22h.'],
      observacoes: ['A mensagem inclui data e número do aviso.', 'Apenas administradores podem publicar avisos.'],
      relacionados: [prefixoDoComando(caption, 'avisar') + 'fixargrupo'],
    });
    return;
  }

  if (!grupoAvisosMap.has(jid)) grupoAvisosMap.set(jid, []);
  const lista = grupoAvisosMap.get(jid);

  let members = [];
  try {
    const meta = await getGroupMetadataCached(sock, jid);
    if (!Array.isArray(meta?.participants) || meta.participants.length === 0) {
      throw new Error('A metadata do grupo não contém participantes.');
    }

    // Usa a mesma Ghost Mention do !todos: um JID principal por participante,
    // com suporte a PN/LID e deduplicação, sem exibir @números no texto.
    const participantJids = meta.participants.map(participant =>
      getParticipantJids(participant)[0]
    );
    if (participantJids.some(member => !member)) {
      throw new Error('Um ou mais participantes não possuem JID resolvível.');
    }
    members = [...new Set(participantJids)];

    if (members.length === 0) {
      throw new Error('Não foi possível resolver os JIDs dos participantes.');
    }
  } catch (err) {
    console.error('[handleAvisar] Erro ao identificar todos os membros:', err.message);
    await sock.sendMessage(jid, {
      text: '❌ Não consegui identificar todos os participantes. O aviso não foi publicado para evitar uma marcação incompleta.',
    }, { quoted: msg });
    return;
  }

  const agora    = new Date();
  const dataStr  = agora.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const horaStr  = agora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const numAviso = Math.min(lista.length + 1, 10);
  const textoAviso = formatarCartaoTicoOrnamentado('📢 AVISO DO GRUPO', [
    aviso,
    '',
    `📅 ${dataStr} às ${horaStr}`,
    `📋 Aviso nº ${numAviso}`,
  ]);

  await sock.sendMessage(jid, {
    text: textoAviso,
    // Ghost Mention: JIDs ficam nos metadados do WhatsApp, sem poluir o texto.
    mentions: members,
  }, { quoted: msg });
  lista.push({ texto: aviso, data: Date.now() });
  if (lista.length > 10) lista.shift();
}

// ═══════════════════════════════════════════════════════════════
// ─── !fixargrupo ──────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════

async function handleFixarGrupo(sock, msg, content, jid, caption) {
  if (!somenteGrupo(jid)) {
    await sock.sendMessage(jid, { text: '⚠️ Apenas em grupos.' }, { quoted: msg }); return;
  }
  if (!await checkAdmin(sock, msg, jid, 'fixargrupo')) return;

  const args = caption.replace(/^[!.,\/#]fixargrupo\s*/i, '').trim();

  if (args === 'ver') {
    const lista = grupoAvisosMap.get(jid) || [];
    if (lista.length === 0) {
      await sock.sendMessage(jid, { text: 'ℹ️ Nenhum aviso salvo.' }, { quoted: msg }); return;
    }
    const ultimo = lista[lista.length - 1];
    const data   = new Date(ultimo.data).toLocaleString('pt-BR');
    await sock.sendMessage(jid, {
      text: `📌 *AVISO FIXADO*\n\n${ultimo.texto}\n\_Publicado em: ${data}_`,
    }, { quoted: msg });
    return;
  }

  const quotedMsg = content?.extendedTextMessage?.contextInfo?.quotedMessage;
  if (!quotedMsg) {
    const textoComando = caption || content?.conversation || content?.extendedTextMessage?.text || '';
    await enviarAjudaTico(sock, msg, jid, {
      comando: 'fixargrupo',
      prefixo: prefixoDoComando(textoComando, 'fixargrupo'),
      titulo: 'FIXAR UM AVISO',
      descricao: 'Registre uma mensagem para que o grupo possa consultá-la novamente.',
      formato: '(responder à mensagem)',
      exemplos: ['responda a uma mensagem e envie o comando', 'ver'],
      observacoes: ['Use ver para consultar o último aviso registrado.', 'O comando precisa ser usado como resposta à mensagem que deseja fixar.'],
    });
    return;
  }

  const texto =
    quotedMsg.conversation ||
    quotedMsg.extendedTextMessage?.text ||
    quotedMsg.imageMessage?.caption ||
    quotedMsg.videoMessage?.caption ||
    quotedMsg.documentMessage?.caption ||
    '<mídia>';

  if (!grupoAvisosMap.has(jid)) grupoAvisosMap.set(jid, []);
  const lista = grupoAvisosMap.get(jid);
  lista.push({ texto, data: Date.now() });
  if (lista.length > 10) lista.shift();

  await sock.sendMessage(jid, {
    text: `📌 *Aviso fixado com sucesso!*\n\nUse *!fixargrupo ver* para visualizar a qualquer momento.`,
  }, { quoted: msg });
}

module.exports = {
  handleSorteio,
  handleEnquete,
  registerPollVoteHandler,
  activePolls,
  handleTodos,
  handleAvisar,
  handleFixarGrupo,
};
