'use strict';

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

const {polls,pollInput}=require('../../services/tico-scheduler/agenda-polls');
const {agendaIdentity,authorizeAgendaGroup}=require('../../services/tico-scheduler/agenda-access');
const {GroupPanelError,validGroupId}=require('../../services/tico-group-panel-access');
async function handleEnquete(sock,msg,jid,caption){
  const texto=String(caption||'').trim().replace(/^\S+\s*/u,'');
  const P=prefixoDoComando(caption,'enquete');
  const reply=(titulo,linhas)=>sock.sendMessage(jid,{text:formatarCartaoTicoOrnamentado(titulo,linhas)},{quoted:msg});
  if(!texto){return enviarAjudaTico(sock,msg,jid,{comando:'enquete',prefixo:P,titulo:'CRIAR UMA ENQUETE',descricao:'Crie enquetes nativas com acompanhamento persistente por 24 horas.',formato:'<pergunta> | <opção 1> | <opção 2>',exemplos:['Pizza ou hambúrguer?','Pizza ou hambúrguer? | Pizza | Hambúrguer','Cinema hoje? | Sim | Não | multi'],observacoes:['Sem opções: Sim, Não e Talvez.','Use lista ou resultado <código> para consultar; fechar <código> encerra a contagem do Tico.']});}
  try{
    const person=await agendaIdentity(msg.key.participant||msg.key.remoteJid),group=validGroupId(jid),[sub,code]=texto.split(/\s+/u);
    if(group)await authorizeAgendaGroup(sock,jid,person,{full:false});
    if(sub.toLowerCase()==='lista'&&texto.toLowerCase()==='lista'){
      const rows=await polls.list(jid);
      return reply('📊 ENQUETES',rows.length?rows.map(row=>'• '+row.code+' · '+row.question+' · '+row.participants+' votantes · '+(row.status==='open'?'aberta':row.status==='closed'?'encerrada':'envio incerto')):['Nenhuma enquete registrada.']);
    }
    if(sub.toLowerCase()==='resultado'&&code){
      const row=(await polls.list(jid)).find(item=>item.code===code.toLowerCase());if(!row)throw new GroupPanelError(404,'Enquete não encontrada.');
      return reply('📊 RESULTADO DA ENQUETE',[row.question,...row.options.map((op,i)=>'• '+op+': '+(row.counts[i]||0)+' voto(s)'),'Votantes: '+row.participants,'Contagem do Tico: '+(row.status==='closed'?'encerrada':'em acompanhamento')]);
    }
    if(sub.toLowerCase()==='fechar'&&code){
      let admin=false;if(group){const ctx=await authorizeAgendaGroup(sock,jid,person,{full:false});admin=ctx.role!=='member';}
      await polls.close(jid,code,person,{admin});return reply('✅ CONTAGEM ENCERRADA',['O Tico não registrará novos votos. A enquete nativa pode continuar aceitando escolhas no WhatsApp.']);
    }
    const parts=texto.split('|').map(x=>x.trim()),question=parts.shift(),options=parts.filter(Boolean);
    let multi=false;if(options.length&&/^multi(pla)?$/iu.test(options.at(-1))){multi=true;options.pop();}
    const input=pollInput(question,options,multi);
    if(input.warnings.length)await reply('📊 ENQUETE',input.warnings);
    if(group)await authorizeAgendaGroup(sock,jid,person,{send:true});
    const row=await polls.create(sock,jid,person,{question:input.question,options:input.options,selectable:input.selectable},{requestId:msg.key.id,quoted:msg});
    return reply('📊 ENQUETE REGISTRADA',['Código: '+row.code,'Acompanhamento por 24 horas.',P+'enquete resultado '+row.code]);
  }catch(error){return reply('⚠️ ENQUETE',[error instanceof GroupPanelError?error.message:'Não foi possível confirmar a enquete. Confira o WhatsApp antes de tentar novamente.']);}
}
function registerPollVoteHandler(sock){polls.register(sock);}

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

  handleTodos,
  handleAvisar,
  handleFixarGrupo,
};
