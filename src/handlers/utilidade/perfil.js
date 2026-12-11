'use strict';

const path = require('path');
const fs   = require('fs');
const { fetchBuffer } = require(path.join(__dirname, '..', '..', 'fetchurl'));
const Usuario = require(path.join(__dirname, '..', '..', 'models', 'Usuario'));
const CarteiraGrupo = require(path.join(__dirname, '..', '..', 'models', 'CarteiraGrupo'));
const { ACESSORIOS_CASAL } = require('../diversao/acessoriosCasal');

const { resolveUsuarioInfo, normalizarJid, resolveIdentityAliases } = require(path.join(__dirname, '..', '..', 'utils', 'identity'));
const { calcularMensagensPerfil, calcularMensagensGrupoPerfil, somarContagensIdentidades } = require(path.join(__dirname, '..', '..', 'utils', 'message-count'));
const { countGroupCounter, listGroupCounters } = require(path.join(__dirname, '..', '..', 'utils', 'group-activity'));
const { formatarSaldo } = require(path.join(__dirname, '..', '..', 'utils', 'carteira'));
const { logError } = require(path.join(__dirname, '..', '..', 'utils', 'logging'));
const { formatarCartaoTicoOrnamentado, compactarCabecalhoCartaoTico } = require(path.join(__dirname, '..', '..', 'utils', 'mensagens'));
const { enviarMensagemSemCartao } = require('../diversao/tico-ui');

const PET_EMOJIS = {
  tubarao: '🦈', dragao: '🐉', falcao: '🦅', leao: '🦁', tigre: '🐯',
  lobo: '🐺', urso: '🐻', macaco: '🐵', raposa: '🦊', coelho: '🐰',
  gato: '🐱', cachorro: '🐶', elefante: '🐘', girafa: '🦒', pinguim: '🐧',
  coruja: '🦉', fenix: '🔥', feneco: '🦝', leao_marinho: '🦭',
};

function extractNumber(jidStr) {
  if (!jidStr) return '';
  return jidStr.split('@')[0].split(':')[0];
}

function isLidJid(jidStr) {
  return typeof jidStr === 'string' && jidStr.endsWith('@lid');
}

function numeroSeguro(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function formatarCabecalhoPerfil() {
  return compactarCabecalhoCartaoTico(
    formatarCartaoTicoOrnamentado('👤 PERFIL DO USUÁRIO', [])
  ).split('\n')[0];
}

function textoPerfilSeguro(value, maxLength = 120) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength)
    .replace(/([*_~\x60])/g, '\\$1');
}

function combinarCarteirasPerfil(carteiras) {
  const validas = (Array.isArray(carteiras) ? carteiras : [])
    .filter(item => item && typeof item === 'object');
  if (!validas.length) return null;

  const ordenadas = [...validas].sort((a, b) =>
    numeroSeguro(b.gold) - numeroSeguro(a.gold) ||
    numeroSeguro(b.xp) - numeroSeguro(a.xp)
  );
  const comBanco = ordenadas.find(item => numeroSeguro(item.banco?.amount) > 0);
  const comPet = ordenadas.find(item => item.pet?.name || item.pet?.nome);

  return {
    ...ordenadas[0],
    gold: Math.max(...ordenadas.map(item => numeroSeguro(item.gold))),
    xp: Math.max(...ordenadas.map(item => numeroSeguro(item.xp))),
    banco: comBanco?.banco ?? ordenadas[0].banco ?? null,
    pet: comPet?.pet ?? null,
  };
}

let birthdaysCache = { mtimeMs: -1, birthdays: null };

