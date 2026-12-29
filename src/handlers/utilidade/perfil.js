'use strict';

const path = require('path');
const fs   = require('fs');
const Usuario = require(path.join(__dirname, '..', '..', 'models', 'Usuario'));
const CarteiraGrupo = require(path.join(__dirname, '..', '..', 'models', 'CarteiraGrupo'));
const PetSpawn = require(path.join(__dirname, '..', '..', 'models', 'PetSpawn'));
const GrupoConfig = require('../../models/GrupoConfig');
const { createGroupModeratorService } = require('../../services/tico-group-moderators');
const { ACESSORIOS_CASAL } = require('../diversao/acessoriosCasal');

const { resolveUsuarioInfo, resolveDisplayName, normalizarJid, normalizarJidUsuario, getParticipantJids, resolveIdentityAliases, resolveIdentityMappings } = require(path.join(__dirname, '..', '..', 'utils', 'identity'));
const { calcularMensagensPerfil, calcularMensagensGrupoPerfil, somarContagensIdentidades } = require(path.join(__dirname, '..', '..', 'utils', 'message-count'));
const { countGroupCounter, listGroupCounters, agruparContadoresPorIdentidade } = require(path.join(__dirname, '..', '..', 'utils', 'group-activity'));
const { formatarSaldo } = require(path.join(__dirname, '..', '..', 'utils', 'carteira'));
const { levelFromXpGlobal } = require(path.join(__dirname, '..', '..', 'utils', 'economy', 'xp'));
const { BANCO_CONFIG } = require(path.join(__dirname, '..', '..', 'config', 'banco'));
const { logError } = require(path.join(__dirname, '..', '..', 'utils', 'logging'));
const { formatarCartaoTicoOrnamentado } = require(path.join(__dirname, '..', '..', 'utils', 'mensagens'));
const { enviarMensagemTico, formatarSaidaTico } = require('../diversao/tico-ui');

const PET_EMOJIS = {
  tubarao: '🦈', dragao: '🐉', falcao: '🦅', leao: '🦁', tigre: '🐯',
  lobo: '🐺', urso: '🐻', macaco: '🐵', raposa: '🦊', coelho: '🐰',
  gato: '🐱', cachorro: '🐶', elefante: '🐘', girafa: '🦒', pinguim: '🐧',
  coruja: '🦉', fenix: '🔥', feneco: '🦝', leao_marinho: '🦭',
};