function obterAniversarioIdentidades(identidades, dataPath = path.resolve(__dirname, '../../../data.json')) {
  let stat;
  try {
    stat = fs.statSync(dataPath);
  } catch (error) {
    console.warn('⚠️ Não foi possível localizar os aniversários do perfil:', error.message);
    return null;
  }

  if (!birthdaysCache.birthdays || birthdaysCache.mtimeMs !== stat.mtimeMs) {
    try {
      const parsed = JSON.parse(fs.readFileSync(dataPath, 'utf8') || '{}');
      birthdaysCache = {
        mtimeMs: stat.mtimeMs,
        birthdays: parsed?.birthdays && typeof parsed.birthdays === 'object'
          ? parsed.birthdays
          : {},
      };
    } catch (error) {
      // Memoriza também a falha até o ficheiro mudar, evitando reler um JSON inválido
      // a cada execução do comando /perfil.
      birthdaysCache = { mtimeMs: stat.mtimeMs, birthdays: {} };
      console.warn('⚠️ Não foi possível carregar o aniversário do perfil:', error.message);
      return null;
    }
  }

  for (const id of identidades || []) {
    const aniversario = birthdaysCache.birthdays?.[id]?.date;
    if (aniversario) return aniversario;
  }
  return null;
}

function deveExibirTelefone({ userData, usuariosEquivalentes = [], alvoJid, senderJid, identities } = {}) {
  const proprioPerfil = alvoJid === senderJid ||
    (normalizarJid(senderJid) && identities?.has?.(normalizarJid(senderJid)));
  const telefonePrivado = userData?.mostrarTelefonePublico === false ||
    usuariosEquivalentes.some(usuario => usuario?.mostrarTelefonePublico === false);
  return !telefonePrivado || Boolean(proprioPerfil);
}

function jidEquivalentes(userInfo, alvoJid) {
  return new Set([
    alvoJid, userInfo?.jid, userInfo?.resolvedJid, userInfo?.pnJid, userInfo?.lidJid,
  ].filter(value => typeof value === 'string' && value.length > 0));
}

function formatarDataAniversario(dataString, agora = new Date()) {
  const partes = String(dataString || '').split('/');
  if (partes.length !== 3) return '';
  const [dia, mes, ano] = partes.map(Number);
  if (!dia || !mes || !ano || mes < 1 || mes > 12 || dia < 1 || dia > 31 || ano > agora.getFullYear()) return '';

  const nascimento = new Date(ano, mes - 1, dia);
  if (nascimento.getFullYear() !== ano || nascimento.getMonth() !== mes - 1 || nascimento.getDate() !== dia) return '';

  const hoje = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate());
  let idade = agora.getFullYear() - ano;
  const aniversarioEsteAno = new Date(agora.getFullYear(), mes - 1, dia);
  if (aniversarioEsteAno > hoje) idade--;

  let proximo = aniversarioEsteAno;
  if (proximo < hoje) proximo = new Date(agora.getFullYear() + 1, mes - 1, dia);
  const dias = Math.round((proximo - hoje) / 86400000);
  return `🎂 ${String(dia).padStart(2, '0')}/${String(mes).padStart(2, '0')}/${ano}  ·  ${idade} anos  ·  ${dias === 0 ? '🥳 Hoje!' : `em ${dias} dia(s)`}`;
}

async function handlePerfil(sock, msg, content, jid, contactNames, msgCount, cmdCount, stickerCount, relacionamentos, groupMsgCount, groupCmdCount, groupStickerCount) {
  const contextInfo = content?.extendedTextMessage?.contextInfo
                    || msg?.message?.extendedTextMessage?.contextInfo;
  const mentions  = Array.isArray(contextInfo?.mentionedJid) ? contextInfo.mentionedJid : [];
  const senderJid = msg?.key?.participant || msg?.key?.remoteJid;
  const alvoJid   = mentions[0] || contextInfo?.participant || senderJid;
  if (!alvoJid || !jid) {
    await sock.sendMessage(jid || senderJid, { text: '⚠️ Não consegui identificar o usuário para montar o perfil.' }, { quoted: msg });
    return;
  }

  // Resolve informações completas do usuário (LID, PN, telefone, nome e registo).
  let userInfo;
  try {
    userInfo = await resolveUsuarioInfo(alvoJid, sock, contactNames);
  } catch (error) {
    logError('handlePerfil', error, 'Falha ao resolver a identidade do perfil');
    await sock.sendMessage(jid, {
      text: '⚠️ Não consegui carregar a identidade deste perfil agora. Tente novamente.',
    }, { quoted: msg });
    return;
  }
  const { resolvedJid, number, formattedNumber, userData } = userInfo;
  const nome = textoPerfilSeguro(userInfo.nome || userData?.displayName || userData?.nome || 'Usuário', 80) || 'Usuário';

  const mentionsList = [];

  const identities = jidEquivalentes(userInfo, alvoJid);
  const findCount = (map, field = null) => somarContagensIdentidades(
    map, identities, normalizarJid, field,
  );

  let userGold = 0;
  let walletInfo = null;
  let bankText = '❌ Sem investimento ativo';
  try {
    // Leitura pura: não chama getCarteira(), que pode consolidar e apagar
    // documentos PN/LID durante uma simples consulta ao perfil.
    const carteiras = await CarteiraGrupo.find({
      idWhatsApp: { $in: [...identities] },
      idGrupo: jid,
    }).select('idWhatsApp gold banco pet xp').sort({ gold: -1, xp: -1 }).lean();

    walletInfo = combinarCarteirasPerfil(carteiras);
    userGold = numeroSeguro(walletInfo?.gold);

    const banco = walletInfo?.banco;
    const valorBanco = numeroSeguro(banco?.amount);
    if (valorBanco > 0) {
      const inicio = new Date(banco.startDate).getTime();
      const msLeft = Number.isFinite(inicio)
        ? Math.max(0, inicio + 3 * 60 * 60 * 1000 - Date.now())
        : null;
      const status = msLeft === null
        ? '⚠️ Prazo indisponível'
        : msLeft > 0
          ? `⏳ Faltam ${Math.ceil(msLeft / 60000)}min`
          : '✅ Pronto para resgatar!';
      bankText = `💳 ${formatarSaldo(valorBanco, walletInfo)} investido (${numeroSeguro(banco.interest)}% juros)  ${status}`;
    }
  } catch (error) {
    logError('handlePerfil', error, 'Falha ao consultar carteira e saldo');
  }

  let usuariosEquivalentes = userData ? [userData] : [];
  try {
    const docs = await Usuario.find({ idWhatsApp: { $in: [...identities] } })
      .select('idWhatsApp mensagens mostrarTelefonePublico').lean();
    if (Array.isArray(docs) && docs.length) usuariosEquivalentes = docs;
  } catch (err) {
    console.warn('⚠️ Não foi possível consolidar mensagens PN/LID no perfil:', err.message);
  }
  const perfilPorGrupo = jid.endsWith('@g.us');
  // O contador local dá resposta imediata; a carteira Mongo recupera mensagens
  // mesmo depois de reinicializações, sem misturar a atividade de outros grupos.
  const mensagensGrupoLocais = perfilPorGrupo
    ? countGroupCounter(groupMsgCount, jid, identities, normalizarJid)
    : 0;
  let msgsRec = perfilPorGrupo
    ? mensagensGrupoLocais
    : calcularMensagensPerfil({
        usuarios: usuariosEquivalentes,
        fallback: userData?.mensagens,
        contadorLocal: findCount(msgCount, 'count'),
      });

  if (perfilPorGrupo) {
    try {
      const carteirasMensagens = await CarteiraGrupo.find({
        idGrupo: jid,
        idWhatsApp: { $in: [...identities] },
      }).select('idWhatsApp idGrupo mensagens').lean();

      msgsRec = calcularMensagensGrupoPerfil({
        carteiras: carteirasMensagens,
        contadorLocal: mensagensGrupoLocais,
      });
    } catch (error) {
      logError('handlePerfil', error, 'Falha ao recuperar mensagens persistidas do grupo');
    }
  }
  const cmdsRec = perfilPorGrupo
    ? countGroupCounter(groupCmdCount, jid, identities, normalizarJid)
    : findCount(cmdCount);
  const sticks = perfilPorGrupo
    ? countGroupCounter(groupStickerCount, jid, identities, normalizarJid)
    : findCount(stickerCount);
  const total   = msgsRec + cmdsRec + sticks;
  const activity =
    total > 1000 ? '🔥 Hiperativo' :
    total > 500  ? '⚡ Ativo'      :
    total > 100  ? '😊 Participativo' : '📉 Calmo';

  let rankText = '';
  if (perfilPorGrupo) {
    try {
      const ranks = listGroupCounters(groupMsgCount, jid, normalizarJid)
        .sort((a, b) => b[1] - a[1]);
      const alvoNormalizado = new Set([...identities].map(id => normalizarJid(id) || id));
      const idx = ranks.findIndex(([key]) => alvoNormalizado.has(key));
      if (idx >= 0) rankText = `  ·  #${idx + 1} no grupo`;
    } catch (error) {
      logError('handlePerfil', error, 'Falha ao calcular posição no ranking do grupo');
    }
  }

  let xp = numeroSeguro(walletInfo?.xp);
  let level = 1;
  let xpNext = 100;
  let xpPct = 0;
  let xpBar = '░'.repeat(10);

  try {
    level = Math.max(1, CarteiraGrupo.levelFromXp(xp));
    const xpAnterior = CarteiraGrupo.xpParaLevel(level);
    const xpProximo = CarteiraGrupo.xpParaLevel(level + 1);
    xpNext = Math.max(1, xpProximo - xpAnterior);
    xpPct = Math.min(100, Math.floor((Math.max(0, xp - xpAnterior) / xpNext) * 100));
    const barsOn = Math.max(0, Math.min(10, Math.floor(xpPct / 10)));
    xpBar = '█'.repeat(barsOn) + '░'.repeat(10 - barsOn);
  } catch (error) {
    logError('handlePerfil', error, 'Falha ao calcular XP e nível');
    xp = 0;
  }

  let isAdmin   = false;
  let groupName = '';
  if (jid.endsWith('@g.us')) {
    try {
      groupName = textoPerfilSeguro((await sock.groupMetadata(jid)).subject || '', 80);
    } catch (error) {
      logError('handlePerfil', error, 'Falha ao consultar nome do grupo');
    }
    try {
      const grupoHandler = require('../grupo');
      isAdmin = await grupoHandler.isAdmin(sock, jid, alvoJid);
    } catch (error) {
      logError('handlePerfil', error, 'Falha ao consultar permissões de administrador');
    }
  }

  let missaoText = '';
  try {
    const { dailyMissionDefinitions, getTodayStr } = require('../diversao/missoes');
    const dm    = userData?.dailyMissions;
    const today = getTodayStr();
    if (dm && dm.date === today) {
      const concluidas = dailyMissionDefinitions.filter(m =>
        (dm.progress?.[m.id] || 0) >= m.target || dm.completed?.[m.id]
      ).length;
      const resgatadas = dailyMissionDefinitions.filter(m => dm.claimed?.[m.id]).length;
      missaoText = `${concluidas}/${dailyMissionDefinitions.length} concluídas  ·  ${resgatadas} resgatadas`;
    }
  } catch (error) {
    logError('handlePerfil', error, 'Falha ao montar resumo de missões');
  }

  let petText = '❌ Sem pet';
  try {
    // Pets são persistidos por grupo em CarteiraGrupo. A leitura agregada acima
    // já combina aliases PN/LID sem alterar os documentos originais.
    const petPerfil = walletInfo?.pet && (walletInfo.pet.name || walletInfo.pet.nome)
      ? walletInfo.pet
      : (jid?.endsWith('@g.us') ? null : userData?.pet);
    const nomePet = textoPerfilSeguro(petPerfil?.name ?? petPerfil?.nome, 40);
    if (nomePet) {
      const emoji = PET_EMOJIS[petPerfil.type] ?? '🐾';
      const hap   = petPerfil.happiness ?? 60;
      const mood  = hap >= 80 ? '😄' : hap >= 50 ? '😊' : '😔';
      petText = `${emoji} *${nomePet}*  Lvl ${petPerfil.level || 1}  ${mood} ${hap}%`;
    }
  } catch {}

  let birthdayText = '';
  const birthday = obterAniversarioIdentidades(identities);
  if (birthday) birthdayText = formatarDataAniversario(birthday);

  let relStatus   = '💔 Solteiro(a)';
  let parceiroJid = null;
  try {
    if (relacionamentos && typeof relacionamentos[Symbol.iterator] === 'function') {
      const idsAlvo = identities;
      for (const [key, rel] of relacionamentos) {
        if (!key.startsWith(`${jid}|`) || !rel?.jidA || !rel?.jidB) continue;
        const ehA = idsAlvo.has(rel.jidA);
        const ehB = idsAlvo.has(rel.jidB);
        if (ehA === ehB) continue;

        parceiroJid = ehA ? rel.jidB : rel.jidA;
        let parceiroNumero = isLidJid(parceiroJid) ? '' : extractNumber(parceiroJid);
        let parceiroPn = parceiroJid?.endsWith('@s.whatsapp.net') ? parceiroJid : null;
        let parceiroPodeSerMencionado = false;

        try {
          const parceiroInfo = await resolveUsuarioInfo(parceiroJid, sock, contactNames);
          parceiroPn = parceiroInfo.pnJid ||
            (parceiroInfo.resolvedJid?.endsWith('@s.whatsapp.net') ? parceiroInfo.resolvedJid : null);
          parceiroPodeSerMencionado = parceiroInfo.userData?.mostrarTelefonePublico !== false;
          parceiroNumero = parceiroPodeSerMencionado && parceiroInfo.number !== 'N/D'
            ? parceiroInfo.number
            : '';
        } catch (error) {
          // Sem identidade PN confirmada, não transforma dígitos de LID numa menção.
          if (!parceiroPn) parceiroNumero = '';
          console.warn('⚠️ Não foi possível resolver o parceiro do perfil:', error.message);
        }

        const tipo = rel.tipo === 'casamento' ? 'casamento' : 'namoro';
        const mencaoParceiro = parceiroPn && parceiroPodeSerMencionado && parceiroNumero
          ? ` com @${parceiroNumero}`
          : '';
        relStatus = tipo === 'casamento'
          ? `💍 Casado(a)${mencaoParceiro}`
          : `❤️ Namorando${mencaoParceiro}`;

        if (parceiroPn && parceiroPodeSerMencionado && parceiroNumero && !mentionsList.includes(parceiroPn)) {
          mentionsList.push(parceiroPn);
        }
        break;
      }
    }

    // O Map de relacionamentos ativos é a fonte de verdade para o perfil.
    // Não usar Usuario.casadoCom como fallback: dados persistidos antigos/inconsistentes
    // podem continuar exibindo "casado" depois que o casal terminou.

    // Não anexar directamente o JID original: a menção exige PN resolvido e autorização pública.
  } catch (error) {
    logError('handlePerfil', error, 'Falha ao consultar relacionamento');
  }

  let acessoriosText = '';
  try {
    const equipados = userData?.acessoriosCasal;
    if (equipados) {
      const ativos = [];
      for (const [key, info] of Object.entries(ACESSORIOS_CASAL)) {
        const isAtivo = typeof equipados.get === 'function' ? equipados.get(key) : equipados[key];
        if (isAtivo) ativos.push(`${info.emoji} ${info.nome}`);
      }
      if (ativos.length > 0) acessoriosText = ativos.join('  ');
    }
  } catch (error) {
    logError('handlePerfil', error, 'Falha ao montar acessórios do casal');
  }

  let bio = typeof userData?.bio === 'string' ? textoPerfilSeguro(userData.bio, 150) : '';
  if (perfilPorGrupo) {
    // Em grupo, a bio é totalmente independente da bio global e das demais comunidades.
    bio = '';
    try {
      const bioGrupo = await CarteiraGrupo.findOne({
        idGrupo: jid,
        idWhatsApp: { $in: [...identities] },
      }).select('bio').lean();
      bio = typeof bioGrupo?.bio === 'string' ? textoPerfilSeguro(bioGrupo.bio, 150) : '';
    } catch (error) {
      logError('handlePerfil', error, 'Falha ao consultar bio específica do grupo');
    }
  }


  let picBuffer = null;
  try {
    const photoJid = (resolvedJid && resolvedJid.endsWith('@s.whatsapp.net')) ? resolvedJid : alvoJid;
    const url = await sock.profilePictureUrl(photoJid, 'image');
    if (url) {
      if (new URL(url).protocol !== 'https:') throw new Error('URL da fotografia não é HTTPS.');
      const imagem = await fetchBuffer(url, { timeout: 10_000, maxBytes: 6 * 1024 * 1024 });
      if (Buffer.isBuffer(imagem) && imagem.length > 0) picBuffer = imagem;
    }
  } catch (error) {
    // A fotografia é opcional; o perfil continua disponível em texto.
    console.warn('⚠️ Não foi possível carregar a fotografia do perfil:', error.message);
  }

  const podeExibirTelefone = deveExibirTelefone({
    userData,
    usuariosEquivalentes: userData ? [...usuariosEquivalentes, userData] : usuariosEquivalentes,
    alvoJid,
    senderJid,
    identities,
  });
  const displayPhone = !podeExibirTelefone
    ? '🔒 Oculto por privacidade'
    : (number && number !== 'N/D')
      ? `@${number}` + (formattedNumber !== 'N/D' && formattedNumber !== `+${number}` ? ` (${formattedNumber})` : '')
      : 'N/D';
  if (podeExibirTelefone && number && number !== 'N/D' && resolvedJid?.endsWith('@s.whatsapp.net')) {
    mentionsList.push(resolvedJid);
  }

  const L = [formatarCabecalhoPerfil()];

  const adicionarSecao = (titulo, linhas) => {
    const conteudo = linhas.filter(linha => linha !== null && linha !== undefined && String(linha).trim() !== '');
    if (!conteudo.length) return;
    L.push('', '┏━━〔 ' + titulo + ' 〕━━┓');
    for (const linha of conteudo) L.push('┃ ' + String(linha));
    L.push('┗━━━━━━━━━━━━━━━━━━━━━━━┛');
  };

  adicionarSecao('🪪 IDENTIFICAÇÃO', [
    `👤 *Nome:* ${nome}`,
    `📞 *Número:* ${displayPhone}`,
    groupName ? `🏠 *Grupo:* ${groupName}` : null,
    jid.endsWith('@g.us') ? `👑 *Admin:* ${isAdmin ? '✅ Sim' : '❌ Não'}` : null,
    bio ? `📝 *Bio:* ${bio}` : null,
  ]);

  adicionarSecao('📊 ATIVIDADE', [
    `💬 Mensagens: *${msgsRec.toLocaleString('pt-BR')}*${rankText}`,
    `🤖 Comandos: *${cmdsRec.toLocaleString('pt-BR')}*`,
    `😄 Figurinhas: *${sticks.toLocaleString('pt-BR')}*`,
    `🔁 Total: *${total.toLocaleString('pt-BR')}*  ${activity}`,
  ]);

  adicionarSecao('⚡ PROGRESSO', [
    `🏅 Level: *${level}*`,
    `✨ XP: ${xp.toLocaleString('pt-BR')} / ${xpNext.toLocaleString('pt-BR')} (${Math.round(xpPct)}%)`,
    `[${xpBar}]`,
    missaoText ? `🎯 Missões: ${missaoText}` : null,
  ]);

  adicionarSecao('💰 ECONOMIA', [
    `👛 Carteira: *${formatarSaldo(numeroSeguro(userGold), walletInfo)}*`,
    `🏦 Banco: ${bankText}`,
  ]);

  adicionarSecao('🐾 PET ATIVO', [petText]);

  if (birthdayText) adicionarSecao('🎂 ANIVERSÁRIO', [birthdayText]);

  const relacionamento = [relStatus];
  if (acessoriosText) relacionamento.push(`💎 Acessórios: ${acessoriosText}`);
  adicionarSecao('💗 RELACIONAMENTO', relacionamento);


  const texto = L.join('\n');

  try {
    // O perfil já constrói o próprio cabeçalho compacto e as secções.
    // Envia fora do decorador global para não acrescentar uma segunda moldura.
    if (picBuffer) {
      await enviarMensagemSemCartao(sock, jid, { image: picBuffer, caption: texto, mentions: mentionsList }, { quoted: msg });
    } else {
      await enviarMensagemSemCartao(sock, jid, { text: texto, mentions: mentionsList }, { quoted: msg });
    }
  } catch (e) {
    console.error('⚠️ Erro ao enviar perfil:', e.message);
    try {
      await enviarMensagemSemCartao(sock, jid, { text: texto, mentions: mentionsList }, { quoted: msg });
    } catch (fallbackError) {
      logError('handlePerfil', fallbackError, 'Falha também ao enviar perfil como texto');
    }
  }
}