function numeroSeguro(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function obterSaldoPerfil({ perfilPorGrupo = false, walletInfo = null, usuariosEquivalentes = [] } = {}) {
  if (perfilPorGrupo) return numeroSeguro(walletInfo?.gold);
  return Math.max(0, ...(Array.isArray(usuariosEquivalentes) ? usuariosEquivalentes : [])
    .map(usuario => numeroSeguro(usuario?.gold)));
}

function obterXpPerfil({ perfilPorGrupo = false, walletInfo = null, usuariosEquivalentes = [] } = {}) {
  if (perfilPorGrupo) return numeroSeguro(walletInfo?.xp);
  return Math.max(0, ...(Array.isArray(usuariosEquivalentes) ? usuariosEquivalentes : [])
    .map(usuario => numeroSeguro(usuario?.xp)));
}

function montarTextoPetPerfil(petPerfil, spawnAtivo = false) {
  const nomePet = textoPerfilSeguro(petPerfil?.name ?? petPerfil?.nome, 40);
  if (!nomePet) return spawnAtivo === true ? '❌ Sem pet' : '';

  const emoji = PET_EMOJIS[petPerfil.type] ?? '🐾';
  const felicidade = numeroSeguro(petPerfil.happiness, 60);
  const mood = felicidade >= 80 ? '😄' : felicidade >= 50 ? '😊' : '😔';
  return `${emoji} *${nomePet}*  Lvl ${numeroSeguro(petPerfil.level, 1) || 1}  ${mood} ${felicidade}%`;
}

function formatarStatusRelacionamento(tipo, nomeParceiro) {
  const nome = textoPerfilSeguro(nomeParceiro, 80) || 'Participante';
  return tipo === 'casamento'
    ? `💍 Casado(a) com *${nome}*`
    : `❤️ Namorando com *${nome}*`;
}

async function obterSpawnAtivoGrupo(idGrupo) {
  if (typeof idGrupo !== 'string' || !idGrupo.endsWith('@g.us')) return false;
  const configuracaoPet = await PetSpawn.findOne({ idGrupo })
    .select('spawnAtivo')
    .lean();
  return configuracaoPet?.spawnAtivo === true;
}

function formatarCabecalhoPerfil(linhas = []) {
  return formatarSaidaTico(formatarCartaoTicoOrnamentado('👤 PERFIL DO USUÁRIO', linhas));
}

function adicionarSecaoPerfil(destino, titulo, linhas) {
  const conteudo = linhas.filter(linha => linha !== null && linha !== undefined && String(linha).trim() !== '');
  if (!conteudo.length) return;
  if (destino.length) destino.push('┋━━━━━━━━━━━━━━━━━━━━━━━━');
  destino.push(titulo, ...conteudo.map(String));
}

function escaparHtml(value) {
  return String(value ?? '').replace(/[&<>"']/gu, caractere => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[caractere]);
}

function detectarMimeImagem(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (['GIF87a', 'GIF89a'].includes(buffer.subarray(0, 6).toString('ascii'))) return 'image/gif';
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) return 'image/webp';
  return null;
}

const MAX_PROFILE_IMAGE_BYTES = 320 * 1024;

async function obterFotoPerfil(
  sock,
  userInfo = {},
  alvoJid = null,
  fetchImpl = globalThis.fetch,
  tiposFoto = ['image'],
) {
  if (typeof sock?.profilePictureUrl !== 'function' || typeof fetchImpl !== 'function') return null;

  const candidatos = [...new Set([
    userInfo.resolvedJid,
    userInfo.pnJid,
    userInfo.jid,
    userInfo.lidJid,
    alvoJid,
  ].filter(value => typeof value === 'string' && value.trim()))];
  const tiposPermitidos = [...new Set(
    (Array.isArray(tiposFoto) ? tiposFoto : ['image'])
      .filter(tipo => tipo === 'image' || tipo === 'preview')
  )];
  const tipos = tiposPermitidos.length ? tiposPermitidos : ['image'];

  // Primeiro tenta a versão de maior qualidade em todos os aliases PN/LID.
  // O preview só é consultado depois, como fallback para contas sem imagem HD.
  for (const tipo of tipos) {
    for (const candidato of candidatos) {
      try {
        const urlFoto = await sock.profilePictureUrl(candidato, tipo);
        if (typeof urlFoto !== 'string' || !urlFoto.trim()) continue;
        const url = new URL(urlFoto);
        if (url.protocol !== 'https:') continue;

        const response = await fetchImpl(url.toString(), {
          redirect: 'follow',
          signal: AbortSignal.timeout(8000),
        });
        if (!response?.ok) continue;
        const contentLength = Number(response.headers?.get?.('content-length') || 0);
        if (contentLength > MAX_PROFILE_IMAGE_BYTES) continue;

        const buffer = Buffer.from(await response.arrayBuffer());
        if (!buffer.length || buffer.length > MAX_PROFILE_IMAGE_BYTES) continue;
        const mime = detectarMimeImagem(buffer);
        if (!mime) continue;
        return { buffer, mimetype: mime };
      } catch {
        // O WhatsApp pode negar uma variante ou um alias; tenta o próximo.
      }
    }
  }

  return null;
}

async function enviarPerfilComFoto(sock, jid, texto, mentions = [], msg = null, foto = null) {
  const opcoes = msg ? { quoted: msg } : undefined;
  const conteudo = foto?.buffer
    ? {
        image: foto.buffer,
        mimetype: foto.mimetype,
        caption: texto,
        mentions,
      }
    : { text: texto, mentions };

  // A foto e o perfil seguem na mesma mensagem, usando o texto como legenda.
  await enviarMensagemTico(sock, jid, conteudo, opcoes);
  return Boolean(foto?.buffer);
}

function gerarCartaoPerfilHtml(dados = {}) {
  const h = escaparHtml;
  const nome = h(dados.nome || 'Usuário');
  const foto = typeof dados.fotoDataUrl === 'string' && dados.fotoDataUrl.startsWith('data:image/')
    ? '<img class="avatar" src="' + h(dados.fotoDataUrl) + '" alt="Foto de ' + nome + '">'
    : '<div class="avatar placeholder">👤</div>';
  const percentagem = Math.max(0, Math.min(100, Number(dados.xpPct) || 0));
  const detalhes = [
    ['Número', dados.telefone],
    ['Grupo', dados.grupo],
    ['Administrador', dados.admin],
    ['Bio', dados.bio],
  ].filter(([, valor]) => valor !== null && valor !== undefined && String(valor).trim() !== '');
  const detalheHtml = detalhes.map(([titulo, valor]) =>
    '<div class="detail"><span>' + h(titulo) + '</span><strong>' + h(valor) + '</strong></div>'
  ).join('');
  const aniversario = dados.aniversario
    ? '<section class="section"><h2>🎂 ANIVERSÁRIO</h2><div class="highlight">' + h(dados.aniversario) + '</div></section>'
    : '';
  const pet = dados.pet
    ? '<div class="detail"><span>Pet ativo</span><strong>' + h(dados.pet) + '</strong></div>'
    : '';
  const relacionamento = dados.relacionamento
    ? '<section class="section"><h2>💗 RELACIONAMENTO</h2><div class="highlight">' +
      h(dados.relacionamento) +
      (dados.acessorios ? '<div class="muted">' + h(dados.acessorios) + '</div>' : '') +
      '</div></section>'
    : '';
  const grupoLinha = dados.grupo
    ? '<span class="eyebrow">🏠 ' + h(dados.grupo) + '</span>'
    : '<span class="eyebrow">🔥 TICO BOT</span>';

  return [
    '<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<style>',
    '*{box-sizing:border-box}',
    'html,body{margin:0;padding:0;width:1080px;background:#0b1020;color:#eef2ff;font-family:"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",Arial,Helvetica,sans-serif}',
    '.canvas{width:1080px;padding:42px;background:radial-gradient(ellipse at 12% 0%,#24345c 0%,#111a30 42%,#0b1020 100%)}',
    '.card{overflow:hidden;border:1px solid #344362;border-radius:34px;background:linear-gradient(155deg,#192641 0%,#111a2d 58%,#101827 100%);box-shadow:0 24px 65px rgba(0,0,0,.38)}',
    '.header{display:flex;align-items:center;gap:28px;padding:42px 44px 34px;border-bottom:1px solid #34415c;background:linear-gradient(110deg,rgba(66,95,151,.32),rgba(18,29,51,.05))}',
    '.avatar{width:154px;height:154px;flex:0 0 154px;border-radius:50%;object-fit:cover;border:5px solid #8298c4;background:#263754}',
    '.placeholder{display:flex;align-items:center;justify-content:center;font-size:76px;color:#b8c8e8}',
    '.eyebrow{display:block;margin-bottom:10px;color:#9fb3d8;font-size:21px;font-weight:700;letter-spacing:2px;text-transform:uppercase}',
    'h1{margin:0;color:#fff;font-size:48px;line-height:1.12;overflow-wrap:anywhere}',
    '.subtitle{margin-top:12px;color:#aebbd2;font-size:20px}',
    '.body{padding:34px 40px 42px}',
    '.section{margin:0 0 28px;padding:25px 27px;border:1px solid #2f3d58;border-radius:23px;background:rgba(8,15,29,.42)}',
    '.section:last-child{margin-bottom:0}',
    'h2{margin:0 0 20px;color:#b9cafa;font-size:21px;letter-spacing:1.6px}',
    '.details{display:grid;grid-template-columns:1fr 1fr;gap:14px}',
    '.detail{min-width:0;padding:17px 19px;border-radius:15px;background:#1b2942;border:1px solid #31415e}',
    '.detail span{display:block;margin-bottom:8px;color:#96a9ca;font-size:16px;font-weight:700;text-transform:uppercase;letter-spacing:.8px}',
    '.detail strong{display:block;color:#f5f7ff;font-size:21px;line-height:1.35;overflow-wrap:anywhere;font-weight:600}',
    '.stats{display:grid;grid-template-columns:repeat(4,1fr);gap:13px}',
    '.stat{padding:19px 14px;border-radius:17px;background:linear-gradient(145deg,#263958,#1b2941);border:1px solid #3b4d6c;text-align:center}',
    '.stat strong{display:block;color:#fff;font-size:31px;line-height:1.2}',
    '.stat span{display:block;margin-top:8px;color:#a6b7d5;font-size:15px;font-weight:700;letter-spacing:.7px;text-transform:uppercase}',
    '.status{margin-top:18px;color:#c5d2e8;font-size:18px}',
    '.progress-meta{display:flex;justify-content:space-between;gap:18px;margin-bottom:14px;color:#dbe5f7;font-size:20px}',
    '.bar{height:20px;overflow:hidden;border-radius:20px;background:#091321;border:1px solid #394b69}',
    '.bar-fill{height:100%;border-radius:20px;background:linear-gradient(90deg,#58b6dc,#8d9cf0)}',
    '.muted{margin-top:12px;color:#9eafcb;font-size:18px;line-height:1.4}',
    '.highlight{padding:18px 20px;border-radius:15px;background:#1b2942;color:#eef3ff;font-size:20px;line-height:1.45}',
    '.footer{padding:22px 40px;border-top:1px solid #34415c;color:#7f91b0;font-size:15px;letter-spacing:2px;text-align:right}',
    '</style></head><body><main class="canvas"><article class="card">',
    '<header class="header">' + foto,
    '<div class="identity">' + grupoLinha +
    '<h1>' + nome + '</h1><div class="subtitle">👤 PERFIL DO USUÁRIO</div></div></header>',
    '<div class="body">',
    '<section class="section"><h2>🪪 IDENTIFICAÇÃO</h2><div class="details">' + detalheHtml + '</div></section>',
    '<section class="section"><h2>📊 ATIVIDADE</h2><div class="stats">',
    '<div class="stat"><strong>' + h(Number(dados.mensagens || 0).toLocaleString('pt-BR')) + '</strong><span>Mensagens</span></div>',
    '<div class="stat"><strong>' + h(Number(dados.comandos || 0).toLocaleString('pt-BR')) + '</strong><span>Comandos</span></div>',
    '<div class="stat"><strong>' + h(Number(dados.figurinhas || 0).toLocaleString('pt-BR')) + '</strong><span>Figurinhas</span></div>',
    '<div class="stat"><strong>' + h(Number(dados.total || 0).toLocaleString('pt-BR')) + '</strong><span>Total</span></div>',
    '</div><div class="status">' + h(dados.rank || '') + '</div></section>',
    '<section class="section"><h2>⚡ PROGRESSO</h2>',
    '<div class="progress-meta"><strong>🏅 Nível ' + h(dados.level || 1) + '</strong><span>' +
      h(Number(dados.xp || 0).toLocaleString('pt-BR')) + ' / ' +
      h(Number(dados.xpNext || 100).toLocaleString('pt-BR')) + ' XP (' + percentagem + '%)</span></div>',
    '<div class="bar"><div class="bar-fill" style="width:' + percentagem + '%"></div></div></section>',
    '<section class="section"><h2>💰 ECONOMIA</h2><div class="details">',
    '<div class="detail"><span>Carteira</span><strong>' + h(dados.saldo || '0') + '</strong></div>',
    '<div class="detail"><span>Banco</span><strong>' + h(dados.banco || 'Sem investimento ativo') + '</strong></div>',
    '</div></section>',
    (pet ? '<section class="section"><h2>🐾 PET ATIVO</h2>' + pet + '</section>' : ''),
    aniversario,
    relacionamento,
    '</div><footer class="footer">TICO BOT · PERFIL</footer></article></main></body></html>',
  ].join('');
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

  const perfilPorGrupo = jid.endsWith('@g.us');
  let configGrupo = null;
  if (perfilPorGrupo) {
    try {
      // O XP pertence ao grupo consultado; não à carteira nem à preferência
      // de outro grupo. A mesma leitura atual serve para validar o moderador.
      configGrupo = await GrupoConfig.findOne({ idGrupo: jid }).select('xpAtivo moderadores').lean();
    } catch (error) {
      logError('handlePerfil', error, 'Falha ao consultar configuração do grupo');
    }
  }
  const xpAtivo = perfilPorGrupo && configGrupo?.xpAtivo === true;
  const identities = jidEquivalentes(userInfo, alvoJid);
  try {
    // Expande aliases apenas por vínculos PN/LID validados por metadata de grupo.
    const aliasesValidados = await resolveIdentityAliases([...identities], { verifiedOnly: true });
    for (const alias of aliasesValidados) identities.add(alias);
  } catch (error) {
    logError('handlePerfil', error, 'Falha ao expandir aliases verificados da identidade');
  }

  const findCount = (map, field = null) => somarContagensIdentidades(
    map, identities, normalizarJid, field,
  );

  let userGold = 0;
  let walletInfo = null;
  let valorBanco = 0;
  let bankText = perfilPorGrupo ? '❌ Sem investimento ativo' : 'Disponível apenas em grupos';
  if (perfilPorGrupo) {
    try {
      // Leitura pura: não chama getCarteira(), que pode consolidar e apagar
      // documentos PN/LID durante uma simples consulta ao perfil.
      const carteiras = await CarteiraGrupo.find({
        idWhatsApp: { $in: [...identities] },
        idGrupo: jid,
      }).select('idWhatsApp gold banco pet xp').sort({ gold: -1, xp: -1 }).lean();

      walletInfo = combinarCarteirasPerfil(carteiras);

      const banco = walletInfo?.banco;
      valorBanco = numeroSeguro(banco?.amount);
      if (valorBanco > 0) {
        const inicio = new Date(banco.startDate).getTime();
        const msLeft = Number.isFinite(inicio)
          ? Math.max(0, inicio + BANCO_CONFIG.PRAZO_MS - Date.now())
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
  }

  let usuariosEquivalentes = userData?.idWhatsApp &&
    identities.has(normalizarJid(userData.idWhatsApp) || userData.idWhatsApp)
    ? [userData]
    : [];
  try {
    const docs = await Usuario.find({ idWhatsApp: { $in: [...identities] } })
      .select('idWhatsApp mensagens mostrarTelefonePublico xp gold').lean();
    if (Array.isArray(docs) && docs.length) usuariosEquivalentes = docs;
  } catch (err) {
    console.warn('⚠️ Não foi possível consolidar dados PN/LID do perfil:', err.message);
  }

  // Em conversas privadas, o saldo pertence à conta global do usuário.
  // Dentro de grupos, o saldo vem exclusivamente da CarteiraGrupo local.
  userGold = obterSaldoPerfil({ perfilPorGrupo, walletInfo, usuariosEquivalentes });
  // O contador local dá resposta imediata; a carteira Mongo recupera mensagens
  // mesmo depois de reinicializações, sem misturar a atividade de outros grupos.
  const mensagensGrupoLocais = perfilPorGrupo
    ? countGroupCounter(groupMsgCount, jid, identities, normalizarJid)
    : 0;
  let msgsRec = perfilPorGrupo
    ? mensagensGrupoLocais
    : calcularMensagensPerfil({
        usuarios: usuariosEquivalentes,
        fallback: Math.max(0, ...usuariosEquivalentes.map(usuario => numeroSeguro(usuario?.mensagens))),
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
  const total = msgsRec + cmdsRec + sticks;
  let rankText = '';
  if (perfilPorGrupo) {
    try {
      const mapeamentos = await resolveIdentityMappings([...identities], { verifiedOnly: true });
      const ranks = agruparContadoresPorIdentidade(
        listGroupCounters(groupMsgCount, jid, normalizarJid),
        mapeamentos,
      ).sort((a, b) => b[1] - a[1]);
      const alvoNormalizado = new Set([...identities].map(id => normalizarJid(id) || id));
      for (const mapping of mapeamentos) {
        alvoNormalizado.add(mapping.pn);
        alvoNormalizado.add(mapping.lid);
      }
      const idx = ranks.findIndex(([key]) => alvoNormalizado.has(key));
      if (idx >= 0) rankText = `  ·  #${idx + 1} no grupo`;
    } catch (error) {
      logError('handlePerfil', error, 'Falha ao calcular posição no ranking do grupo');
    }
  }

  let xp = xpAtivo ? obterXpPerfil({ perfilPorGrupo, walletInfo, usuariosEquivalentes }) : 0;
  let level = 1;
  let xpNext = 100;
  let xpPct = 0;
  let xpBar = '░'.repeat(10);

  if (xpAtivo) {
    try {
      level = Math.max(1, levelFromXpGlobal(xp));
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
  }

  let isAdmin = false;
  let isModerator = false;
  let groupName = '';
  if (perfilPorGrupo) {
    try {
      // Cargo é uma informação do participante visto neste grupo. Consulta
      // direta, sem metadados antigos, sem aliases externos e sem o cargo
      // do remetente do comando. Se não identificar o alvo, não concede cargo.
      const metadata = await sock.groupMetadata(jid);
      if (metadata?.id && metadata.id !== jid) throw new Error('Metadados de outro grupo.');
      groupName = textoPerfilSeguro(metadata?.subject || '', 80);
      const alvo = normalizarJidUsuario(alvoJid);
      if (alvo && Array.isArray(metadata?.participants)) {
        const participantes = metadata.participants.filter(participante => getParticipantJids(participante).includes(alvo));
        if (participantes.length === 1) {
          const participante = participantes[0];
          const cargo = String(participante?.admin || '').toLowerCase();
          isAdmin = participante?.admin === true || participante?.isAdmin === true || cargo === 'admin' || cargo === 'superadmin';

          // Usa a mesma regra central de identidade e unicidade da moderação,
          // com configuração e metadados recém-consultados (sem fallback de cache).
          if (Array.isArray(configGrupo?.moderadores) && configGrupo.moderadores.length) {
            const moderadores = createGroupModeratorService({
              getCachedGrupoConfig: async () => configGrupo,
              getGroupMetadataCached: async () => metadata,
            });
            isModerator = await moderadores.getModeratorRoleStatusForJids(jid, [alvo], sock) === 'active';
          }
        }
      }
    } catch (error) {
      logError('handlePerfil', error, 'Falha ao confirmar as informações e os cargos do grupo');
    }
  }

  let petText = '';
  const legacyPets=require('../../config/tico-creatures/legado').petsLegadoAtivo();
  try {
    if(!legacyPets){
      const companion=perfilPorGrupo?await require('../../utils/games/tico-creatures/perfil').consultarCompanheiroPerfil(alvoJid,jid):null;
      if(companion)petText='🐉 '+textoPerfilSeguro(companion.name,35)+' · Nível '+companion.level+' · Vínculo '+companion.bond;
    }else{
    // Pets são persistidos por grupo em CarteiraGrupo. A leitura agregada acima
    // já combina aliases PN/LID sem alterar os documentos originais.
    const petPerfil = walletInfo?.pet && (walletInfo.pet.name || walletInfo.pet.nome)
      ? walletInfo.pet
      : (perfilPorGrupo ? null : userData?.pet);

    let spawnAtivo = false;
    if (!petPerfil && perfilPorGrupo) {
      try {
        // Consulta somente a preferência existente; não cria nem altera registos.
        spawnAtivo = await obterSpawnAtivoGrupo(jid);
      } catch (error) {
        logError('handlePerfil', error, 'Falha ao consultar estado do spawn de pets');
      }
    }

    petText = montarTextoPetPerfil(petPerfil, spawnAtivo);
    }
  } catch (error) {
    logError('handlePerfil', error, 'Falha ao montar secção de pet');
  }

  let birthdayText = '';
  const birthday = obterAniversarioIdentidades(identities);
  if (birthday) birthdayText = formatarDataAniversario(birthday);

  let relStatus = '💔 Solteiro(a)';
  try {
    if (relacionamentos && typeof relacionamentos[Symbol.iterator] === 'function') {
      const idsAlvo = identities;
      for (const [key, rel] of relacionamentos) {
        if (!key.startsWith(`${jid}|`) || !rel?.jidA || !rel?.jidB) continue;
        const ehA = idsAlvo.has(rel.jidA);
        const ehB = idsAlvo.has(rel.jidB);
        if (ehA === ehB) continue;

        const parceiroJid = ehA ? rel.jidB : rel.jidA;
        const nomeParceiroRegistado = ehA ? rel.nomeB : rel.nomeA;
        let nomeParceiro = textoPerfilSeguro(nomeParceiroRegistado, 80) || 'Participante';

        try {
          nomeParceiro = await resolveDisplayName(
            parceiroJid,
            sock,
            contactNames,
            { preferredName: nomeParceiroRegistado, fallback: 'Participante' },
          );
          nomeParceiro = textoPerfilSeguro(nomeParceiro, 80) || 'Participante';
        } catch (error) {
          console.warn('⚠️ Não foi possível resolver o nome do parceiro do perfil:', error.message);
        }

        relStatus = formatarStatusRelacionamento(rel.tipo, nomeParceiro);
        break;
      }
    }

    // O Map de relacionamentos ativos é a fonte de verdade para o perfil.
    // Não usar Usuario.casadoCom como fallback: dados persistidos antigos/inconsistentes
    // podem continuar exibindo "casado" depois que o casal terminou.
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

  const bio = typeof userData?.bio === 'string' ? textoPerfilSeguro(userData.bio, 150) : '';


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

  const L = [];

  const adicionarSecao = (titulo, linhas) => adicionarSecaoPerfil(L, titulo, linhas);

  const cosmeticTitle=await require('../../services/tico-achievement-service').achievements.publicTitle(alvoJid,{allowExperience:!perfilPorGrupo||xpAtivo});
  adicionarSecao('🪪 IDENTIFICAÇÃO', [
    `👤 *Nome:* ${nome}`,
    cosmeticTitle?`🏅 *Título:* ${cosmeticTitle.emoji} ${cosmeticTitle.name}`:null,
    `📞 *Número:* ${displayPhone}`,
    groupName ? `🏠 *Grupo:* ${groupName}` : null,
    perfilPorGrupo ? `👑 *Admin:* ${isAdmin ? '✅ Sim' : '❌ Não'}` : null,
    isModerator ? '🛡️ *Moderador do Tico:* ✅ Sim' : null,
    bio ? `📝 *Bio:* ${bio}` : null,
  ]);

  adicionarSecao('📊 ATIVIDADE', [
    `💬 Mensagens: *${msgsRec.toLocaleString('pt-BR')}*${rankText}`,
    `🤖 Comandos: *${cmdsRec.toLocaleString('pt-BR')}*`,
    `😄 Figurinhas: *${sticks.toLocaleString('pt-BR')}*`,
    `🔁 Total: *${total.toLocaleString('pt-BR')}*`,
  ]);

  if (xpAtivo) adicionarSecao('⚡ PROGRESSO', [
    `🏅 Level: *${level}*`,
    `✨ XP: ${xp.toLocaleString('pt-BR')} / ${xpNext.toLocaleString('pt-BR')} (${Math.round(xpPct)}%)`,
    `[${xpBar}]`,
  ]);

  if (userGold > 0 || valorBanco > 0) adicionarSecao('💰 ECONOMIA', [
    `👛 Carteira: *${formatarSaldo(numeroSeguro(userGold), walletInfo)}*`,
    `🏦 Banco: ${bankText}`,
  ]);

  adicionarSecao(legacyPets?'🐾 PET ATIVO':'🐉 COMPANHEIRO', [petText]);

  if (birthdayText) adicionarSecao('🎂 ANIVERSÁRIO', [birthdayText]);

  const relacionamento = [relStatus];
  if (acessoriosText) relacionamento.push(`💎 Acessórios: ${acessoriosText}`);
  adicionarSecao('💗 RELACIONAMENTO', relacionamento);

  const texto = formatarCabecalhoPerfil(L);
  try {
    const foto = await obterFotoPerfil(sock, userInfo, alvoJid);
    await enviarPerfilComFoto(sock, jid, texto, mentionsList, msg, foto);
  } catch (error) {
    logError('handlePerfil', error, 'Falha ao enviar foto com legenda; usando perfil em texto');
    try {
      await enviarPerfilComFoto(sock, jid, texto, mentionsList, msg, null);
    } catch (fallbackError) {
      logError('handlePerfil', fallbackError, 'Falha ao enviar perfil como texto de fallback');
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
      text: '⚠️ Digite sua bio!\nExemplo: *!bio Amo jogar e ouvir música*\n\n_Essa apresentação também aparece no site em Editar Perfil > Sobre você._\n_Máximo: 150 caracteres_',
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
    // A bio do comando é a mesma apresentação global usada em Editar Perfil > Sobre você.
    // Sincroniza os aliases PN/LID para que o site e o bot sempre leiam o mesmo valor.
    const idsBio = await resolveIdentityAliases([senderOriginal, senderPn, senderJid]);
    const atualizacao = idsBio.length
      ? await Usuario.updateMany({ idWhatsApp: { $in: idsBio } }, { $set: { bio } })
      : { matchedCount: 0 };
    if (!Number(atualizacao?.matchedCount ?? atualizacao?.n ?? 0)) {
      const idExistenteOriginal = senderOriginal || senderJid;
      await Usuario.findOneAndUpdate(
        { idWhatsApp: idExistenteOriginal },
        { $set: { bio } },
        { upsert: true, returnDocument: 'after', runValidators: true, setDefaultsOnInsert: true },
      );
    }

    await sock.sendMessage(jid, {
      text: `✅ *Bio do perfil atualizada!*\n\n📝 "${bio}"`,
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
  obterSaldoPerfil,
  obterXpPerfil,
  textoPerfilSeguro,
  combinarCarteirasPerfil,
  obterAniversarioIdentidades,
  deveExibirTelefone,
  formatarCabecalhoPerfil,
  adicionarSecaoPerfil,
  escaparHtml,
  detectarMimeImagem,
  obterFotoPerfil,
  enviarPerfilComFoto,
  montarTextoPetPerfil,
  formatarStatusRelacionamento,
  obterSpawnAtivoGrupo,
  gerarCartaoPerfilHtml,
};