async function handleBio(sock, msg, jid, caption) {
  const senderOriginal = String(msg.key.participant || msg.key.remoteJid || '').split(':')[0].trim().toLowerCase();
  const senderPn = String(msg.key.participantPn || '').split(':')[0].trim().toLowerCase();
  let senderJid = senderPn.endsWith('@s.whatsapp.net') ? senderPn : senderOriginal;
  const bio = String(caption || '').replace(/^[!.,\/]bio\s*/i, '').replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();

  if (!senderJid) {
    await sock.sendMessage(jid, { text: '⚠️ Não consegui identificar sua conta do WhatsApp.' }, { quoted: msg });
    return;
  }

  if (!bio) {
    await sock.sendMessage(jid, {
      text: '⚠️ Digite sua bio!\nExemplo: *!bio Amo jogar e ouvir música*\n\n_Máximo: 150 caracteres_',
    }, { quoted: msg });
    return;
  }

  if (bio.length > 150) {
    await sock.sendMessage(jid, {
      text: `⚠️ Bio muito longa (${bio.length}/150 caracteres). Resuma um pouco!`,
    }, { quoted: msg });
    return;
  }

  try {
    // Resolve PN/LID aliases once. In a group the bio is stored only in that group's
    // CarteiraGrupo records; in private chat it remains the global Usuario bio.
    const idsBio = await resolveIdentityAliases([senderOriginal, senderPn, senderJid]);

    if (jid?.endsWith('@g.us')) {
      const atualizacao = await CarteiraGrupo.updateMany(
        { idGrupo: jid, idWhatsApp: { $in: idsBio } },
        { $set: { bio } },
      );
      const encontrados = Number(atualizacao?.matchedCount ?? atualizacao?.n ?? 0);
      if (!encontrados) {
        await CarteiraGrupo.findOneAndUpdate(
          { idWhatsApp: senderOriginal || senderJid, idGrupo: jid },
          { $set: { bio } },
          { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true },
        );
      }
    } else {
      const atualizacao = idsBio.length
        ? await Usuario.updateMany({ idWhatsApp: { $in: idsBio } }, { $set: { bio } })
        : { matchedCount: 0 };
      if (!Number(atualizacao?.matchedCount ?? atualizacao?.n ?? 0)) {
        const idExistenteOriginal = senderOriginal || senderJid;
        await Usuario.findOneAndUpdate(
          { idWhatsApp: idExistenteOriginal },
          { $set: { bio } },
          { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true },
        );
      }
    }

    await sock.sendMessage(jid, {
      text: `✅ *Bio atualizada${jid?.endsWith('@g.us') ? ' neste grupo' : ''}!*\n\n📝 "${bio}"`,
    }, { quoted: msg });
  } catch (err) {
    console.error('⚠️ Erro ao salvar bio:', err.message);
    await sock.sendMessage(jid, { text: '⚠️ Erro ao salvar sua bio. Tente novamente.' }, { quoted: msg });
  }
}

module.exports = {
  handlePerfil,
  handleBio,
  formatarDataAniversario,
  numeroSeguro,
  textoPerfilSeguro,
  combinarCarteirasPerfil,
  obterAniversarioIdentidades,
  deveExibirTelefone,
  formatarCabecalhoPerfil,
};
