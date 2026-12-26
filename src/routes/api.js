'use strict';

const crypto        = require('crypto');
const express       = require('express');
const jwt           = require('jsonwebtoken');
const router        = express.Router();
const AuthToken     = require('../models/AuthToken');
const Usuario       = require('../models/Usuario');
const Follow       = require('../models/Follow');
const UserBlock     = require('../models/UserBlock');
const SocialReport  = require('../models/SocialReport');
const Notification = require('../models/Notification');
const Note = require('../models/Note');
const NoteReply = require('../models/NoteReply');
const NoteLike = require('../models/NoteLike');
const CarteiraGrupo = require('../models/CarteiraGrupo');
const ContratoTrabalho = require('../models/trabalho/ContratoTrabalho');
const JogoRequest   = require('../models/JogoRequest');
const { normalizarJid, normalizarJidUsuario, extrairNumero, resolveIdentityAliases, resolveIdentityMappings, gerarVariantesTelefone, gerarJidsTelefone: gerarJidsTelefoneCentral, resolvePhoneAndJid } = require('../utils/identity');
const { resolveDisplayName, validarNomeExibicao } = require('../utils/identity');
const { getCarteira, alterarGold, transferirGold, formatarSaldo } = require('../utils/carteira');
const { mapParaObjeto, somarMap } = require('../utils/mapas');
const authInput = require('../services/tico-security/auth-input');
const {
  listarIncidentesAuditoria,
  obterEventosAuditoria,
  parseTimelineLimit,
  parseTimelineCursor,
} = require('../services/tico-security/anti-link-audit-query');
const { resolverDestinoInventarioAdmin, listarInventarioAdmin } = require('../utils/adminInventory');
const { calcularTotalMensagens, calcularTotalAcumulado } = require('../utils/message-count');
const { nomeExibicaoSeguro, telefoneExibicaoSeguro, dadosPublicosUsuario } = require('../utils/public-user');
const rateLimit      = require('express-rate-limit');

const { ipKeyGenerator } = require('express-rate-limit');
const { criarRouterMinas } = require('./minas');

// Helpers usados pelas rotas públicas de ranking e grupos.
// Mantêm a fórmula de nível igual à usada no site.
function calcularLevel(xp = 0) {
  const valor = Math.max(0, Number(xp) || 0);
  return CarteiraGrupo.levelFromXp(valor);
}

function nomeGrupo(grupo = {}, jid = '') {
  const nome = grupo.nomeCustom || grupo.nomeGrupo || grupo.nomeReal || grupo.nome;
  if (typeof nome === 'string' && nome.trim()) return nome.trim();
  return nomeGrupoFallback(jid);
}

function nomeGrupoFallback(jid = '') {
  const fallback = String(jid || '').split('@')[0].trim();
  return fallback || 'Grupo sem nome';
}

// Retorna variantes de números brasileiros com e sem o nono dígito.
// Para números de outros países, mantém apenas o número original.
function gerarJidsTelefone(numero = '') {
  return gerarJidsTelefoneCentral(numero);
}

async function resolverJidsEquivalentes(idWhatsApp) {
  const id = normalizarJidUsuario(idWhatsApp) || '';
  if (!id) return [];
  return resolveIdentityAliases([id], { includeBrazilianVariants: true });
}

/**
 * Resolve aliases PN/LID para rotas administrativas sem inventar um telefone
 * a partir dos dígitos de um LID. Entradas inválidas não são consultadas.
 */
async function resolverIdentidadesUsuario(rawId) {
  const jid = normalizarJidUsuario(rawId);
  if (!jid) return [];
  return resolveIdentityAliases([jid], { includeBrazilianVariants: true });
}

async function resolverIdWhatsApp(rawId, idGrupo) {
  const ids = await resolverIdentidadesUsuario(rawId);
  if (!ids.length) return null;
  const carteira = await CarteiraGrupo.findOne({
    idWhatsApp: { $in: ids },
    idGrupo,
  }).select('idWhatsApp').lean();
  return carteira?.idWhatsApp || ids[0];
}

function gerarVariantesNumero(numero = '') {
  return gerarVariantesTelefone(numero);
}

// ─── Variáveis obrigatórias ───────────────────────────────────────────────────
const getJwtSecret = () => {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    console.error('❌ ERRO CRÍTICO: JWT_SECRET não definida no arquivo .env!');
    throw new Error('JWT_SECRET não definida no .env');
  }
  return secret;
};

const ADMIN_KEY = process.env.ADMIN_KEY;
const CONTAS_KEY = process.env.CONTAS_KEY || ADMIN_KEY;
const ADMIN_BOOTSTRAP_EMAIL = String(process.env.ADMIN_BOOTSTRAP_EMAIL || '').trim().toLowerCase();
const ADMIN_BOOTSTRAP_PHONE = String(process.env.ADMIN_BOOTSTRAP_PHONE || '').replace(/\D/g, '');
if (!process.env.CONTAS_KEY) console.warn('⚠️  CONTAS_KEY não definida — a seção Contas usa a chave administrativa antiga. Configure uma chave separada para maior isolamento.');

// ─── MIDDLEWARE: JWT de sessão ────────────────────────────────────────────────
async function auth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Token ausente.' });

  let payload;
  try {
    payload = jwt.verify(token, getJwtSecret());
  } catch {
    return res.status(401).json({ error: 'Token inválido ou expirado.' });
  }

  if (!payload.idWhatsApp) return res.status(401).json({ error: 'Sessão inválida.' });

  let conta;
  try {
    conta = await Usuario.findOne({ idWhatsApp: payload.idWhatsApp })
      .select('idWhatsApp username passwordHash tokenVersion')
      .lean();
  } catch (error) {
    // Uma falha do MongoDB não é token inválido; devolver 503 preserva o diagnóstico.
    console.error('[API auth] Falha ao consultar conta no MongoDB:', error?.stack || error?.message || error);
    return res.status(503).json({ error: 'Autenticação temporariamente indisponível. Tente novamente.' });
  }

  if (!conta || Number(payload.tokenVersion || 0) !== Number(conta.tokenVersion || 0)) {
    return res.status(401).json({ error: 'Sessão encerrada. Entre novamente.' });
  }
  // Tokens de link do WhatsApp permitem abrir o perfil, mas não são login de conta.
  if (payload.tokenType !== 'profile' && (!conta.username || !conta.passwordHash)) {
    return res.status(401).json({ error: 'Sessão encerrada. Entre novamente.' });
  }
  req.user = payload;
  return next();
}

// ─── MIDDLEWARE: validação de sessão administrativa individual ───────────────
function compararChaveSegura(recebida, configurada) {
  if (typeof recebida !== 'string' || typeof configurada !== 'string'
      || !configurada.length || recebida.length > 512) return false;
  const a = Buffer.from(recebida, 'utf8');
  const b = Buffer.from(configurada, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Sessão opcional para leitura de perfis públicos. Sessões mágicas do WhatsApp não contam como login social.
async function optionalAuth(req, res, next) {
  req.viewer = null;
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return next();
  let payload;
  try {
    payload = jwt.verify(token, getJwtSecret());
  } catch {
    return next();
  }
  if (!payload.idWhatsApp || payload.tokenType === 'profile') return next();
  try {
    const conta = await Usuario.findOne({ idWhatsApp: payload.idWhatsApp })
      .select('idWhatsApp username passwordHash tokenVersion').lean();
    if (conta && Number(payload.tokenVersion || 0) === Number(conta.tokenVersion || 0)
        && conta.username && conta.passwordHash) {
      req.viewer = { idWhatsApp: conta.idWhatsApp };
    }
    return next();
  } catch (error) {
    console.error('[API optionalAuth] Falha ao validar sessão:', error?.message || error);
    return res.status(503).json({ error: 'Autenticação temporariamente indisponível.' });
  }
}

function accountAuth(req, res, next) {
  if (req.user?.tokenType === 'profile') {
    return res.status(403).json({ error: 'Entre com sua conta para usar os recursos sociais.' });
  }
  return next();
}

async function findSocialProfile(identifier, fields) {
  const value = String(identifier || '').trim();
  if (/^[a-z0-9_]{3,30}$/i.test(value)) {
    const byUsername = await Usuario.findOne({ username: value.toLowerCase() }).select(fields).lean();
    if (byUsername) return byUsername;
  }
  if (/^[a-f0-9]{24}$/i.test(value)) {
    return Usuario.findOne({ uid: value }).select(fields).lean();
  }
  return null;
}
async function deduplicarPerfisSocial(perfis = []) {
  const idsWhatsApp = [...new Set(perfis.map(perfil => perfil?.idWhatsApp).filter(Boolean))];
  let mapeamentos = [];
  try {
    mapeamentos = await resolveIdentityMappings(idsWhatsApp);
  } catch (error) {
    console.warn('[API user search] Não foi possível resolver aliases PN/LID:', error?.message || error);
  }

  const identidadePorJid = new Map();
  for (const mapping of mapeamentos) {
    const chave = 'whatsapp:' + mapping.lid;
    identidadePorJid.set(mapping.lid, chave);
    identidadePorJid.set(mapping.pn, chave);
  }

  const pontuar = perfil => (
    (perfil.username ? 1000 : 0)
    + (perfil.displayName ? 100 : 0)
    + (perfil.bio ? 20 : 0)
    + (perfil.nome ? 10 : 0)
    + (perfil.uid ? 1 : 0)
  );
  const unicos = new Map();

  for (const perfil of perfis) {
    const chave = identidadePorJid.get(perfil.idWhatsApp)
      || (perfil.username ? 'username:' + perfil.username.toLowerCase() : null)
      || (perfil.uid ? 'profile:' + perfil.uid : 'jid:' + perfil.idWhatsApp);
    const atual = unicos.get(chave);
    if (!atual) {
      unicos.set(chave, perfil);
      continue;
    }

    const preferido = pontuar(perfil) > pontuar(atual)
      || (pontuar(perfil) === pontuar(atual)
        && String(perfil.idWhatsApp || '').endsWith('@lid')
        && !String(atual.idWhatsApp || '').endsWith('@lid'))
      ? perfil
      : atual;
    unicos.set(chave, {
      ...preferido,
      // Um alias privado nunca pode tornar a mesma identidade pública por engano.
      profilePrivate: atual.profilePrivate === true || perfil.profilePrivate === true,
    });
  }

  return [...unicos.values()];
}
// Persist only social events; notification failures must not undo a follow action.
async function registrarNotificacao(recipientId, actorId, type) {
  try {
    await Notification.create({ recipientId, actorId, type });
  } catch (error) {
    console.error('[API notifications] Failed to record social event:', error?.message || error);
  }
}
async function adminAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Sessão administrativa ausente.' });

  let payload;
  try {
    payload = jwt.verify(token, getJwtSecret());
  } catch {
    return res.status(401).json({ error: 'Sessão administrativa inválida ou expirada.' });
  }
  if (payload.tokenType !== 'admin-session' || !payload.idWhatsApp || !payload.sessionId) {
    return res.status(401).json({ error: 'Sessão administrativa inválida.' });
  }

  try {
    const conta = await Usuario.findOne({ idWhatsApp: payload.idWhatsApp })
      .select('idWhatsApp role tokenVersion banido').lean();
    if (!conta || conta.role !== 'admin' || conta.banido
        || Number(payload.tokenVersion || 0) !== Number(conta.tokenVersion || 0)) {
      return res.status(401).json({ error: 'Esta conta não possui permissão administrativa.' });
    }
    req.admin = { ...payload, role: 'admin' };
    return next();
  } catch (error) {
    console.error('[API adminAuth] Falha ao validar permissão administrativa:', error?.stack || error?.message || error);
    return res.status(503).json({ error: 'Autorização temporariamente indisponível. Tente novamente.' });
  }
}

function contasAuth(req, res, next) {
  const token = req.headers['x-contas-token'];
  if (typeof token !== 'string' || !token) {
    return res.status(401).json({ error: 'Autorização adicional para a seção Contas ausente.' });
  }
  try {
    const payload = jwt.verify(token, getJwtSecret());
    if (payload.tokenType !== 'admin-accounts'
        || payload.adminSessionId !== req.admin?.sessionId) {
      return res.status(401).json({ error: 'Autorização adicional inválida ou expirada.' });
    }
    return next();
  } catch {
    return res.status(401).json({ error: 'Autorização adicional inválida ou expirada.' });
  }
}

// ─── CORS ────────────────────────────────────────────────────────────────────
router.use(require('../utils/cors').corsMiddleware);
router.use(require('./ranking'));

// ─── RATE LIMIT de login admin ────────────────────────────────────────────────
const LOGIN_MAX       = 30;
const LOGIN_JANELA_MS = 15 * 60 * 1000;

const rateLimitAdmin = rateLimit({
  windowMs: LOGIN_JANELA_MS,
  max: LOGIN_MAX,
  keyGenerator: req => ipKeyGenerator(req.ip || '0.0.0.0'),
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  handler: (req, res) => res.status(429).json({
    error: 'Muitas tentativas de autenticação administrativa. Aguarde 15 minutos.'
  }),
});

const rateLimitAdminLoginIdentificador = rateLimit({
  windowMs: LOGIN_JANELA_MS,
  max: 10,
  keyGenerator: req => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    return email
      ? `admin-login:${crypto.createHash('sha256').update(email).digest('hex')}`
      : ipKeyGenerator(req.ip || '0.0.0.0');
  },
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  handler: (req, res) => res.status(429).json({
    error: 'Muitas tentativas para esta conta. Aguarde 15 minutos.'
  }),
});

// A proteção cobre TODAS as rotas /admin, não apenas a rota de verificação.
router.use('/admin', rateLimitAdmin);

// ══════════════════════════════════════════════════════════════════════════════
// ROTAS PÚBLICAS
// ══════════════════════════════════════════════════════════════════════════════

// GET /api/q/:code — resolve um atalho temporário para o link de acesso do perfil.
router.get('/q/:code', async (req, res) => {
  res.set({
    'Cache-Control': 'no-store, no-cache, must-revalidate, private',
    'Referrer-Policy': 'no-referrer',
    'X-Robots-Tag': 'noindex, nofollow, noarchive',
  });

  try {
    const code = String(req.params.code || '').trim();
    if (!/^[A-Za-z0-9_-]{12}$/.test(code)) {
      return res.status(410).json({ error: 'Este link é inválido ou expirou.' });
    }

    const shortCodeHash = crypto.createHash('sha256').update(code).digest('hex');
    const registro = await AuthToken.findOne({
      shortCodeHash,
      usado: false,
      expiresAt: { $gt: new Date() },
    }).select('token apiUrl').lean();

    if (!registro || typeof registro.token !== 'string' || typeof registro.apiUrl !== 'string') {
      return res.status(410).json({ error: 'Este link é inválido, expirou ou já foi utilizado.' });
    }

    let apiUrl;
    try {
      const parsedApi = new URL(registro.apiUrl);
      if (parsedApi.protocol !== 'https:' || parsedApi.username || parsedApi.password
          || parsedApi.search || parsedApi.hash
          || (parsedApi.pathname !== '/api' && parsedApi.pathname !== '/api/')) {
        throw new Error('API URL inválida');
      }
      apiUrl = parsedApi.origin + '/api';
    } catch {
      return res.status(410).json({ error: 'Este link não está mais disponível.' });
    }

    const destino = new URL('https://tico-bot.github.io/tico-bot-site/perfil.html');
    destino.searchParams.set('token', registro.token);
    destino.searchParams.set('api', apiUrl);
    return res.redirect(302, destino.toString());
  } catch (err) {
    console.error('[API] GET /q/:code:', err);
    return res.status(500).json({ error: 'Não foi possível abrir este link.' });
  }
});

// POST /api/auth/token
router.post('/auth/token', async (req, res) => {
  try {
    const { token } = req.body;
    if (!token) return res.status(400).json({ error: 'Token não informado.' });

    const registro = await AuthToken.findOneAndUpdate(
      { token, usado: false, expiresAt: { $gt: new Date() } },
      { $set: { usado: true } },
      { returnDocument: 'before' }
    );

    if (!registro) {
      const existe = await AuthToken.findOne({ token });
      if (!existe)      return res.status(404).json({ error: 'Token inválido.' });
      if (existe.usado) return res.status(410).json({ error: 'Token já utilizado.' });
      return res.status(410).json({ error: 'Token expirado.' });
    }

    // O identificador da mensagem pode ser um LID, enquanto a conta social
    // (username/senha) foi criada no PN correspondente. Reutiliza a mesma
    // resolução PN/LID do cadastro para não abrir um documento legado.
    const idToken = normalizarJidUsuario(registro.idWhatsApp);
    let telefoneToken = parseNumeroWhatsApp(String(registro.telefone || ''))
      || (idToken?.endsWith('@s.whatsapp.net')
        ? parseNumeroWhatsApp(extrairNumero(idToken))
        : null);

    if (!telefoneToken && idToken?.endsWith('@lid')) {
      const mapeamentos = await resolveIdentityMappings([idToken]);
      const pnVinculado = mapeamentos.find(item => item.lid === idToken)?.pn;
      if (pnVinculado) telefoneToken = parseNumeroWhatsApp(extrairNumero(pnVinculado));
    }

    let usuarioToken = null;

    if (telefoneToken) {
      const identidade = await encontrarUsuarioPorNumero(telefoneToken);
      usuarioToken = identidade?.usuario || null;
    }

    // Compatibilidade com links antigos sem número PN resolvido: só usa o JID
    // exato guardado no link; nunca interpreta os dígitos de um LID como telefone.
    if (!usuarioToken) {
      if (idToken) {
        usuarioToken = await Usuario.findOne({ idWhatsApp: idToken })
          .select('idWhatsApp telefone tokenVersion username passwordHash').lean();
      }
    }

    if (!usuarioToken?.idWhatsApp) {
      return res.status(404).json({ error: 'Perfil não encontrado.' });
    }

    // Um /meupainel autenticado pelo WhatsApp deve abrir a conta social completa
    // quando o PN/LID resolvido já possui credenciais. Registros sem conta social
    // continuam recebendo o token restrito, que não libera recursos sociais.
    const sessionJwt = jwt.sign(
      {
        telefone: usuarioToken.telefone || telefoneToken || registro.telefone,
        idWhatsApp: usuarioToken.idWhatsApp,
        tokenType: 'profile',
        tokenVersion: Number(usuarioToken.tokenVersion || 0),
      },
      getJwtSecret(),
      { expiresIn: '2h' }
    );

    return res.json({ jwt: sessionJwt });
  } catch (err) {
    console.error('[API] POST /auth/token:', err);
    return res.status(500).json({ error: 'Erro interno.' });
  }
});

// GET /api/grupos
router.get('/grupos', async (req, res) => {
  try {
    const grupos = await CarteiraGrupo.aggregate([
      { $match: { idGrupo: { $regex: /@g\.us$/ } } },
      {
        $group: {
          _id:        '$idGrupo',
          membros:    { $sum: 1 },
          xpTotal:    { $sum: '$xp' },
          nomeCustom: { $max: '$nomeCustom' },
          nomeGrupo:  { $max: '$nomeGrupo' },
          mensagens:  { $first: '$mensagens' },
        },
      },
      { $sort: { xpTotal: -1 } },
    ]);

    const GrupoConfig = require('../models/GrupoConfig');
    const jids    = grupos.map(g => g._id);
    const configs = await GrupoConfig.find({ idGrupo: { $in: jids } }).lean();
    const configMap = Object.fromEntries(configs.map(c => [c.idGrupo, c]));

    const resultado = grupos.map(g => {
      const cfg = configMap[g._id] || {};
      const docCombined = {
        nomeCustom: cfg.nomeCustom || g.nomeCustom,
        nomeGrupo:  cfg.nomeGrupo  || g.nomeGrupo,
      };
      return {
        jid:        g._id,
        idGrupo:    g._id,
        nome:       nomeGrupo(docCombined, g._id),
        nomeCustom: docCombined.nomeCustom || null,
        membros:    g.membros,
        xpTotal:    g.xpTotal,
        mensagens:  g.mensagens || {},
        config: {
          botAtivo:    cfg.botAtivo    ?? true,
          antiLink:    cfg.antiLink    ?? false,
          boasVindas:  cfg.boasVindas  ?? true,
          xpAtivo:     cfg.xpAtivo     ?? false,
          antiLinkGp: cfg.antiLinkGp ?? cfg.antiLink ?? false,
          antiPalavraAtivo: cfg.antiPalavraAtivo ?? false,
          antiVideoAtivo: cfg.antiVideoAtivo ?? false,
          antiImgAtivo: cfg.antiImgAtivo ?? false,
          antiAudioAtivo: cfg.antiAudioAtivo ?? false,
          antiDocAtivo: cfg.antiDocAtivo ?? false,
          antiContatoAtivo: cfg.antiContatoAtivo ?? false,
          antiStickerAtivo: cfg.antiStickerAtivo ?? false,
          antiLocAtivo: cfg.antiLocAtivo ?? false,
          antiCatalogoAtivo: cfg.antiCatalogoAtivo ?? false,
          antiStatusGrupoAtivo: cfg.antiStatusGrupoAtivo ?? false,
          slowModeAtivo: cfg.slowModeAtivo ?? false,
          antiFloodAtivo: cfg.antiFloodAtivo ?? false,
          planoAcessoManual: cfg.planoAcessoManual === 'vip' ? 'vip' : 'automatico',
          modoInterface: 'interativo',
        },
      };
    });

    return res.json({ grupos: resultado });
  } catch (err) {
    console.error('[API] GET /grupos:', err);
    return res.status(500).json({ error: 'Erro interno.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/user/ranking/grupo?jid=xxx
// Ranking de um grupo específico (xp/gold/mensagens daquele grupo).
//
// Query params: jid (obrigatório), limit (padrão 100, máx 200)
// ─────────────────────────────────────────────────────────────────────────────
router.get('/user/ranking/grupo', async (req, res) => {
  try {
    const jid = decodeURIComponent(req.query.jid || '');
    if (!jid) return res.status(400).json({ error: 'jid é obrigatório.' });

    const limit = Math.min(parseInt(req.query.limit, 10) || 100, 200);

    const membros = await CarteiraGrupo
      .find({ idGrupo: jid })
      .sort({ xp: -1 })
      .lean();

    const jidsUsuarios = membros.map(m => m.idWhatsApp);
    const lidMaps = await resolveIdentityMappings(jidsUsuarios);
    const lidParaPn = Object.fromEntries(lidMaps.map(({ lid, pn }) => [lid, pn]));
    const pnParaLid = Object.fromEntries(lidMaps.map(({ pn, lid }) => [pn, lid]));

    const todosJidsBusca = [...new Set([...jidsUsuarios, ...Object.values(lidParaPn), ...Object.values(pnParaLid)])];
    const usuarios = todosJidsBusca.length
      ? await Usuario.find({ idWhatsApp: { $in: todosJidsBusca } }).select('idWhatsApp nome displayName username telefone bio mostrarTelefonePublico').lean()
      : [];
    const usuariosMap = Object.fromEntries(usuarios.map(u => [u.idWhatsApp, u]));

    const mapaDeduplicado = new Map();
    for (const m of membros) {
      const pn = m.idWhatsApp?.endsWith('@lid')
        ? lidParaPn[m.idWhatsApp]
        : (m.idWhatsApp?.endsWith('@s.whatsapp.net') ? m.idWhatsApp : null);
      const lid = m.idWhatsApp?.endsWith('@lid') ? m.idWhatsApp : (pn ? pnParaLid[pn] : null);
      const chave = pn || m.idWhatsApp;

      const candidatos = [usuariosMap[m.idWhatsApp], pn ? usuariosMap[pn] : null, lid ? usuariosMap[lid] : null].filter(Boolean);
      const u = candidatos.find(usuario => usuario.displayName)
        || candidatos.find(usuario => usuario.nome)
        || candidatos.find(usuario => usuario.username)
        || candidatos[0] || {};
      const publico = dadosPublicosUsuario(candidatos, pn || m.idWhatsApp);
      const nomeFinal = publico.nome || validarNomeExibicao(m.nome, [m.idWhatsApp]) || 'Anônimo';

      if (!mapaDeduplicado.has(chave)) {
        mapaDeduplicado.set(chave, {
          nome:       nomeFinal,
          telefone:   publico.telefone,
          telefoneOculto: publico.telefoneOculto,
          bio:        publico.bio,
          xp:         m.xp        ?? 0,
          gold:       m.gold      ?? 0,
          mensagens:  m.mensagens ?? 0,
        });
      } else {
        const item = mapaDeduplicado.get(chave);
        item.xp        += (m.xp ?? 0);
        item.gold      += (m.gold ?? 0);
        item.mensagens += (m.mensagens ?? 0);
        if (nomeFinal !== 'Anônimo' && item.nome === 'Anônimo') item.nome = nomeFinal;
        item.telefoneOculto = item.telefoneOculto || publico.telefoneOculto;
        if (item.telefoneOculto) {
          item.telefone = null;
        } else if (!item.telefone && publico.telefone) {
          item.telefone = publico.telefone;
        }
        if (!item.bio && publico.bio) item.bio = publico.bio;
      }
    }

    const rankingSemOrdem = Array.from(mapaDeduplicado.values());
    rankingSemOrdem.sort((a, b) => b.xp - a.xp);

    const ranking = rankingSemOrdem.slice(0, limit).map((r, i) => ({
      ...r,
      level:   calcularLevel(r.xp),
      posicao: i + 1,
    }));

    return res.json({ ranking, total: rankingSemOrdem.length });
  } catch (err) {
    console.error('[API] GET /user/ranking/grupo:', err);
    return res.status(500).json({ error: 'Erro interno.' });
  }
});

// ══════════════════════════════════════════════════════════════════════════════
// ROTAS AUTENTICADAS (JWT de sessão)
// ══════════════════════════════════════════════════════════════════════════════

// GET /api/user/me
router.get('/user/me', auth, async (req, res) => {
  try {
    const idWhatsApp = req.user.idWhatsApp;

    let carteiras = await CarteiraGrupo.find({ idWhatsApp }).sort({ xp: -1 }).lean();

if (!carteiras.length) {
  const identidades = await resolverIdentidadesUsuario(idWhatsApp);
  const outrasIdentidades = identidades.filter(id => id !== idWhatsApp);
  if (outrasIdentidades.length) {
    carteiras = await CarteiraGrupo.find({ idWhatsApp: { $in: outrasIdentidades } }).sort({ xp: -1 }).lean();
  }
}

    const usuario = await Usuario.findOne({ idWhatsApp }).lean();

    if (!usuario) return res.status(404).json({ error: 'Usuário não encontrado.' });

    // Os contadores podem estar divididos entre registros PN (@s.whatsapp.net)
    // e LID (@lid). Agrega todas as identidades ligadas antes de calcular o total.
    let identidadesUsuario = [idWhatsApp];
    let usuariosContadores = [];
    let carteirasContadoras = [];
    try {
      identidadesUsuario = await resolverJidsEquivalentes(idWhatsApp);
      [usuariosContadores, carteirasContadoras] = await Promise.all([
        Usuario.find({ idWhatsApp: { $in: identidadesUsuario } })
          .select('idWhatsApp mensagens quizPoints').lean(),
        CarteiraGrupo.find({
          idWhatsApp: { $in: identidadesUsuario },
          idGrupo: { $regex: /@g\.us$/ },
        }).select('idWhatsApp idGrupo mensagens quizPoints pet xp').lean(),
      ]);
    } catch (err) {
      console.warn('[API] Não foi possível consolidar contadores PN/LID:', err.message);
    }

    // Filtra APENAS carteiras de grupos válidos (terminados em @g.us)
    const carteirasGruposValidos = carteiras.filter(c => c.idGrupo && typeof c.idGrupo === 'string' && c.idGrupo.endsWith('@g.us'));

    // A progressão principal usa o XP global de Usuario; as carteiras continuam
    // sendo a fonte dos saldos e das estatísticas individuais de cada grupo.
    const xpGruposTotal = carteirasGruposValidos.reduce((s, c) => s + (c.xp ?? 0), 0);
    const xpSalvoUsuario = usuario.xp;
    const xpTotal = xpSalvoUsuario != null && Number.isFinite(Number(xpSalvoUsuario))
      ? Math.max(0, Number(xpSalvoUsuario))
      : xpGruposTotal;
    const goldTotal = carteirasGruposValidos.reduce((s, c) => s + (c.gold ?? 0), 0);
    // Soma registros de identidades equivalentes dentro de cada fonte, mas não
    // soma Usuario + carteiras entre si: ambas registram as mesmas mensagens.
    const mensagensTotal = calcularTotalMensagens({
      usuarios: usuariosContadores.length ? usuariosContadores : [usuario],
      carteiras: carteirasContadoras.length ? carteirasContadoras : carteirasGruposValidos,
      fallback: usuario.mensagens,
    });

    const levelGlobal = calcularLevel(xpTotal);

    // Mesma curva usada pelo CarteiraGrupo.incrementXp() e pelo !level.
    const xpInicioNivel = CarteiraGrupo.xpParaLevel(levelGlobal);
    const xpParaProximo = CarteiraGrupo.xpParaLevel(levelGlobal + 1);
    const xpNoNivel     = xpParaProximo - xpInicioNivel;
    const xpProgresso   = xpNoNivel > 0
      ? Math.min(100, Math.max(0, Math.floor(((xpTotal - xpInicioNivel) / xpNoNivel) * 100)))
      : 100;

    const posicaoResult = await CarteiraGrupo.aggregate([
      { $match: { idGrupo: { $regex: /@g\.us$/ } } },
      { $group: { _id: '$idWhatsApp', xpTotal: { $sum: '$xp' } } },
      { $match: { xpTotal: { $gt: xpGruposTotal } } },
      { $count: 'acima' },
    ]);
    const posicaoRanking = (posicaoResult[0]?.acima ?? 0) + 1;

    const jidsGruposMe = [...new Set(carteirasGruposValidos.map(c => c.idGrupo))];
    const nomesGruposMe = {};
    if (jidsGruposMe.length) {
      const GrupoConfig = require('../models/GrupoConfig');
      const [docsNomes, configsNomes] = await Promise.all([
        CarteiraGrupo.aggregate([
          { $match: { idGrupo: { $in: jidsGruposMe } } },
          { $group: {
            _id:        '$idGrupo',
            nomeCustom: { $max: '$nomeCustom' },
            nomeGrupo:  { $max: '$nomeGrupo' },
          }},
        ]),
        GrupoConfig.find({ idGrupo: { $in: jidsGruposMe } })
          .select('idGrupo nomeGrupo nomeCustom')
          .lean(),
      ]);
      const configsPorJid = Object.fromEntries(configsNomes.map(c => [c.idGrupo, c]));
      for (const d of docsNomes) {
        const cfg = configsPorJid[d._id] || {};
        nomesGruposMe[d._id] = nomeGrupo({
          nomeCustom: cfg.nomeCustom || d.nomeCustom,
          nomeGrupo:  cfg.nomeGrupo || d.nomeGrupo,
        }, d._id);
      }
      // Também inclui grupos cujo nome só está salvo na configuração.
      for (const cfg of configsNomes) {
        if (!nomesGruposMe[cfg.idGrupo]) {
          nomesGruposMe[cfg.idGrupo] = nomeGrupo(cfg, cfg.idGrupo);
        }
      }
    }

    const contratosClt = jidsGruposMe.length
      ? await ContratoTrabalho.find({
        idGrupo: { $in: jidsGruposMe },
        funcionarioAliases: { $in: jidsBusca },
        status: 'ativo',
      }).select('idGrupo cargo empresaNome').lean()
      : [];
    const empregoCltPorGrupo = new Map(contratosClt.map(contrato => [
      contrato.idGrupo,
      contrato.cargo + ' — ' + contrato.empresaNome,
    ]));

    const grupos = carteirasGruposValidos.map(c => ({
      jid:          c.idGrupo,
      nome:         nomesGruposMe[c.idGrupo] || nomeGrupoFallback(c.idGrupo),
      xp:           c.xp           ?? 0,
      level:        calcularLevel(c.xp ?? 0),
      gold:         c.gold         ?? 0,
      mensagens:    c.mensagens    ?? 0,
      empregoAtual: empregoCltPorGrupo.get(c.idGrupo) || c.empregoAtual || null,
      varaEquipada: c.varaEquipada ?? null,
      statsPesca:   c.statsPesca   ?? null,
    }));

    // Resolve casamento / relacionamento detalhado
    let casamentoInfo = null;
    let casadoComResolvido = usuario.casadoCom ?? null;
    if (casadoComResolvido) {
      const identidadeParceiro = await resolvePhoneAndJid(casadoComResolvido);
      if (identidadeParceiro.pnJid) casadoComResolvido = identidadeParceiro.pnJid;
    }

    if (casadoComResolvido) {
      const parceiroNorm = normalizarJidUsuario(casadoComResolvido);
      // Um LID sem mapa é opaco: nunca fabricar variantes PN a partir de seus dígitos.
      const variantesParceiro = parceiroNorm?.endsWith('@s.whatsapp.net')
        ? gerarJidsTelefone(extrairNumero(parceiroNorm))
        : [];

      const [mapasParceiro, uParceiro] = await Promise.all([
        resolveIdentityMappings(variantesParceiro),
        Usuario.findOne({ idWhatsApp: { $in: [casadoComResolvido, ...variantesParceiro] } }).lean(),
      ]);

      const lidParceiro = mapasParceiro.find(m => variantesParceiro.includes(m.pn))?.lid || null;
      const parceiroFinal = uParceiro
        ?? (lidParceiro ? await Usuario.findOne({ idWhatsApp: lidParceiro }).lean() : null);

      const nomeParceiroReal = nomeExibicaoSeguro(parceiroFinal || {}, casadoComResolvido);
      const telParceiroReal  = telefoneExibicaoSeguro(parceiroFinal || {}, casadoComResolvido);

      let nomeGrupoCasamento = null;
      if (usuario.casadoGrupo && usuario.casadoGrupo.endsWith('@g.us')) {
        nomeGrupoCasamento = nomesGruposMe[usuario.casadoGrupo] || nomeGrupoFallback(usuario.casadoGrupo);
      }

      const desdeDate = usuario.casadoDesde ? new Date(usuario.casadoDesde) : null;
      let duracaoTxt = null;
      if (desdeDate && !isNaN(desdeDate)) {
        const diffMs = Date.now() - desdeDate.getTime();
        const diffDias = Math.floor(diffMs / (1000 * 60 * 60 * 24));
        if (diffDias < 1) duracaoTxt = 'Hoje';
        else if (diffDias < 30) duracaoTxt = `${diffDias} dia${diffDias > 1 ? 's' : ''}`;
        else {
          const diffMeses = Math.floor(diffDias / 30);
          const restoDias = diffDias % 30;
          if (diffMeses < 12) {
            duracaoTxt = `${diffMeses} mês${diffMeses > 1 ? 'es' : ''}${restoDias > 0 ? ` e ${restoDias}d` : ''}`;
          } else {
            const anos = Math.floor(diffMeses / 12);
            const m = diffMeses % 12;
            duracaoTxt = `${anos} ano${anos > 1 ? 's' : ''}${m > 0 ? ` e ${m}m` : ''}`;
          }
        }
      }

      casamentoInfo = {
        ativo: true,
        idWhatsApp: casadoComResolvido,
        nomeParceiro: nomeParceiroReal,
        telefoneParceiro: telParceiroReal,
        tipo: usuario.casadoTipo || 'casamento',
        desde: usuario.casadoDesde || null,
        duracao: duracaoTxt,
        idGrupo: usuario.casadoGrupo || null,
        nomeGrupo: nomeGrupoCasamento,
      };
    }

    // Pet é salvo nas CarteiraGrupo por grupo; Usuario.pet pode ser apenas um
    // subdocumento vazio do schema. Procura também os aliases PN/LID associados.
    const petGlobal = usuario.pet && (usuario.pet.name || usuario.pet.nome) ? usuario.pet : null;
    const carteirasParaPet = (carteirasContadoras.length ? carteirasContadoras : carteirasGruposValidos)
      .filter(c => c.pet && (c.pet.name || c.pet.nome))
      .sort((a, b) => (Number(b.xp) || 0) - (Number(a.xp) || 0));
    const petResolvido = petGlobal || carteirasParaPet[0]?.pet || null;

    // Pontos globais podem ter sido gravados sob o outro identificador PN/LID.
    // A contagem dos documentos User e das carteiras é comparada, não somada entre fontes.
    const quizPointsTotal = calcularTotalAcumulado({
      usuarios: usuariosContadores.length ? usuariosContadores : [usuario],
      carteiras: carteirasContadoras.length ? carteirasContadoras : carteirasGruposValidos,
      campo: 'quizPoints',
      fallback: usuario.quizPoints,
    });

    // O gráfico de progressão usa o histórico global do usuário. Só recorre
    // aos históricos das carteiras em documentos antigos sem histórico global.
    const xpHistoryUsuario = {};
    for (const [k, v] of Object.entries(mapParaObjeto(usuario.xpHistory ?? {}))) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(k) && Number.isFinite(Number(v))) {
        xpHistoryUsuario[k] = Number(v);
      }
    }
    const xpHistoryGrupos = {};
    for (const c of carteirasGruposValidos) {
      for (const [k, v] of Object.entries(mapParaObjeto(c.xpHistory ?? {}))) {
        if (/^\d{4}-\d{2}-\d{2}$/.test(k) && Number.isFinite(Number(v))) {
          xpHistoryGrupos[k] = (xpHistoryGrupos[k] ?? 0) + Number(v);
        }
      }
    }
    const xpHistoryLimpo = Object.keys(xpHistoryUsuario).length > 0
      ? xpHistoryUsuario
      : xpHistoryGrupos;

    const nomeResolvido = [usuario.displayName, usuario.nome, usuario.username, carteirasGruposValidos[0]?.nome]
      .map(valor => validarNomeExibicao(valor, [idWhatsApp]))
      .find(Boolean) || null;
    const telefoneResolvido = telefoneExibicaoSeguro(usuario, idWhatsApp);


    return res.json({
      nome:        nomeResolvido,
      username:    usuario.username || null,
      profileId:    usuario.uid || null,
      displayName: usuario.displayName || null,
      // E-mail é dado privado: links temporários do WhatsApp não o recebem.
      email:        req.user.tokenType === 'profile' ? null : (usuario.email || null),
      telefone:    telefoneResolvido,
      mostrarTelefonePublico: usuario.mostrarTelefonePublico !== false,
      bio:         usuario.bio || '',
      criadoEm:    usuario.createdAt || null,
      atualizadoEm: usuario.updatedAt || null,

      xp:         xpTotal,
      level:      levelGlobal,
      gold:       goldTotal,
      mensagens:  mensagensTotal,
      quizPoints: quizPointsTotal,
      xpParaProximo,
      xpInicioNivel,
      xpProgresso,
      posicaoRanking,

      xpHistory:        xpHistoryLimpo,
      atividadeSemanal: usuario.atividadeSemanal || [0, 0, 0, 0, 0, 0, 0],
      inventory:        mapParaObjeto(usuario.inventory ?? {}),
      goldHistory:      (usuario.goldHistory || []).slice(-20),

      pet:              petResolvido,

      // Dados completos de relacionamento
      casamento:        casamentoInfo,
      casadoCom:        casadoComResolvido,
      nomeParceiro:     casamentoInfo?.nomeParceiro ?? null,
      casadoTipo:       usuario.casadoTipo ?? null,
      casadoDesde:      usuario.casadoDesde ?? null,

      grupos,
    });
  } catch (err) {
    console.error('[API] GET /user/me:', err);
    return res.status(500).json({ error: 'Erro interno.' });
  }
});

// PATCH /api/user/privacy — controls whether the account phone is public in rankings.
router.patch('/user/privacy', auth, async (req, res) => {
  try {
    const valor = req.body?.mostrarTelefonePublico;
    if (typeof valor !== 'boolean') {
      return res.status(400).json({ error: 'mostrarTelefonePublico deve ser true ou false.' });
    }
    const idProprio = String(req.user.idWhatsApp || '').trim().toLowerCase();
    const atualizado = await Usuario.findOneAndUpdate(
      { idWhatsApp: idProprio },
      { $set: { mostrarTelefonePublico: valor } },
      { returnDocument: 'after', runValidators: true },
    ).select('mostrarTelefonePublico').lean();
    if (!atualizado) return res.status(404).json({ error: 'Usuário não encontrado.' });

    // PN and LID may have legacy duplicate User documents. Synchronise the preference
    // to both identities so a hidden phone never leaks through the other ranking entry.
    const aliases = await resolveIdentityAliases([idProprio]);
    const outrosAliases = aliases.filter(alias => alias !== idProprio);
    if (outrosAliases.length) {
      await Usuario.updateMany(
        { idWhatsApp: { $in: [idProprio, ...outrosAliases] } },
        { $set: { mostrarTelefonePublico: valor } },
      );
    }
    return res.json({ mostrarTelefonePublico: atualizado.mostrarTelefonePublico !== false });
  } catch (err) {
    console.error('[API] PATCH /user/privacy:', err);
    return res.status(500).json({ error: 'Não foi possível salvar a preferência de privacidade.' });
  }
});

// PATCH /api/user/display-name
router.patch('/user/display-name', auth, async (req, res) => {
  try {
    const valor = req.body?.displayName;
    if (typeof valor !== 'string') {
      return res.status(400).json({ error: 'Informe um nome de exibição válido.' });
    }

    const displayName = valor.trim();
    if (!displayName || displayName.length > 40 || /[\r\n\u0000-\u001f\u007f]/.test(displayName)) {
      return res.status(400).json({ error: 'O nome deve ter de 1 a 40 caracteres em uma única linha.' });
    }

    const atualizado = await Usuario.findOneAndUpdate(
      { idWhatsApp: req.user.idWhatsApp },
      { $set: { displayName } },
      { returnDocument: 'after', runValidators: true }
    ).select('displayName').lean();

    if (!atualizado) {
      return res.status(404).json({ error: 'Usuário não encontrado.' });
    }

    return res.json({ displayName: atualizado.displayName });
  } catch (err) {
    console.error('[API] PATCH /user/display-name:', err);
    return res.status(500).json({ error: 'Não foi possível atualizar o nome de exibição.' });
  }
});

// PATCH /api/user/username - changes the login identifier; MongoDB enforces uniqueness.
router.patch('/user/username', auth, async (req, res) => {
  const validacao = authInput.validateUsername(req.body?.username);
  if (!validacao.ok) return res.status(400).json({ error: validacao.error });

  try {
    const idWhatsApp = String(req.user.idWhatsApp || '').trim().toLowerCase();
    const atualizado = await Usuario.findOneAndUpdate(
      { idWhatsApp },
      { $set: { username: validacao.value } },
      { returnDocument: 'after', runValidators: true },
    ).select('username').lean();

    if (!atualizado) return res.status(404).json({ error: 'Usuario nao encontrado.' });
    return res.json({ username: atualizado.username });
  } catch (err) {
    const conflitoUsername = err?.code === 11000
      && (err?.keyPattern?.username || err?.keyValue?.username || /username/i.test(err?.message || ''));
    if (conflitoUsername) {
      return res.status(409).json({ error: 'Este nome de usu\u00E1rio j\u00E1 est\u00E1 em uso. Escolha outro.' });
    }
    console.error('[API] PATCH /user/username:', err);
    return res.status(500).json({ error: 'Nao foi possivel atualizar seu nome de usuario.' });
  }
});
// PATCH /api/user/bio — atualiza a apresentação do próprio usuário.
router.patch('/user/bio', auth, async (req, res) => {
  try {
    if (typeof req.body?.bio !== 'string') {
      return res.status(400).json({ error: 'Informe uma apresentação válida.' });
    }

    const bio = req.body.bio
      .normalize('NFC')
      .replace(/[\u0000-\u001f\u007f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (bio.length > 150) {
      return res.status(400).json({ error: 'A apresentação deve ter no máximo 150 caracteres.' });
    }

    const atualizado = await Usuario.findOneAndUpdate(
      { idWhatsApp: req.user.idWhatsApp },
      { $set: { bio: bio || null } },
      { returnDocument: 'after', runValidators: true },
    ).select('bio updatedAt').lean();

    if (!atualizado) {
      return res.status(404).json({ error: 'Usuário não encontrado.' });
    }

    return res.json({ bio: atualizado.bio || '', atualizadoEm: atualizado.updatedAt || null });
  } catch (err) {
    console.error('[API] PATCH /user/bio:', err);
    return res.status(500).json({ error: 'Não foi possível salvar a apresentação.' });
  }
});

// GET /api/user/search — searches only accounts with a public profile identifier.
router.get('/user/search', optionalAuth, async (req, res) => {
  try {
    const rawQuery = String(req.query.q || '').normalize('NFC').trim().replace(/^@/, '').slice(0, 48);
    if (rawQuery.length < 2) return res.json({ profiles: [], total: 0 });

    const expression = new RegExp(rawQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const matches = await Usuario.find({
      $or: [
        { username: expression },
        { displayName: expression },
        { nome: expression },
      ],
    })
      .select('idWhatsApp uid username displayName nome bio profilePrivate')
      .limit(80)
      .lean();

    const perfisUnicos = await deduplicarPerfisSocial(
      matches.filter(user => user?.username || user?.uid)
    );
    const profiles = perfisUnicos.slice(0, 20).map(user => ({
      username: user.username || null,
      profileId: user.uid || null,
      name: nomeExibicaoSeguro(user, user.idWhatsApp),
      profilePrivate: user.profilePrivate === true,
    }));

    return res.json({ profiles, total: profiles.length });
  } catch (err) {
    console.error('[API] GET /user/search:', err);
    return res.status(500).json({ error: 'Não foi possível pesquisar perfis.' });
  }
});

// GET /api/user/profile/:username — profile social with server-side privacy enforcement.
router.get('/user/profile/:username', optionalAuth, async (req, res) => {
  try {
    const username = String(req.params.username || '').trim().toLowerCase();
    if (!/^(?:[a-z0-9_]{3,30}|[a-f0-9]{24})$/i.test(username)) {
      return res.status(400).json({ error: 'Nome de usuário inválido.' });
    }
    const usuario = await findSocialProfile(username, 'idWhatsApp uid username displayName nome bio profilePrivate xp level mensagens');
    if (!usuario) return res.status(404).json({ error: 'Perfil não encontrado.' });

    const viewerId = req.viewer?.idWhatsApp || null;
    const isOwner = viewerId === usuario.idWhatsApp;
    const [blockByViewer, blockByProfile] = viewerId && !isOwner
      ? await Promise.all([
        UserBlock.findOne({ blockerId: viewerId, blockedId: usuario.idWhatsApp }).select('_id').lean(),
        UserBlock.findOne({ blockerId: usuario.idWhatsApp, blockedId: viewerId }).select('_id').lean(),
      ])
      : [null, null];
    const blockStatus = blockByViewer ? 'blocked_by_you' : blockByProfile ? 'blocked_you' : 'none';
    const [followersCount, followingCount, relacao] = await Promise.all([
      Follow.countDocuments({ followingId: usuario.idWhatsApp, status: 'accepted' }),
      Follow.countDocuments({ followerId: usuario.idWhatsApp, status: 'accepted' }),
      viewerId && !isOwner
        ? Follow.findOne({ followerId: viewerId, followingId: usuario.idWhatsApp }).select('status').lean()
        : null,
    ]);
    const profilePrivate = usuario.profilePrivate === true;
    const isFollowing = isOwner || relacao?.status === 'accepted';
    const locked = blockStatus !== 'none' || (profilePrivate && !isFollowing);
    return res.json({
      profile: {
        username: usuario.username || null,
        profileId: usuario.uid || null,
        name: nomeExibicaoSeguro(usuario, usuario.idWhatsApp),
        bio: usuario.bio || null,
        profilePrivate,
        locked,
        isOwner,
        followStatus: isOwner ? 'self' : (blockStatus !== 'none' ? 'none' : (relacao?.status || 'none')),
        blockStatus,
        followersCount,
        followingCount,
        stats: locked ? null : {
          level: Math.max(1, Number(usuario.level) || 1),
          xp: Math.max(0, Number(usuario.xp) || 0),
          messages: Math.max(0, Number(usuario.mensagens) || 0),
        },
      },
    });
  } catch (err) {
    console.error('[API] GET /user/profile/:username:', err);
    return res.status(500).json({ error: 'Não foi possível carregar este perfil.' });
  }
});

// GET /api/user/profile/:username/connections — only public names, never phone numbers.
router.get('/user/profile/:username/connections', optionalAuth, async (req, res) => {
  try {
    const username = String(req.params.username || '').trim().toLowerCase();
    const type = String(req.query.type || '').toLowerCase();
    if (!['followers', 'following'].includes(type)) {
      return res.status(400).json({ error: 'Tipo de conexão inválido.' });
    }
    const usuario = await findSocialProfile(username, 'idWhatsApp uid username profilePrivate');
    if (!usuario) return res.status(404).json({ error: 'Perfil não encontrado.' });
    const viewerId = req.viewer?.idWhatsApp || null;
    const isOwner = viewerId === usuario.idWhatsApp;
    if (usuario.profilePrivate === true && !isOwner) {
      const accepted = viewerId && await Follow.findOne({
        followerId: viewerId, followingId: usuario.idWhatsApp, status: 'accepted',
      }).select('_id').lean();
      if (!accepted) return res.status(403).json({ error: 'A lista fica disponível apenas para seguidores aprovados.' });
    }
    if (viewerId && !isOwner) {
      const [blockByViewer, blockByProfile] = await Promise.all([
        UserBlock.findOne({ blockerId: viewerId, blockedId: usuario.idWhatsApp }).select('_id').lean(),
        UserBlock.findOne({ blockerId: usuario.idWhatsApp, blockedId: viewerId }).select('_id').lean(),
      ]);
      if (blockByViewer || blockByProfile) {
        return res.status(403).json({ error: 'As conexões deste perfil não estão disponíveis.' });
      }
    }
    const filtro = type === 'followers'
      ? { followingId: usuario.idWhatsApp, status: 'accepted' }
      : { followerId: usuario.idWhatsApp, status: 'accepted' };
    const rows = await Follow.find(filtro).sort({ createdAt: -1 }).limit(100).lean();
    const ids = rows.map(row => type === 'followers' ? row.followerId : row.followingId);
    const pessoas = ids.length
      ? await Usuario.find({ idWhatsApp: { $in: ids } }).select('idWhatsApp uid username displayName nome').lean()
      : [];
    const pessoasMap = new Map(pessoas.map(pessoa => [pessoa.idWhatsApp, pessoa]));
    const connections = ids.map(id => {
      const pessoa = pessoasMap.get(id);
      return (pessoa?.username || pessoa?.uid) ? {
        username: pessoa.username || null,
        profileId: pessoa.uid || null,
        name: nomeExibicaoSeguro(pessoa, pessoa.idWhatsApp),
      } : null;
    }).filter(Boolean);
    return res.json({ connections, total: connections.length });
  } catch (err) {
    console.error('[API] GET /user/profile/:username/connections:', err);
    return res.status(500).json({ error: 'Não foi possível carregar as conexões.' });
  }
});

// GET /api/user/social/me — own social counters and privacy.
router.get('/user/social/me', auth, accountAuth, async (req, res) => {
  try {
    const idWhatsApp = req.user.idWhatsApp;
    const usuario = await Usuario.findOne({ idWhatsApp }).select('profilePrivate').lean();
    if (!usuario) return res.status(404).json({ error: 'Usuário não encontrado.' });
    const [followersCount, followingCount, pendingCount] = await Promise.all([
      Follow.countDocuments({ followingId: idWhatsApp, status: 'accepted' }),
      Follow.countDocuments({ followerId: idWhatsApp, status: 'accepted' }),
      Follow.countDocuments({ followingId: idWhatsApp, status: 'pending' }),
    ]);
    return res.json({
      profilePrivate: usuario.profilePrivate === true,
      followersCount, followingCount, pendingCount,
    });
  } catch (err) {
    console.error('[API] GET /user/social/me:', err);
    return res.status(500).json({ error: 'Não foi possível carregar suas informações sociais.' });
  }
});

// GET /api/user/social/me/connections — connection lists for the authenticated owner.
router.get('/user/social/me/connections', auth, accountAuth, async (req, res) => {
  try {
    const type = String(req.query.type || '').toLowerCase();
    if (!['followers', 'following'].includes(type)) {
      return res.status(400).json({ error: 'Tipo de conexão inválido.' });
    }
    const idWhatsApp = req.user.idWhatsApp;
    const filtro = type === 'followers'
      ? { followingId: idWhatsApp, status: 'accepted' }
      : { followerId: idWhatsApp, status: 'accepted' };
    const rows = await Follow.find(filtro).sort({ createdAt: -1 }).limit(100).lean();
    const ids = rows.map(row => type === 'followers' ? row.followerId : row.followingId);
    const pessoas = ids.length
      ? await Usuario.find({ idWhatsApp: { $in: ids } }).select('idWhatsApp uid username displayName nome').lean()
      : [];
    const pessoasMap = new Map(pessoas.map(pessoa => [pessoa.idWhatsApp, pessoa]));
    const connections = ids.map(id => {
      const pessoa = pessoasMap.get(id);
      return (pessoa?.username || pessoa?.uid) ? {
        username: pessoa.username || null,
        profileId: pessoa.uid || null,
        name: nomeExibicaoSeguro(pessoa, pessoa.idWhatsApp),
      } : null;
    }).filter(Boolean);
    return res.json({ connections, total: connections.length });
  } catch (err) {
    console.error('[API] GET /user/social/me/connections:', err);
    return res.status(500).json({ error: 'Não foi possível carregar suas conexões.' });
  }
});

// PATCH /api/user/profile-privacy — switch between public and private.
router.patch('/user/profile-privacy', auth, accountAuth, async (req, res) => {
  if (typeof req.body?.profilePrivate !== 'boolean') {
    return res.status(400).json({ error: 'profilePrivate deve ser true ou false.' });
  }
  try {
    const atualizado = await Usuario.findOneAndUpdate(
      { idWhatsApp: req.user.idWhatsApp },
      { $set: { profilePrivate: req.body.profilePrivate } },
      { returnDocument: 'after', runValidators: true },
    ).select('profilePrivate').lean();
    if (!atualizado) return res.status(404).json({ error: 'Usuário não encontrado.' });
    return res.json({ profilePrivate: atualizado.profilePrivate === true });
  } catch (err) {
    console.error('[API] PATCH /user/profile-privacy:', err);
    return res.status(500).json({ error: 'Não foi possível salvar a privacidade do perfil.' });
  }
});

// POST /api/user/follow/:username — follow public accounts or request private access.
router.post('/user/follow/:username', auth, accountAuth, async (req, res) => {
  try {
    const username = String(req.params.username || '').trim().toLowerCase();
    const target = await findSocialProfile(username, 'idWhatsApp uid profilePrivate username');
    if (!target) return res.status(404).json({ error: 'Perfil não encontrado.' });
    if (target.idWhatsApp === req.user.idWhatsApp) {
      return res.status(400).json({ error: 'Você não pode seguir sua própria conta.' });
    }
    const [blockByViewer, blockByTarget] = await Promise.all([
      UserBlock.findOne({ blockerId: req.user.idWhatsApp, blockedId: target.idWhatsApp }).select('_id').lean(),
      UserBlock.findOne({ blockerId: target.idWhatsApp, blockedId: req.user.idWhatsApp }).select('_id').lean(),
    ]);
    if (blockByViewer || blockByTarget) {
      return res.status(403).json({ error: 'Não é possível seguir este perfil.' });
    }
    const filtro = { followerId: req.user.idWhatsApp, followingId: target.idWhatsApp };
    const existing = await Follow.findOne(filtro).select('status').lean();
    if (existing?.status === 'accepted') return res.json({ status: 'following' });
    const previousStatus = existing?.status || null;
    const status = target.profilePrivate === true ? 'pending' : 'accepted';
    try {
      await Follow.findOneAndUpdate(
        filtro,
        { $set: { status }, $setOnInsert: filtro },
        { upsert: true, returnDocument: 'after', runValidators: true, setDefaultsOnInsert: true },
      );
    } catch (error) {
      if (error?.code !== 11000) throw error;
      const current = await Follow.findOne(filtro).select('status').lean();
      if (current?.status !== 'accepted' && status === 'accepted') {
        await Follow.updateOne(filtro, { $set: { status: 'accepted' } });
      }
    }
    if (previousStatus !== status) {
      await registrarNotificacao(target.idWhatsApp, req.user.idWhatsApp, status === 'pending' ? 'follow_request' : 'new_follower');
    }
    return res.json({ status: status === 'pending' ? 'pending' : 'following' });
  } catch (err) {
    console.error('[API] POST /user/follow/:username:', err);
    return res.status(500).json({ error: 'Não foi possível concluir esta ação.' });
  }
});

// DELETE /api/user/follow/:username — unfollow or cancel a pending request.
router.delete('/user/follow/:username', auth, accountAuth, async (req, res) => {
  try {
    const target = await findSocialProfile(req.params.username, 'idWhatsApp uid');
    if (!target) return res.status(404).json({ error: 'Perfil não encontrado.' });
    await Follow.deleteOne({ followerId: req.user.idWhatsApp, followingId: target.idWhatsApp });
    return res.json({ status: 'none' });
  } catch (err) {
    console.error('[API] DELETE /user/follow/:username:', err);
    return res.status(500).json({ error: 'Não foi possível remover esta conexão.' });
  }
});

// POST /api/user/block/:username — block an account and remove the follow relationship in both directions.
router.post('/user/block/:username', auth, accountAuth, async (req, res) => {
  try {
    const target = await findSocialProfile(req.params.username, 'idWhatsApp uid');
    if (!target) return res.status(404).json({ error: 'Perfil não encontrado.' });
    const blockerId = req.user.idWhatsApp;
    if (target.idWhatsApp === blockerId) {
      return res.status(400).json({ error: 'Você não pode bloquear sua própria conta.' });
    }
    const filter = { blockerId, blockedId: target.idWhatsApp };
    await UserBlock.findOneAndUpdate(
      filter,
      { $setOnInsert: filter },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
    );
    await Promise.all([
      Follow.deleteOne({ followerId: blockerId, followingId: target.idWhatsApp }),
      Follow.deleteOne({ followerId: target.idWhatsApp, followingId: blockerId }),
    ]);
    return res.json({ status: 'blocked' });
  } catch (err) {
    console.error('[API] POST /user/block/:username:', err);
    return res.status(500).json({ error: 'Não foi possível bloquear este perfil.' });
  }
});

// DELETE /api/user/block/:username — remove a block created by the authenticated account.
router.delete('/user/block/:username', auth, accountAuth, async (req, res) => {
  try {
    const target = await findSocialProfile(req.params.username, 'idWhatsApp uid');
    if (!target) return res.status(404).json({ error: 'Perfil não encontrado.' });
    const result = await UserBlock.deleteOne({
      blockerId: req.user.idWhatsApp,
      blockedId: target.idWhatsApp,
    });
    return res.json({ status: result.deletedCount ? 'unblocked' : 'none' });
  } catch (err) {
    console.error('[API] DELETE /user/block/:username:', err);
    return res.status(500).json({ error: 'Não foi possível desbloquear este perfil.' });
  }
});

// POST /api/user/report/:username — persist a moderation report without revealing reporter identity.
router.post('/user/report/:username', auth, accountAuth, async (req, res) => {
  try {
    const target = await findSocialProfile(req.params.username, 'idWhatsApp uid');
    if (!target) return res.status(404).json({ error: 'Perfil não encontrado.' });
    if (target.idWhatsApp === req.user.idWhatsApp) {
      return res.status(400).json({ error: 'Você não pode denunciar sua própria conta.' });
    }
    const reason = String(req.body?.reason || '').trim().toLowerCase();
    const allowedReasons = ['spam', 'harassment', 'impersonation', 'inappropriate', 'scam', 'other'];
    if (!allowedReasons.includes(reason)) {
      return res.status(400).json({ error: 'Selecione um motivo válido para a denúncia.' });
    }
    const details = typeof req.body?.details === 'string' ? req.body.details.trim() : '';
    if (details.length > 1000) {
      return res.status(400).json({ error: 'A descrição deve ter no máximo 1000 caracteres.' });
    }
    await SocialReport.create({
      reporterId: req.user.idWhatsApp,
      reportedId: target.idWhatsApp,
      reason,
      details,
      status: 'pending',
    });
    return res.status(201).json({ status: 'received' });
  } catch (err) {
    console.error('[API] POST /user/report/:username:', err);
    return res.status(500).json({ error: 'Não foi possível enviar a denúncia.' });
  }
});

// GET /api/user/notes/feed — active Notes from accounts followed by the signed-in user.
router.get('/user/notes/feed', auth, accountAuth, async (req, res) => {
  try {
    const viewerId = req.user.idWhatsApp;
    const now = new Date();
    const following = await Follow.find({ followerId: viewerId, status: 'accepted' })
      .select('followingId').limit(150).lean();
    const followingIds = [...new Set(following.map(row => row.followingId).filter(Boolean))];
    const candidateIds = [viewerId, ...followingIds];
    const [followedRows, mentionedRows] = await Promise.all([
      Note.find({ ownerId: { $in: candidateIds }, expiresAt: { $gt: now } })
        .sort({ createdAt: -1 }).limit(100).lean(),
      Note.find({ mentionedUserIds: viewerId, expiresAt: { $gt: now } })
        .sort({ createdAt: -1 }).limit(100).lean(),
    ]);
    const rowsById = new Map();
    for (const note of [...followedRows, ...mentionedRows]) rowsById.set(String(note._id), note);
    const rows = [...rowsById.values()];

    const visible = [];
    for (const note of rows) {
      const isMine = note.ownerId === viewerId;
      const isMentioned = Array.isArray(note.mentionedUserIds)
        && note.mentionedUserIds.includes(viewerId);
      if (!isMine && !followingIds.includes(note.ownerId) && !isMentioned) continue;
      if (!isMine) {
        const [blockedByViewer, blockedByOwner] = await Promise.all([
          UserBlock.findOne({ blockerId: viewerId, blockedId: note.ownerId }).select('_id').lean(),
          UserBlock.findOne({ blockerId: note.ownerId, blockedId: viewerId }).select('_id').lean(),
        ]);
        if (blockedByViewer || blockedByOwner) continue;
      }
      visible.push(note);
    }

    const ownerIds = [...new Set(visible.map(note => note.ownerId))];
    const mentionedIds = [...new Set(visible.flatMap(note => Array.isArray(note.mentionedUserIds) ? note.mentionedUserIds : []))];
    // A conta autenticada também precisa ser enviada para o cartão "Sua nota",
    // mesmo antes de publicar a primeira Nota.
    const peopleIds = [...new Set([viewerId, ...ownerIds, ...mentionedIds])];
    const people = peopleIds.length
      ? await Usuario.find({ idWhatsApp: { $in: peopleIds } })
        .select('idWhatsApp uid username displayName nome updatedAt').lean()
      : [];
    const peopleById = new Map(people.map(person => [person.idWhatsApp, person]));
    const noteIds = visible.map(note => String(note._id));
    const likesRows = noteIds.length
      ? await NoteLike.find({ noteId: { $in: noteIds }, expiresAt: { $gt: now } }).sort({ createdAt: 1 }).lean()
      : [];
    const likerIds = [...new Set(likesRows.map(like => like.userId).filter(Boolean))];
    const likers = likerIds.length
      ? await Usuario.find({ idWhatsApp: { $in: likerIds } }).select('idWhatsApp uid username displayName nome').lean()
      : [];
    const likersById = new Map(likers.map(person => [person.idWhatsApp, person]));
    const likesByNote = new Map();
    for (const like of likesRows) {
      if (!likesByNote.has(like.noteId)) likesByNote.set(like.noteId, []);
      const person = likersById.get(like.userId);
      if (person) likesByNote.get(like.noteId).push({
        username: person.username || null,
        profileId: person.uid || null,
        name: nomeExibicaoSeguro(person, person.idWhatsApp),
      });
    }
    const notes = visible.map(note => {
      const owner = peopleById.get(note.ownerId);
      return {
        id: String(note._id),
        text: note.text,
        visibility: 'followers',
        mentioned: (Array.isArray(note.mentionedUserIds) ? note.mentionedUserIds : [])
          .map(id => peopleById.get(id))
          .filter(person => person?.uid && person?.username)
          .map(person => ({ profileId: person.uid, username: person.username, name: nomeExibicaoSeguro(person, person.idWhatsApp) })),
        createdAt: note.createdAt || null,
        expiresAt: note.expiresAt,
        isMine: note.ownerId === viewerId,
        username: owner?.username || null,
        profileId: owner?.uid || null,
        avatarVersion: owner?.updatedAt ? new Date(owner.updatedAt).getTime() : null,
        name: owner ? nomeExibicaoSeguro(owner, owner.idWhatsApp) : 'Participante',
        likes: likesByNote.get(String(note._id)) || [],
        likesCount: (likesByNote.get(String(note._id)) || []).length,
        likedByMe: (likesRows.some(like => like.noteId === String(note._id) && like.userId === viewerId)),
      };
    }).sort((a, b) => Number(b.isMine) - Number(a.isMine) || new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
    const viewer = peopleById.get(viewerId);
    return res.json({
      notes,
      viewer: {
        profileId: viewer?.uid || null,
        avatarVersion: viewer?.updatedAt ? new Date(viewer.updatedAt).getTime() : null,
      },
    });
  } catch (err) {
    console.error('[API] GET /user/notes/feed:', err);
    return res.status(500).json({ error: 'Não foi possível carregar as Notas.' });
  }
});

// POST /api/user/notes — create or replace the authenticated account's 24-hour Note.
router.post('/user/notes', auth, accountAuth, async (req, res) => {
  try {
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    const requestedMentions = req.body?.mentions === undefined ? [] : req.body.mentions;
    if (!text || Array.from(text).length > 60 || /[\r\n\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)) {
      return res.status(400).json({ error: 'A Nota deve ter de 1 a 60 caracteres em uma única linha.' });
    }
    if (!Array.isArray(requestedMentions) || requestedMentions.length > 5
        || requestedMentions.some(id => typeof id !== 'string' || !/^[a-f0-9]{24}$/i.test(id))) {
      return res.status(400).json({ error: 'Marque até cinco perfis válidos na Nota.' });
    }

    const ownerId = req.user.idWhatsApp;
    const profileIds = [...new Set(requestedMentions.map(id => id.toLowerCase()))];
    const mentionedPeople = await Promise.all(profileIds.map(profileId => Usuario.findOne({ uid: profileId })
      .select('idWhatsApp uid username displayName nome').lean()));
    if (mentionedPeople.some(person => !person?.idWhatsApp || !person?.uid || !person?.username)) {
      return res.status(400).json({ error: 'Um dos perfis marcados não está mais disponível.' });
    }
    const mentionsMissingFromText = mentionedPeople.some(person => (
      !new RegExp('(^|\\s)@' + person.username + '(?=$|[\\s.,!?;:])', 'i').test(text)
    ));
    if (mentionsMissingFromText) {
      return res.status(400).json({ error: 'Inclua o @nome de usuário de cada perfil marcado no texto da Nota.' });
    }
    if (mentionedPeople.some(person => person.idWhatsApp === ownerId)) {
      return res.status(400).json({ error: 'Você não precisa marcar seu próprio perfil na Nota.' });
    }
    const blockedPairs = await Promise.all(mentionedPeople.map(person => Promise.all([
      UserBlock.findOne({ blockerId: ownerId, blockedId: person.idWhatsApp }).select('_id').lean(),
      UserBlock.findOne({ blockerId: person.idWhatsApp, blockedId: ownerId }).select('_id').lean(),
    ])));
    if (blockedPairs.some(([byOwner, byMentioned]) => byOwner || byMentioned)) {
      return res.status(403).json({ error: 'Remova marcações de perfis bloqueados para publicar a Nota.' });
    }

    const previous = await Note.findOne({ ownerId }).select('mentionedUserIds').lean();
    const previousMentions = new Set(previous?.mentionedUserIds || []);
    const mentionedUserIds = mentionedPeople.map(person => person.idWhatsApp);
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const note = await Note.findOneAndUpdate(
      { ownerId },
      { $set: { text, visibility: 'followers', mentionedUserIds, expiresAt }, $setOnInsert: { ownerId } },
      { upsert: true, returnDocument: 'after', runValidators: true, setDefaultsOnInsert: true },
    );

    const newlyMentioned = mentionedPeople.filter(person => !previousMentions.has(person.idWhatsApp));
    await Promise.all(newlyMentioned.map(async person => {
      try {
        await Notification.create({
          recipientId: person.idWhatsApp,
          actorId: ownerId,
          type: 'note_mention',
          resourceId: String(note._id),
          dedupeKey: 'note_mention:' + String(note._id) + ':' + person.uid + ':' + new Date(note.updatedAt || Date.now()).getTime(),
        });
      } catch (error) {
        if (error?.code !== 11000) console.error('[API] Falha ao notificar marcação em Nota:', error?.message || error);
      }
    }));

    return res.status(201).json({
      note: { id: String(note._id), text: note.text, visibility: 'followers', expiresAt: note.expiresAt },
      mentions: newlyMentioned.length,
    });
  } catch (err) {
    console.error('[API] POST /user/notes:', err);
    return res.status(500).json({ error: 'Não foi possível publicar sua Nota.' });
  }
});

// DELETE /api/user/notes/me — remove the Note owned by the authenticated account.
router.delete('/user/notes/me', auth, accountAuth, async (req, res) => {
  try {
    await Note.deleteOne({ ownerId: req.user.idWhatsApp });
    return res.json({ status: 'deleted' });
  } catch (err) {
    console.error('[API] DELETE /user/notes/me:', err);
    return res.status(500).json({ error: 'Não foi possível apagar sua Nota.' });
  }
});

// POST /api/user/notes/:noteId/likes — toggle a like on a Note the account can see.
router.post('/user/notes/:noteId/likes', auth, accountAuth, async (req, res) => {
  try {
    const noteId = String(req.params.noteId || '');
    if (!/^[a-f0-9]{24}$/i.test(noteId)) return res.status(400).json({ error: 'Nota inválida.' });
    const note = await Note.findOne({ _id: noteId, expiresAt: { $gt: new Date() } }).lean();
    if (!note) return res.status(404).json({ error: 'Esta Nota não está mais disponível.' });

    const userId = req.user.idWhatsApp;
    if (note.ownerId === userId) {
      return res.status(400).json({ error: 'Você não pode curtir sua própria Nota.' });
    }
    const [followsOwner, blockedByUser, blockedByOwner] = await Promise.all([
      Follow.findOne({ followerId: userId, followingId: note.ownerId, status: 'accepted' }).select('_id').lean(),
      UserBlock.findOne({ blockerId: userId, blockedId: note.ownerId }).select('_id').lean(),
      UserBlock.findOne({ blockerId: note.ownerId, blockedId: userId }).select('_id').lean(),
    ]);
    const isMentioned = Array.isArray(note.mentionedUserIds) && note.mentionedUserIds.includes(userId);
    if ((!followsOwner && !isMentioned) || blockedByUser || blockedByOwner) {
      return res.status(403).json({ error: 'Você não pode curtir esta Nota.' });
    }

    const filter = { noteId, userId };
    const existing = await NoteLike.findOne(filter).select('_id').lean();
    let liked;
    if (existing) {
      await NoteLike.deleteOne(filter);
      liked = false;
    } else {
      try {
        await NoteLike.create({
          noteId,
          noteOwnerId: note.ownerId,
          userId,
          expiresAt: note.expiresAt,
        });
        liked = true;
      } catch (error) {
        if (error?.code !== 11000) throw error;
        liked = true;
      }
    }
    const likesCount = await NoteLike.countDocuments({
      noteId,
      expiresAt: { $gt: new Date() },
    });
    return res.json({ liked, likesCount });
  } catch (err) {
    console.error('[API] POST /user/notes/:noteId/likes:', err);
    return res.status(500).json({ error: 'Não foi possível atualizar a curtida.' });
  }
});

// POST /api/user/notes/:noteId/replies — send a private reply to a visible, active Note.
router.post('/user/notes/:noteId/replies', auth, accountAuth, async (req, res) => {
  try {
    const noteId = String(req.params.noteId || '');
    if (!/^[a-f0-9]{24}$/i.test(noteId)) return res.status(400).json({ error: 'Nota inválida.' });
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!text || Array.from(text).length > 250 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)) {
      return res.status(400).json({ error: 'A resposta deve ter de 1 a 250 caracteres.' });
    }
    const note = await Note.findOne({ _id: noteId, expiresAt: { $gt: new Date() } }).lean();
    if (!note) return res.status(404).json({ error: 'Esta Nota não está mais disponível.' });
    const senderId = req.user.idWhatsApp;
    if (note.ownerId === senderId) return res.status(400).json({ error: 'Você não pode responder à sua própria Nota.' });

    const [followsOwner, blockedBySender, blockedByOwner] = await Promise.all([
      Follow.findOne({ followerId: senderId, followingId: note.ownerId, status: 'accepted' }).select('_id').lean(),
      UserBlock.findOne({ blockerId: senderId, blockedId: note.ownerId }).select('_id').lean(),
      UserBlock.findOne({ blockerId: note.ownerId, blockedId: senderId }).select('_id').lean(),
    ]);
    const isMentioned = Array.isArray(note.mentionedUserIds) && note.mentionedUserIds.includes(senderId);
    if ((!followsOwner && !isMentioned) || blockedBySender || blockedByOwner) {
      return res.status(403).json({ error: 'Você não pode responder a esta Nota.' });
    }
    const reply = await NoteReply.create({
      noteId,
      noteOwnerId: note.ownerId,
      senderId,
      text,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    });
    await Notification.create({ recipientId: note.ownerId, actorId: senderId, type: 'note_reply' });
    return res.status(201).json({ status: 'sent', replyId: String(reply._id) });
  } catch (err) {
    console.error('[API] POST /user/notes/:noteId/replies:', err);
    return res.status(500).json({ error: 'Não foi possível enviar sua resposta.' });
  }
});

// GET /api/user/notes/replies — private replies received by the signed-in account.
router.get('/user/notes/replies', auth, accountAuth, async (req, res) => {
  try {
    const rows = await NoteReply.find({
      noteOwnerId: req.user.idWhatsApp,
      expiresAt: { $gt: new Date() },
    }).sort({ createdAt: -1 }).limit(50).lean();
    const senderIds = [...new Set(rows.map(row => row.senderId).filter(Boolean))];
    const people = senderIds.length
      ? await Usuario.find({ idWhatsApp: { $in: senderIds } }).select('idWhatsApp uid username displayName nome').lean()
      : [];
    const peopleById = new Map(people.map(person => [person.idWhatsApp, person]));
    const replies = rows.map(row => {
      const sender = peopleById.get(row.senderId);
      return {
        id: String(row._id),
        text: row.text,
        createdAt: row.createdAt || null,
        username: sender?.username || null,
        profileId: sender?.uid || null,
        name: sender ? nomeExibicaoSeguro(sender, sender.idWhatsApp) : 'Participante',
      };
    });
    return res.json({ replies, total: replies.length });
  } catch (err) {
    console.error('[API] GET /user/notes/replies:', err);
    return res.status(500).json({ error: 'Não foi possível carregar as respostas às suas Notas.' });
  }
});

// GET /api/user/follow-requests — pending requests received by the authenticated owner.
router.get('/user/follow-requests', auth, accountAuth, async (req, res) => {
  try {
    const rows = await Follow.find({ followingId: req.user.idWhatsApp, status: 'pending' })
      .sort({ createdAt: -1 }).limit(100).lean();
    const ids = rows.map(row => row.followerId);
    const pessoas = ids.length
      ? await Usuario.find({ idWhatsApp: { $in: ids } }).select('idWhatsApp uid username displayName nome').lean()
      : [];
    const pessoasMap = new Map(pessoas.map(pessoa => [pessoa.idWhatsApp, pessoa]));
    const requests = ids.map(id => {
      const pessoa = pessoasMap.get(id);
      return (pessoa?.username || pessoa?.uid) ? {
        username: pessoa.username || null,
        profileId: pessoa.uid || null,
        name: nomeExibicaoSeguro(pessoa, pessoa.idWhatsApp),
      } : null;
    }).filter(Boolean);
    return res.json({ requests });
  } catch (err) {
    console.error('[API] GET /user/follow-requests:', err);
    return res.status(500).json({ error: 'Não foi possível carregar as solicitações.' });
  }
});

// PATCH /api/user/follow-requests/:username — accept or reject a pending request.
router.patch('/user/follow-requests/:username', auth, accountAuth, async (req, res) => {
  const action = String(req.body?.action || '').toLowerCase();
  if (!['accept', 'reject'].includes(action)) {
    return res.status(400).json({ error: 'Ação inválida.' });
  }
  try {
    const pessoa = await findSocialProfile(req.params.username, 'idWhatsApp uid');
    if (!pessoa) return res.status(404).json({ error: 'Solicitação não encontrada.' });
    const filtro = {
      followerId: pessoa.idWhatsApp,
      followingId: req.user.idWhatsApp,
      status: 'pending',
    };
    if (action === 'accept') {
      const atualizado = await Follow.findOneAndUpdate(
        filtro, { $set: { status: 'accepted' } }, { returnDocument: 'after' },
      ).lean();
      if (!atualizado) return res.status(404).json({ error: 'Solicitação não encontrada.' });
      await registrarNotificacao(req.user.idWhatsApp, pessoa.idWhatsApp, 'new_follower');
      await registrarNotificacao(pessoa.idWhatsApp, req.user.idWhatsApp, 'follow_accepted');
    } else {
      const removido = await Follow.deleteOne(filtro);
      if (!removido.deletedCount) return res.status(404).json({ error: 'Solicitação não encontrada.' });
      await registrarNotificacao(pessoa.idWhatsApp, req.user.idWhatsApp, 'follow_rejected');
    }
    return res.json({ status: action === 'accept' ? 'accepted' : 'rejected' });
  } catch (err) {
    console.error('[API] PATCH /user/follow-requests/:username:', err);
    return res.status(500).json({ error: 'Não foi possível atualizar a solicitação.' });
  }
});

// GET /api/user/notifications â€” private notification inbox for the signed-in account.
router.get('/user/notifications', auth, accountAuth, async (req, res) => {
  try {
    const recipientId = req.user.idWhatsApp;
    const [rows, unreadCount] = await Promise.all([
      Notification.find({ recipientId }).sort({ createdAt: -1 }).limit(60).lean(),
      Notification.countDocuments({ recipientId, readAt: null }),
    ]);
    const actorIds = [...new Set(rows.map(row => row.actorId).filter(Boolean))];
    const actors = actorIds.length
      ? await Usuario.find({ idWhatsApp: { $in: actorIds } })
        .select('idWhatsApp uid username displayName nome').lean()
      : [];
    const actorsById = new Map(actors.map(actor => [actor.idWhatsApp, actor]));
    const definitions = {
      follow_request: {
        title: 'Novo pedido para seguir voc\u00ea',
        message: name => name + ' quer acompanhar seu perfil.',
        action: 'requests',
      },
      new_follower: {
        title: 'Novo seguidor',
        message: name => name + ' come\u00e7ou a seguir voc\u00ea.',
        action: 'profile',
      },
      follow_accepted: {
        title: 'Pedido aceito',
        message: name => name + ' aceitou sua solicita\u00e7\u00e3o. Agora voc\u00ea pode acompanhar o perfil.',
        action: 'profile',
      },
      follow_rejected: {
        title: 'Solicita\u00e7\u00e3o n\u00e3o aprovada',
        message: name => name + ' n\u00e3o aprovou sua solicita\u00e7\u00e3o para seguir o perfil.',
        action: 'profile',
      },
      ppp_match: {
        title: 'Novo Match no PPP',
        message: name => name + ' correspondeu ao seu interesse. VocÃªs tÃªm um novo Match na rede PPP.',
        action: 'profile',
      },
      note_reply: {
        title: 'Nova resposta à sua Nota',
        message: name => name + ' respondeu à sua Nota.',
        action: 'notes',
      },
      note_mention: {
        title: 'Você foi marcado em uma Nota',
        message: name => name + ' marcou você em uma Nota.',
        action: 'note_mention',
      },
      ppp_interest: {
        title: 'Novo interesse no PPP',
        message: () => 'AlguÃ©m demonstrou interesse no seu perfil. A identidade sÃ³ Ã© revelada quando o interesse Ã© recÃ­proco e vira Match.',
        action: 'none',
      },    };
    const notifications = rows.map(row => {
      const actor = actorsById.get(row.actorId);
      const definition = definitions[row.type] || {
        title: 'Atualiza\u00e7\u00e3o social',
        message: name => 'Voc\u00ea recebeu uma atualiza\u00e7\u00e3o de ' + name + '.',
        action: 'profile',
      };
      const actorName = actor ? nomeExibicaoSeguro(actor, actor.idWhatsApp) : 'Algu\u00e9m';
      return {
        id: String(row._id || row.id || ''),
        type: row.type,
        title: definition.title,
        message: definition.message(actorName),
        action: definition.action,
        resourceId: row.resourceId || null,
        actor: actor ? {
          name: actorName,
          username: actor.username || null,
          profileId: actor.uid || null,
        } : null,
        read: Boolean(row.readAt),
        createdAt: row.createdAt || null,
      };
    });
    return res.json({ notifications, unreadCount });
  } catch (err) {
    console.error('[API] GET /user/notifications:', err);
    return res.status(500).json({ error: 'Nao foi possivel carregar suas notificacoes.' });
  }
});

// PATCH /api/user/notifications/read â€” mark all notifications as read.
router.patch('/user/notifications/read', auth, accountAuth, async (req, res) => {
  try {
    const result = await Notification.updateMany(
      { recipientId: req.user.idWhatsApp, readAt: null },
      { $set: { readAt: new Date() } },
    );
    return res.json({ updated: Number(result.modifiedCount || 0), unreadCount: 0 });
  } catch (err) {
    console.error('[API] PATCH /user/notifications/read:', err);
    return res.status(500).json({ error: 'Nao foi possivel atualizar suas notificacoes.' });
  }
});
// GET /api/user/grupos
router.get('/user/grupos', auth, async (req, res) => {
  try {
    const idWhatsApp = req.user.idWhatsApp;
    let carteiras = await CarteiraGrupo
      .find({ idWhatsApp })
      .sort({ xp: -1 })
      .lean();

    if (!carteiras.length) {
      const identidades = await resolverIdentidadesUsuario(idWhatsApp);
      const outrasIdentidades = identidades.filter(id => id !== idWhatsApp);
      if (outrasIdentidades.length) {
        carteiras = await CarteiraGrupo
          .find({ idWhatsApp: { $in: outrasIdentidades } })
          .sort({ xp: -1 })
          .lean();
      }
    }

    // Filtra apenas carteiras de grupos válidos (@g.us)
    carteiras = carteiras.filter(c => c.idGrupo && typeof c.idGrupo === 'string' && c.idGrupo.endsWith('@g.us'));

    // Busca nomes reais dos grupos a partir de qualquer carteira que tenha o campo
    const jidsGruposUser = carteiras.map(c => c.idGrupo);
    const nomesGruposMap = {};
    if (jidsGruposUser.length) {
      const docsNomes = await CarteiraGrupo.aggregate([
        { $match: { idGrupo: { $in: jidsGruposUser } } },
        { $group: {
          _id:        '$idGrupo',
          nomeCustom: { $max: '$nomeCustom' },
          nomeGrupo:  { $max: '$nomeGrupo' },
        }},
      ]);
      for (const d of docsNomes) nomesGruposMap[d._id] = nomeGrupo(d, d._id);
    }

    const contratosClt = jidsGruposUser.length
      ? await ContratoTrabalho.find({
        idGrupo: { $in: jidsGruposUser },
        funcionarioAliases: { $in: (await resolverIdentidadesUsuario(idWhatsApp)) },
        status: 'ativo',
      }).select('idGrupo cargo empresaNome').lean()
      : [];
    const empregoCltPorGrupo = new Map(contratosClt.map(contrato => [
      contrato.idGrupo,
      contrato.cargo + ' — ' + contrato.empresaNome,
    ]));

    const grupos = carteiras.map(c => ({
      jid:          c.idGrupo,
      nome:         nomesGruposMap[c.idGrupo] || nomeGrupoFallback(c.idGrupo),
      xp:           c.xp           ?? 0,
      level:        c.level        ?? 1,
      gold:         c.gold         ?? 0,
      mensagens:    c.mensagens    ?? 0,
      empregoAtual: empregoCltPorGrupo.get(c.idGrupo) || c.empregoAtual || null,
      varaEquipada: c.varaEquipada ?? null,
      statsPesca:   c.statsPesca   ?? null,
    }));

    return res.json({ grupos });
  } catch (err) {
    console.error('[API] GET /user/grupos:', err);
    return res.status(500).json({ error: 'Erro interno.' });
  }
});

// ══════════════════════════════════════════════════════════════════════════════
// ROTAS ADMIN — login individual por email/senha e permissão persistida no usuário.
// ══════════════════════════════════════════════════════════════════════════════

router.post('/admin/login', rateLimitAdminLoginIdentificador, async (req, res) => {
  try {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = req.body?.password;
    if (!email || email.length > 254 || typeof password !== 'string' || !password || password.length > 128) {
      return res.status(400).json({ error: 'Email e senha são obrigatórios.' });
    }

    const conta = await Usuario.findOne({ email }).lean();
    const hash = conta?.passwordHash || DUMMY_PASSWORD_HASH;
    const senhaCorreta = await bcrypt.compare(password, hash);
    if (!conta || !conta.passwordHash || !senhaCorreta || conta.banido) {
      return res.status(401).json({ error: 'Email ou senha incorretos, ou conta sem permissão administrativa.' });
    }

    let tokenVersion = Number(conta.tokenVersion || 0);
    let role = conta.role || 'user';
    const telefoneConta = String(conta.telefone || conta.idWhatsApp || '').replace(/\D/g, '');
    const bootstrapCorresponde = ADMIN_BOOTSTRAP_EMAIL
      && ADMIN_BOOTSTRAP_PHONE
      && email === ADMIN_BOOTSTRAP_EMAIL
      && telefoneConta === ADMIN_BOOTSTRAP_PHONE;

    if (role !== 'admin' && bootstrapCorresponde) {
      const promovida = await Usuario.findOneAndUpdate(
        { idWhatsApp: conta.idWhatsApp, role: { $ne: 'admin' }, tokenVersion },
        { $set: { role: 'admin' }, $inc: { tokenVersion: 1 } },
        { returnDocument: 'after', runValidators: true },
      ).select('idWhatsApp role tokenVersion').lean();
      if (!promovida) return res.status(409).json({ error: 'Não foi possível ativar o primeiro administrador. Tente novamente.' });
      role = 'admin';
      tokenVersion = Number(promovida.tokenVersion || tokenVersion + 1);
    }

    if (role !== 'admin') {
      return res.status(403).json({ error: 'Esta conta não possui permissão administrativa.' });
    }

    const sessionId = crypto.randomUUID();
    const token = jwt.sign(
      { idWhatsApp: conta.idWhatsApp, tokenVersion, tokenType: 'admin-session', role: 'admin', sessionId },
      getJwtSecret(),
      { expiresIn: '1h' },
    );
    return res.json({ token, expiresIn: 3600 });
  } catch (err) {
    console.error('[API] POST /admin/login:', err);
    return res.status(500).json({ error: 'Não foi possível iniciar a sessão administrativa.' });
  }
});

router.get('/admin/verify', adminAuth, (req, res) => {
  return res.json({ ok: true, expiresAt: req.admin.exp * 1000 });
});

router.get('/admin/verify-contas', adminAuth, (req, res) => {
  if (!CONTAS_KEY) return res.status(503).json({ error: 'A autorização separada para Contas não está configurada no servidor.' });
  const chave = req.headers['x-contas-key'];
  if (!compararChaveSegura(chave, CONTAS_KEY)) return res.status(401).json({ error: 'Chave inválida.' });
  const token = jwt.sign(
    { tokenType: 'admin-accounts', adminSessionId: req.admin.sessionId },
    getJwtSecret(),
    { expiresIn: '15m' },
  );
  return res.json({ ok: true, token, expiresIn: 900 });
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/admin/usuarios
// ─────────────────────────────────────────────────────────────────────────────
router.get('/admin/usuarios', adminAuth, async (req, res) => {
  try {
    const todos = await Usuario
      .find({})
      .select('nome displayName username telefone idWhatsApp warnings banido')
      .lean();

    const comWarns = todos
      .map(u => ({
        nome:          nomeExibicaoSeguro(u, u.idWhatsApp),
        telefone:      telefoneExibicaoSeguro(u, u.idWhatsApp),
        idWhatsApp:    u.idWhatsApp,
        warns:         somarMap(u.warnings),
        warnsPorGrupo: mapParaObjeto(u.warnings),
        banido:        !!u.banido,
      }))
      .filter(u => u.warns > 0 || u.banido)
      .sort((a, b) => b.warns - a.warns);

    return res.json({ usuarios: comWarns });
  } catch (err) {
    console.error('[API] GET /admin/usuarios:', err);
    return res.status(500).json({ error: 'Erro interno.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/admin/usuario/:idWhatsApp
// ─────────────────────────────────────────────────────────────────────────────
router.get('/admin/usuario/:idWhatsApp', adminAuth, async (req, res) => {
  try {
    const termo = decodeURIComponent(req.params.idWhatsApp);
    const jidNorm = normalizarJidUsuario(termo);
    if (!jidNorm) return res.status(400).json({ error: 'Identificador inválido.' });
    // Dígitos de @lid jamais viram variantes @s.whatsapp.net.
    const jidsBusca = await resolveIdentityAliases([jidNorm], { includeBrazilianVariants: true });

    let carteiras = await CarteiraGrupo.find({ idWhatsApp: { $in: jidsBusca } }).sort({ xp: -1 }).lean();
    const usuario = await Usuario.findOne({ idWhatsApp: { $in: jidsBusca } }).lean();

    if (!usuario && !carteiras.length)
      return res.status(404).json({ error: 'Usuário não encontrado.' });

    // Filtra carteiras apenas de grupos válidos (@g.us)
    carteiras = carteiras.filter(c => c.idGrupo && typeof c.idGrupo === 'string' && c.idGrupo.endsWith('@g.us'));

    const xpTotal        = carteiras.reduce((s, c) => s + (c.xp        ?? 0), 0);
    const goldTotal      = carteiras.reduce((s, c) => s + (c.gold      ?? 0), 0);
    const mensagensTotal = carteiras.reduce((s, c) => s + (c.mensagens ?? 0), 0);
    const levelGlobal    = calcularLevel(xpTotal);

    // Resolve nomes dos grupos usando agregação
    const jidsGrupos = carteiras.map(c => c.idGrupo);
    const gruposDocs = jidsGrupos.length
      ? await CarteiraGrupo.aggregate([
          { $match: { idGrupo: { $in: jidsGrupos } } },
          { $group: { _id: '$idGrupo', nomeCustom: { $max: '$nomeCustom' }, nomeGrupo: { $max: '$nomeGrupo' } } }
        ])
      : [];
    const nomesMap = Object.fromEntries(gruposDocs.map(g => [g._id, nomeGrupo(g, g._id)]));

    const contratosClt = carteiras.length
      ? await ContratoTrabalho.find({
        idGrupo: { $in: jidsGrupos },
        funcionarioAliases: { $in: jidsBusca },
        status: 'ativo',
      }).select('idGrupo cargo empresaNome').lean()
      : [];
    const empregoCltPorGrupo = new Map(contratosClt.map(contrato => [
      contrato.idGrupo,
      contrato.cargo + ' — ' + contrato.empresaNome,
    ]));

    const grupos = carteiras.map(c => ({
      idGrupo:      c.idGrupo,
      nomeGrupo:    nomesMap[c.idGrupo] || nomeGrupoFallback(c.idGrupo),
      xp:           c.xp           ?? 0,
      level:        c.level        ?? 1,
      gold:         c.gold         ?? 0,
      mensagens:    c.mensagens    ?? 0,
      empregoAtual: empregoCltPorGrupo.get(c.idGrupo) || c.empregoAtual || null,
    }));

    const nomeAdmin     = nomeExibicaoSeguro(usuario || carteiras[0] || {}, usuario?.idWhatsApp || jidNorm);
    const telefoneAdmin = telefoneExibicaoSeguro(usuario || {}, normalizarJidComDominio(lidMap?.pn, 's.whatsapp.net') || jidNorm);

    return res.json({
      usuario: {
        idWhatsApp: usuario?.idWhatsApp || jidsBusca[0],
        nome:       nomeAdmin,
        telefone:   telefoneAdmin,
        xp:         xpTotal,
        level:      levelGlobal,
        gold:       goldTotal,
        mensagens:  mensagensTotal,
        grupos,
      }
    });
  } catch (err) {
    console.error('[API] GET /admin/usuario/:id:', err);
    return res.status(500).json({ error: 'Erro interno.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// DELETE /api/admin/warn/:idWhatsApp?grupo=xxx
// ─────────────────────────────────────────────────────────────────────────────
router.delete('/admin/warn/:idWhatsApp', adminAuth, async (req, res) => {
  try {
    const termoOriginal = decodeURIComponent(req.params.idWhatsApp);
    const { grupo }      = req.query;

    const jidsBusca = await resolverIdentidadesUsuario(termoOriginal);
    if (!jidsBusca.length) return res.status(400).json({ error: 'Identificador inválido.' });
    const jidNorm = jidsBusca[0];

    const usuarios = await Usuario.find({ idWhatsApp: { $in: jidsBusca } });
    if (!usuarios.length)
      return res.status(404).json({ error: 'Perfil não encontrado.' });

    for (const usuario of usuarios) {
      const warns = mapParaObjeto(usuario.warnings);
      if (grupo) {
        const atual = Number(warns[grupo] || 0);
        if (atual <= 1) delete warns[grupo];
        else warns[grupo] = atual - 1;
      } else {
        for (const k of Object.keys(warns)) delete warns[k];
      }
      usuario.warnings = new Map(Object.entries(warns));
      await usuario.save();
    }

    return res.json({ ok: true, warns: mapParaObjeto(usuarios[0].warnings) });
  } catch (err) {
    console.error('[API] DELETE /admin/warn/:id:', err);
    return res.status(500).json({ error: 'Erro interno.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// PATCH /api/admin/usuario/:idWhatsApp/ban
// ─────────────────────────────────────────────────────────────────────────────
router.patch('/admin/usuario/:idWhatsApp/ban', adminAuth, async (req, res) => {
  try {
    const termoOriginal = decodeURIComponent(req.params.idWhatsApp);
    const { banido }     = req.body || {};

    if (typeof banido !== 'boolean')
      return res.status(400).json({ error: '"banido" deve ser true ou false.' });

    const jidsBusca = await resolverIdentidadesUsuario(termoOriginal);
    if (!jidsBusca.length) return res.status(400).json({ error: 'Identificador inválido.' });
    const jidNorm = jidsBusca[0];

    const result = await Usuario.updateMany(
      { idWhatsApp: { $in: jidsBusca } },
      { $set: { banido } }
    );

    if (!result.matchedCount) return res.status(404).json({ error: 'Usuário não encontrado.' });

    return res.json({ ok: true, idWhatsApp: jidNorm, banido });
  } catch (err) {
    console.error('[API] PATCH /admin/usuario/ban:', err);
    return res.status(500).json({ error: 'Erro interno.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// PATCH /api/admin/usuario/:idWhatsApp/gold
// Dá ou remove gold de um usuário em um grupo específico.
// ─────────────────────────────────────────────────────────────────────────────
router.patch('/admin/usuario/:idWhatsApp/gold', adminAuth, async (req, res) => {
  try {
    const termoOriginal = decodeURIComponent(req.params.idWhatsApp);
    const idUsuario = normalizarJidUsuario(termoOriginal);
    if (!idUsuario) {
      return res.status(400).json({ error: 'Identificador inválido. Use um telefone numérico, @s.whatsapp.net ou @lid.' });
    }

    const { idGrupo, valor, operacao } = req.body || {};
    const eGlobal = !idGrupo || idGrupo === 'global';

    if (!Number.isFinite(valor) || valor < 0)
      return res.status(400).json({ error: 'valor deve ser um número não negativo.' });
    const op = (operacao || 'dar').toLowerCase();
    if (!['dar', 'remover', 'definir', 'set'].includes(op))
      return res.status(400).json({ error: 'operacao deve ser "dar", "remover" ou "definir".' });

    const jidsBusca = await resolverJidsEquivalentes(idUsuario);
    const jidNorm   = jidsBusca[0] || idUsuario;

    if (!eGlobal) {
      const carteiraAtual = await getCarteira(jidNorm, idGrupo);

      let update = {};
      if (op === 'dar') {
        update = {
          $inc: { gold: valor },
          $push: { goldHistory: { $each: [{ type: 'recebido', item: 'Ajuste Admin', amount: valor, date: new Date() }], $slice: -50 } }
        };
      } else if (op === 'remover') {
        update = {
          $inc: { gold: -valor },
          $push: { goldHistory: { $each: [{ type: 'gasto', item: 'Ajuste Admin', amount: valor, date: new Date() }], $slice: -50 } }
        };
      } else {
        update = { $set: { gold: valor } };
      }

      const resUpdate = await CarteiraGrupo.updateMany(
        { idWhatsApp: { $in: jidsBusca }, idGrupo },
        update
      );

      if (resUpdate.matchedCount === 0) {
        const primaryJid = jidsBusca[0] || jidNorm;
        await CarteiraGrupo.findOneAndUpdate(
          { idWhatsApp: primaryJid, idGrupo },
          update,
          { upsert: true, returnDocument: 'after' }
        );
      }

      let updateUsuario = {};
      if (op === 'dar') updateUsuario = { $inc: { gold: valor } };
      else if (op === 'remover') updateUsuario = { $inc: { gold: -valor } };
      else updateUsuario = { $set: { gold: valor } };
      await Usuario.updateMany({ idWhatsApp: { $in: jidsBusca } }, updateUsuario);

      const carteira = await CarteiraGrupo.findOne({ idWhatsApp: { $in: jidsBusca }, idGrupo }).lean();

      return res.json({ ok: true, idWhatsApp: jidsBusca[0], goldAtual: carteira?.gold ?? valor });
    }
  } catch (err) {
    console.error('[API] PATCH /admin/usuario/gold:', err);
    return res.status(500).json({ error: 'Erro interno.' });
  }
});

// Zera o saldo local de um usuário em todos os grupos.
router.delete('/admin/usuario/:idWhatsApp/gold/reset', adminAuth, async (req, res) => {
  try {
    const termoOriginal = decodeURIComponent(req.params.idWhatsApp);
    const jidsBusca = await resolverIdentidadesUsuario(termoOriginal);
    if (!jidsBusca.length) return res.status(400).json({ error: 'Identificador inválido.' });
    const jidNorm = jidsBusca[0];
    const [resultadoCarteira, resultadoUsuario] = await Promise.all([
      CarteiraGrupo.updateMany({ idWhatsApp: { $in: jidsBusca } }, { $set: { gold: 0 } }),
      Usuario.updateMany({ idWhatsApp: { $in: jidsBusca } }, { $set: { gold: 0 } }),
    ]);
    if (!resultadoCarteira.matchedCount && !resultadoUsuario.matchedCount) {
      return res.status(404).json({ error: 'Nenhuma carteira encontrada para esse usuário.' });
    }
    return res.json({ ok: true, gruposAtualizados: resultadoCarteira.modifiedCount });
  } catch (err) {
    console.error('[API] DELETE /admin/usuario/gold/reset:', err);
    return res.status(500).json({ error: 'Erro interno.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/admin/gold/transferir
// Transfere gold de um usuário (origem) para outro (destino) dentro do mesmo grupo.
//
// Body: { idGrupo, idOrigem, idDestino, valor }
// ─────────────────────────────────────────────────────────────────────────────
router.post('/admin/gold/transferir', adminAuth, async (req, res) => {
  try {
    const { idGrupo, idOrigem, idDestino, valor } = req.body || {};

    if (!idGrupo)
      return res.status(400).json({ error: 'idGrupo é obrigatório.' });
    if (!idOrigem || !idDestino)
      return res.status(400).json({ error: 'idOrigem e idDestino são obrigatórios.' });
    if (!Number.isFinite(valor) || valor <= 0)
      return res.status(400).json({ error: 'valor deve ser um número positivo.' });

    const [jidsOrigem, jidsDestino] = await Promise.all([
      resolverIdentidadesUsuario(idOrigem),
      resolverIdentidadesUsuario(idDestino),
    ]);
    if (!jidsOrigem.length || !jidsDestino.length) {
      return res.status(400).json({ error: 'Origem ou destino contém um identificador inválido.' });
    }

    if (jidsOrigem.some(j => jidsDestino.includes(j)))
      return res.status(400).json({ error: 'Origem e destino não podem ser o mesmo usuário.' });

    // Verifica saldo da origem
    const carteiraOrigem = await getCarteira(jidsOrigem[0], idGrupo);
    if (!carteiraOrigem)
      return res.status(404).json({ error: 'Carteira de origem não encontrada.' });
    if ((carteiraOrigem.gold || 0) < valor)
      return res.status(400).json({ error: `Saldo insuficiente. Origem tem ${carteiraOrigem.gold || 0}.` });

    const { de, para } = await transferirGold(
      jidsOrigem[0],
      jidsDestino[0],
      idGrupo,
      valor,
      'Transferência Admin',
    );

    return res.json({
      ok: true,
      goldOrigem: de.gold,
      goldDestino: para.gold,
    });
  } catch (err) {
    console.error('[API] POST /admin/gold/transferir:', err);
    return res.status(500).json({ error: 'Erro interno.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// PATCH /api/admin/grupo/:jid/config
// ─────────────────────────────────────────────────────────────────────────────
const CAMPOS_CONFIG_BOOL = ['xpAtivo', 'antiLink', 'boasVindas', 'botAtivo'];
const CAMPOS_CONFIG_DIRETOS_BOOL = [
  'antiLinkGp', 'antiPalavraAtivo', 'antiVideoAtivo', 'antiImgAtivo',
  'antiAudioAtivo', 'antiDocAtivo', 'antiContatoAtivo', 'antiStickerAtivo',
  'antiLocAtivo', 'antiCatalogoAtivo', 'antiStatusGrupoAtivo',
  'slowModeAtivo', 'antiFloodAtivo',
];
const PLANOS_ACESSO_MANUAL = ['automatico', 'vip'];
const MODOS_INTERFACE_VALIDOS = ['interativo'];
const PREFIXOS_VALIDOS = ['!', '.', '/', ','];

router.patch('/admin/grupo/:jid/config', adminAuth, async (req, res) => {
  try {
    const jid    = decodeURIComponent(req.params.jid);
    if (!jid || jid.length > 200) return res.status(400).json({ error: 'JID inválido.' });
    const campos = req.body || {};
    const chaves = Object.keys(campos);

    if (!chaves.length) return res.status(400).json({ error: 'Nenhum campo enviado.' });

    const update = {};
    const syncCampos = {};
    for (const campo of chaves) {
      if (campo === 'prefixo') {
        if (!PREFIXOS_VALIDOS.includes(campos[campo]))
          return res.status(400).json({ error: `Prefixo inválido. Use um de: ${PREFIXOS_VALIDOS.join(' ')}` });
        update['config.prefixo'] = campos[campo];
      } else if (campo === 'modoInterface') {
        if (!MODOS_INTERFACE_VALIDOS.includes(campos[campo]))
          return res.status(400).json({ error: 'O modo tradicional foi removido. Apenas o modo interativo está disponível.' });
        syncCampos.modoInterface = campos[campo];
      } else if (CAMPOS_CONFIG_BOOL.includes(campo)) {
        if (typeof campos[campo] !== 'boolean')
          return res.status(400).json({ error: `"${campo}" deve ser true ou false.` });
        update[`config.${campo}`] = campos[campo];
      } else if (CAMPOS_CONFIG_DIRETOS_BOOL.includes(campo)) {
        if (typeof campos[campo] !== 'boolean')
          return res.status(400).json({ error: `"${campo}" deve ser true ou false.` });
        syncCampos[campo] = campos[campo];
      } else if (campo === 'planoAcessoManual') {
        if (!PLANOS_ACESSO_MANUAL.includes(campos[campo]))
          return res.status(400).json({ error: 'Plano de acesso inválido.' });
        syncCampos.planoAcessoManual = campos[campo];
      } else {
        return res.status(400).json({ error: `Campo desconhecido: ${campo}` });
      }
    }

    if (Object.keys(update).length) {
      await CarteiraGrupo.updateMany({ idGrupo: jid }, { $set: update });
    }

    // GrupoConfig é a fonte oficial das preferências lidas pelo roteador do bot.
    const GrupoConfig = require('../models/GrupoConfig');
    if ('config.botAtivo'   in update) syncCampos.botAtivo   = update['config.botAtivo'];
    if ('config.antiLink'   in update) syncCampos.antiLink   = update['config.antiLink'];
    if ('config.xpAtivo'    in update) syncCampos.xpAtivo    = update['config.xpAtivo'];
    if ('config.boasVindas' in update) syncCampos.boasVindas = update['config.boasVindas'];

    if (Object.keys(syncCampos).length) {
      await GrupoConfig.findOneAndUpdate(
        { idGrupo: jid },
        { $set: syncCampos },
        { upsert: true, setDefaultsOnInsert: true, runValidators: true }
      );
      try { require('../router').invalidateGrupoConfigCache(jid); } catch {}
      if (Object.prototype.hasOwnProperty.call(syncCampos, 'planoAcessoManual')) {
        try { require('../services/tico-group-access-policy').invalidateGroupAccessCache(jid); } catch (cacheError) {
          console.warn('[API] Cache de acesso do grupo não pôde ser invalidado:', cacheError?.message || cacheError);
        }
      }
    }

    return res.json({ ok: true });
  } catch (err) {
    console.error('[API] PATCH /admin/grupo/config:', err);
    return res.status(500).json({ error: 'Erro interno.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// PATCH /api/admin/grupo/:jid/nome
// ─────────────────────────────────────────────────────────────────────────────
const MAX_NOME_GRUPO = 80;

router.patch('/admin/grupo/:jid/nome', adminAuth, async (req, res) => {
  try {
    const jid  = decodeURIComponent(req.params.jid);
    if (!jid || jid.length > 200) return res.status(400).json({ error: 'JID inválido.' });
    const nome = typeof req.body?.nome === 'string' ? req.body.nome.trim() : '';

    if (!nome) return res.status(400).json({ error: 'Nome não pode ser vazio.' });
    if (nome.length > MAX_NOME_GRUPO)
      return res.status(400).json({ error: `Nome muito longo (máx ${MAX_NOME_GRUPO} caracteres).` });

    const resultado = await CarteiraGrupo.updateMany(
      { idGrupo: jid },
      { $set: { nomeCustom: nome } }
    );

    if (!resultado.matchedCount)
      return res.status(404).json({ error: 'Nenhum registro encontrado para esse grupo.' });

    return res.json({ ok: true, jid, nome });
  } catch (err) {
    console.error('[API] PATCH /admin/grupo/nome:', err);
    return res.status(500).json({ error: 'Erro interno.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// PUT /api/admin/grupo/:jid/mensagens
// ─────────────────────────────────────────────────────────────────────────────
const MAX_MSG = 5000;

router.put('/admin/grupo/:jid/mensagens', adminAuth, async (req, res) => {
  try {
    const jid = decodeURIComponent(req.params.jid);
    if (!jid || jid.length > 200) return res.status(400).json({ error: 'JID inválido.' });
    const { boasVindas, regras } = req.body || {};

    if (boasVindas != null && typeof boasVindas !== 'string')
      return res.status(400).json({ error: 'boasVindas deve ser texto.' });
    if (regras != null && typeof regras !== 'string')
      return res.status(400).json({ error: 'regras deve ser texto.' });
    if ((boasVindas?.length || 0) > MAX_MSG || (regras?.length || 0) > MAX_MSG)
      return res.status(400).json({ error: `Máximo de ${MAX_MSG} caracteres por mensagem.` });

    // Atualiza em memória no bot (fonte real de verdade para boas-vindas)
    try {
      const grupoHandler = require('../handlers/grupo');
      if (typeof grupoHandler.setBemVindo === 'function') {
        grupoHandler.setBemVindo(jid, boasVindas || '');
      }
    } catch (e) {
      console.warn('[Admin] Não foi possível atualizar bemVindoGroups em memória:', e.message);
    }

    // Persiste no MongoDB como cache (best-effort, não bloqueia)
    CarteiraGrupo.updateMany(
      { idGrupo: jid },
      { $set: { 'mensagens.boasVindas': boasVindas ?? '', 'mensagens.regras': regras ?? '' } }
    ).catch(e => console.warn('[Admin] Erro ao persistir mensagens no MongoDB:', e.message));

    return res.json({ ok: true });
  } catch (err) {
    console.error('[API] PUT /admin/grupo/mensagens:', err);
    return res.status(500).json({ error: 'Erro interno.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/admin/grupo/:jid/gold-ranking
// Retorna o ranking de gold dos membros de um grupo específico (top 20).
// ─────────────────────────────────────────────────────────────────────────────
router.get('/admin/grupo/:jid/gold-ranking', adminAuth, async (req, res) => {
  try {
    const jid   = decodeURIComponent(req.params.jid);
    if (!jid || jid.length > 200) return res.status(400).json({ error: 'JID inválido.' });
    const limit = Math.min(parseInt(req.query.limit, 10) || 20, 50);

    const membros = await CarteiraGrupo
      .find({ idGrupo: jid, gold: { $gt: 0 } })
      .sort({ gold: -1 })
      .limit(limit)
      .lean();

    const jids = membros.map(m => m.idWhatsApp);

    // Resolve @lid → PN para buscar nomes no Usuario
    const lidMappings = await resolveIdentityMappings(jids);
    const lidParaPn = Object.fromEntries(lidMappings.map(({ lid, pn }) => [lid, pn]));
    const pnsResolvidos = Object.values(lidParaPn);

    const usuariosMap = {};
    if (jids.length) {
      const usuarios = await Usuario.find({ idWhatsApp: { $in: [...jids, ...pnsResolvidos] } })
        .select('idWhatsApp nome displayName username telefone')
        .lean();
      for (const u of usuarios) usuariosMap[u.idWhatsApp] = u;
    }

    const ranking = membros.map(m => {
      const pnResolvido = lidParaPn[m.idWhatsApp] || m.idWhatsApp;
      const u = usuariosMap[m.idWhatsApp] || usuariosMap[pnResolvido] || {};
      return {
        idWhatsApp: m.idWhatsApp,
        nome:       nomeExibicaoSeguro(u, m.idWhatsApp),
        telefone:   telefoneExibicaoSeguro(u, pnResolvido),
        gold:       m.gold ?? 0,
        xp:         m.xp   ?? 0,
        level:      m.level ?? 1,
      };
    });

    return res.json({ ranking });
  } catch (err) {
    console.error('[API] GET /admin/grupo/:jid/gold-ranking:', err);
    return res.status(500).json({ error: 'Erro interno.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// DELETE /api/admin/grupo/:jid/gold/reset
// Zera o gold de TODOS os membros de um grupo.
// ─────────────────────────────────────────────────────────────────────────────
router.delete('/admin/grupo/:jid/gold/reset', adminAuth, async (req, res) => {
  try {
    const jid = decodeURIComponent(req.params.jid);
    if (!jid || jid.length > 200) return res.status(400).json({ error: 'JID inválido.' });

    const resultado = await CarteiraGrupo.updateMany(
      { idGrupo: jid },
      { $set: { gold: 0 } }
    );

    if (!resultado.matchedCount)
      return res.status(404).json({ error: 'Nenhum membro encontrado nesse grupo.' });

    return res.json({ ok: true, membrosAtualizados: resultado.modifiedCount });
  } catch (err) {
    console.error('[API] DELETE /admin/grupo/:jid/gold/reset:', err);
    return res.status(500).json({ error: 'Erro interno.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// AUDITORIA ANTI-LINK — consulta administrativa, sem mutações.
// Os serializers devolvem apenas campos operacionais allowlisted.
// ─────────────────────────────────────────────────────────────────────────────
router.get('/admin/anti-link-audit/incidentes', adminAuth, async (req, res) => {
  res.set('Cache-Control', 'no-store, private');
  try {
    const BotLog = require('../models/BotLog');
    if (BotLog.db?.readyState !== 1) {
      return res.status(503).json({ error: 'A auditoria está temporariamente indisponível.' });
    }
    const resultado = await listarIncidentesAuditoria(BotLog, req.query || {});
    return res.json(resultado);
  } catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) {
      return res.status(400).json({ error: error.message });
    }
    console.error('[API AntiLinkAudit] GET incidentes:', error?.stack || error);
    return res.status(500).json({ error: 'Não foi possível consultar os incidentes da auditoria.' });
  }
});

router.get('/admin/anti-link-audit/incidentes/:incidenteId', adminAuth, async (req, res) => {
  res.set('Cache-Control', 'no-store, private');
  try {
    const BotLog = require('../models/BotLog');
    if (BotLog.db?.readyState !== 1) {
      return res.status(503).json({ error: 'A auditoria está temporariamente indisponível.' });
    }
    const limite = parseTimelineLimit(req.query || {});
    const cursor = parseTimelineCursor(req.query || {});
    const incidenteId = String(req.params.incidenteId || '');
    const resultado = await obterEventosAuditoria(BotLog, { incidenteId, limite, cursor });
    if (!resultado.total) {
      return res.status(404).json({ error: 'Incidente de auditoria não encontrado.' });
    }
    return res.json({ incidenteId, ...resultado });
  } catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) {
      return res.status(400).json({ error: error.message });
    }
    console.error('[API AntiLinkAudit] GET incidente:', error?.stack || error);
    return res.status(500).json({ error: 'Não foi possível consultar a linha temporal do incidente.' });
  }
});

router.get('/admin/anti-link-audit/correlacao/:correlacaoId', adminAuth, async (req, res) => {
  res.set('Cache-Control', 'no-store, private');
  try {
    const BotLog = require('../models/BotLog');
    if (BotLog.db?.readyState !== 1) {
      return res.status(503).json({ error: 'A auditoria está temporariamente indisponível.' });
    }
    const limite = parseTimelineLimit(req.query || {});
    const cursor = parseTimelineCursor(req.query || {});
    const correlacaoId = String(req.params.correlacaoId || '');
    const resultado = await obterEventosAuditoria(BotLog, { correlacaoId, limite, cursor });
    if (!resultado.total) {
      return res.status(404).json({ error: 'Correlação de auditoria não encontrada.' });
    }
    return res.json({ correlacaoId, ...resultado });
  } catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) {
      return res.status(400).json({ error: error.message });
    }
    console.error('[API AntiLinkAudit] GET correlação:', error?.stack || error);
    return res.status(500).json({ error: 'Não foi possível consultar a correlação da auditoria.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/admin/logs
// Retorna logs do bot com paginação, filtro por tipo e busca por texto.
// ─────────────────────────────────────────────────────────────────────────────
router.get('/admin/logs', adminAuth, async (req, res) => {
  try {
    const BotLog = require('../models/BotLog');

    const pagina = Math.max(1, parseInt(req.query.pagina, 10) || 1);
    const limite = Math.max(1, Math.min(parseInt(req.query.limite, 10) || 50, 100));
    const tipo = String(req.query.tipo || '').trim().toLowerCase();
    const busca = String(req.query.busca || '').trim().slice(0, 120);
    if (tipo && !['cmd', 'erro', 'warn', 'info'].includes(tipo)) {
      return res.status(400).json({ error: 'Tipo de log inválido.' });
    }

    const filtro = {};
    if (tipo) filtro.tipo = tipo;
    if (busca) {
      const re = new RegExp(busca.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filtro.$or = [
        { comando:  re },
        { mensagem: re },
        { detalhe:  re },
        { usuario:  re },
        { grupo:    re },
      ];
    }

    const [logs, total] = await Promise.all([
      BotLog.find(filtro)
        .select('tipo mensagem comando detalhe usuario grupo origem timestamp')
        .sort({ timestamp: -1, _id: -1 })
        .skip((pagina - 1) * limite)
        .limit(limite)
        .lean(),
      BotLog.countDocuments(filtro),
    ]);

    return res.json({ logs, total });
  } catch (err) {
    console.error('[API] GET /admin/logs:', err);
    return res.status(500).json({ error: 'Erro interno.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/admin/economia
// Retorna dados agregados da economia global com rankings de gold, xp e mensagens
// ─────────────────────────────────────────────────────────────────────────────
router.get('/admin/economia', adminAuth, async (req, res) => {
  try {
    const matchGrupoValido = { $match: { idGrupo: { $regex: /@g\.us$/ } } };

    const [agregacao, topGoldRaw, topXpRaw, topMsgsRaw] = await Promise.all([
      CarteiraGrupo.aggregate([
        matchGrupoValido,
        {
          $group: {
            _id: null,
            totalGold:   { $sum: '$gold' },
            totalXp:     { $sum: '$xp' },
            totalContas: { $sum: 1 },
          }
        }
      ]),
      CarteiraGrupo.aggregate([
        matchGrupoValido,
        { $group: { _id: '$idWhatsApp', gold: { $sum: '$gold' }, xp: { $sum: '$xp' } } },
        { $sort: { gold: -1 } },
        { $limit: 10 },
      ]),
      CarteiraGrupo.aggregate([
        matchGrupoValido,
        { $group: { _id: '$idWhatsApp', xp: { $sum: '$xp' }, gold: { $sum: '$gold' } } },
        { $sort: { xp: -1 } },
        { $limit: 10 },
      ]),
      CarteiraGrupo.aggregate([
        matchGrupoValido,
        { $group: { _id: '$idWhatsApp', mensagens: { $sum: '$mensagens' } } },
        { $sort: { mensagens: -1 } },
        { $limit: 10 },
      ]),
    ]);

    const dados = agregacao[0] || { totalGold: 0, totalXp: 0, totalContas: 0 };

    // Enriquece rankings com nomes dos usuários
    const todosJids = [...topGoldRaw, ...topXpRaw, ...topMsgsRaw]
      .map(m => m._id)
      .filter(Boolean);

    const usuariosMap = {};
    if (todosJids.length) {
      const usuarios = await Usuario.find({ idWhatsApp: { $in: todosJids } })
        .select('idWhatsApp nome telefone')
        .lean();
      for (const u of usuarios) usuariosMap[u.idWhatsApp] = u;
    }

    const enriquecer = async lista => Promise.all(lista.map(async m => {
      const u = usuariosMap[m._id] || {};
      const nome = await resolveDisplayName(m._id, null, {}, {
        preferredName: u.displayName || u.nome || u.username,
        fallback: 'Anônimo',
      });
      return {
        idWhatsApp: m._id,
        nome,
        gold: m.gold ?? 0,
        xp: m.xp ?? 0,
        mensagens: m.mensagens ?? 0,
      };
    }));;

    const totalUsuariosComGold = await CarteiraGrupo
      .distinct('idWhatsApp', { idGrupo: { $regex: /@g\.us$/ }, gold: { $gt: 0 } })
      .then(r => r.length);

    const mediaGold = totalUsuariosComGold > 0
      ? Math.round(dados.totalGold / totalUsuariosComGold)
      : 0;

    return res.json({
      totalGold:            dados.totalGold,
      totalXp:              dados.totalXp,
      mediaGold,
      totalUsuariosComGold,
      topGold:  await enriquecer(topGoldRaw),
      topXp:    await enriquecer(topXpRaw),
      topMsgs:  await enriquecer(topMsgsRaw),
    });
  } catch (err) {
    console.error('[API] GET /admin/economia:', err);
    return res.status(500).json({ error: 'Erro interno.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// DELETE /api/admin/usuario/:idWhatsApp/gold/reset-grupo
// Zera o gold de um usuário em um grupo específico.
// Body: { idGrupo }
// ─────────────────────────────────────────────────────────────────────────────
router.post('/admin/usuario/gold/reset-grupo', adminAuth, async (req, res) => {
  try {
    const { idWhatsApp: idRaw, idGrupo } = req.body || {};

    if (!idRaw)
      return res.status(400).json({ error: 'idWhatsApp é obrigatório.' });
    if (!idGrupo)
      return res.status(400).json({ error: 'idGrupo é obrigatório.' });

    const idWhatsApp = await resolverIdWhatsApp(idRaw, idGrupo);
    if (!idWhatsApp) return res.status(400).json({ error: 'Identificador inválido.' });

    const resultado = await CarteiraGrupo.updateOne(
      { idWhatsApp, idGrupo },
      { $set: { gold: 0 } }
    );

    if (!resultado.matchedCount)
      return res.status(404).json({ error: 'Carteira não encontrada.' });

    return res.json({ ok: true });
  } catch (err) {
    console.error('[API] POST /admin/usuario/gold/reset-grupo:', err);
    return res.status(500).json({ error: 'Erro interno.' });
  }
});

// ══════════════════════════════════════════════════════════════════════════════
// ROTAS DO CASSINO (JWT de sessão)
// ══════════════════════════════════════════════════════════════════════════════

function parseInteiroJogo(valor) {
  if (typeof valor === 'number') return Number.isSafeInteger(valor) ? valor : null;
  if (typeof valor !== 'string' || !/^-?\d+$/.test(valor.trim())) return null;
  const numero = Number(valor.trim());
  return Number.isSafeInteger(numero) ? numero : null;
}

function idGrupoValidoJogo(idGrupo) {
  return typeof idGrupo === 'string'
    && idGrupo === idGrupo.trim()
    && idGrupo.length <= 128
    && /^\d+@g\.us$/.test(idGrupo);
}

function requestIdJogoValido(requestId) {
  return typeof requestId === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId);
}

function mesmaRodadaSalva(registro, dados) {
  return registro.jogo === dados.jogo
    && registro.idGrupo === dados.idGrupo
    && Number(registro.aposta) === Number(dados.aposta)
    && (registro.escolha ?? null) === (dados.escolha ?? null);
}

async function resolverRequestExistente(registro, dados) {
  if (!mesmaRodadaSalva(registro, dados)) {
    return { resposta: true, status: 409, corpo: { error: 'Este identificador já está associado a outra aposta. Confira o saldo antes de continuar.' } };
  }

  let atual = registro;
  for (let tentativa = 0; tentativa < 15 && atual.status !== 'completed'; tentativa++) {
    await new Promise(resolve => setTimeout(resolve, 100));
    atual = await JogoRequest.findOne({ idWhatsApp: dados.idWhatsApp, requestId: dados.requestId }).lean();
    if (!atual) break;
  }

  if (atual?.status === 'completed') {
    return { resposta: true, status: atual.httpStatus || 200, corpo: atual.response || { error: 'A rodada foi concluída, mas não há um resultado salvo.' }, replay: true };
  }

  return { resposta: true, status: 409, corpo: { error: 'Esta rodada ainda está sendo processada. Tente novamente com os mesmos dados; a aposta não será debitada duas vezes.' } };
}

async function iniciarRequestJogo(dados) {
  if (!requestIdJogoValido(dados.requestId)) {
    return { resposta: true, status: 400, corpo: { error: 'requestId inválido ou ausente. Atualize a página do jogo e tente novamente.' } };
  }

  dados.requestId = dados.requestId.toLowerCase();
  dados.idWhatsApp = String(dados.idWhatsApp || '').toLowerCase();
  const query = { idWhatsApp: dados.idWhatsApp, requestId: dados.requestId };
  const existente = await JogoRequest.findOne(query).lean();
  if (existente) return resolverRequestExistente(existente, dados);

  try {
    const registro = await JogoRequest.create({ ...dados, status: 'pending' });
    return { resposta: false, registro };
  } catch (error) {
    if (error?.code !== 11000) throw error;
    const concorrente = await JogoRequest.findOne(query).lean();
    if (!concorrente) throw error;
    return resolverRequestExistente(concorrente, dados);
  }
}

async function concluirRequestJogo(dados, status, corpo) {
  await JogoRequest.updateOne(
    { idWhatsApp: String(dados.idWhatsApp || '').toLowerCase(), requestId: String(dados.requestId || '').toLowerCase(), status: 'pending' },
    { $set: { status: 'completed', httpStatus: status, response: corpo } },
  );
}

async function encontrarCarteiraJogo(idWhatsApp, idGrupo) {
  const jidsBusca = await resolverIdentidadesUsuario(idWhatsApp);
  if (!jidsBusca.length) return null;
  const carteiras = await CarteiraGrupo
    .find({ idWhatsApp: { $in: jidsBusca }, idGrupo })
    .sort({ gold: -1, xp: -1 })
    .lean();
  return carteiras[0] || null;
}

// Minas é uma modalidade exclusiva do site; usa autenticação e carteiras do Tico.
router.use('/minas', criarRouterMinas({
  auth,
  idGrupoValido: idGrupoValidoJogo,
  parseInteiro: parseInteiroJogo,
  requestIdValido: requestIdJogoValido,
  encontrarCarteira: encontrarCarteiraJogo,
  getCarteira,
  alterarGold,
}));

const SLOTS_SIMBOLOS = [
  { emoji: '💎', nome: 'Diamante', peso: 2  },
  { emoji: '7️⃣',  nome: 'Sete',    peso: 5  },
  { emoji: '🔔', nome: 'Sino',    peso: 10 },
  { emoji: '🍇', nome: 'Uva',     peso: 15 },
  { emoji: '🍉', nome: 'Melancia',peso: 18 },
  { emoji: '🍋', nome: 'Limão',   peso: 22 },
  { emoji: '🍒', nome: 'Cereja',  peso: 28 },
];

const SLOTS_POOL = SLOTS_SIMBOLOS.flatMap(s => Array(s.peso).fill(s.emoji));

const SLOTS_MULTIPLICADORES = {
  '💎': { tres: 50, dois: 5   },
  '7️⃣':  { tres: 25, dois: 3   },
  '🔔': { tres: 15, dois: 2   },
  '🍇': { tres: 10, dois: 1.5 },
  '🍉': { tres: 8,  dois: 1.5 },
  '🍋': { tres: 6,  dois: 1.2 },
  '🍒': { tres: 4,  dois: 1.2 },
};

function sortearSlotBackend() {
  const pick = () => SLOTS_POOL[crypto.randomInt(SLOTS_POOL.length)];
  return [pick(), pick(), pick()];
}

function calcularResultadoSlot(r1, r2, r3) {
  if (r1 === r2 && r2 === r3) {
    const mult = SLOTS_MULTIPLICADORES[r1]?.tres ?? 4;
    const tipo = mult >= 25 ? 'jackpot_lendario' : mult >= 10 ? 'jackpot' : 'tres_iguais';
    return { mult, tipo };
  }
  if (r1 === r2 || r2 === r3 || r1 === r3) {
    const simbolo = r1 === r2 ? r1 : r3 === r2 ? r2 : r1;
    const mult    = SLOTS_MULTIPLICADORES[simbolo]?.dois ?? 1.2;
    return { mult, tipo: 'dois_iguais' };
  }
  return { mult: 0, tipo: 'derrota' };
}

// ─── Rate limit do cassino (10 giros/min por usuário) ─────────────────────────
const CASSINO_MAX    = 10;
const CASSINO_JANELA = 60 * 1000;

const cassinoRateLimit = rateLimit({
  windowMs:     CASSINO_JANELA,
  max:          CASSINO_MAX,
  keyGenerator: (req) => req.user?.idWhatsApp || ipKeyGenerator(req.ip || '0.0.0.0'),
  handler: (req, res) => {
    return res.status(429).json({
      error: 'Muitos giros! Aguarde antes de tentar novamente.'
    });
  },
  skip: (req) => !req.user || process.env.NODE_ENV === 'test',
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/cassino/slots
// Body: { idGrupo, aposta }
// ─────────────────────────────────────────────────────────────────────────────
router.post('/cassino/slots', auth, cassinoRateLimit, async (req, res) => {
  let rodadaAtual = null;
  try {
    const idWhatsApp = req.user.idWhatsApp;
    const { idGrupo, aposta, requestId } = req.body || {};

    // Validações estritas: não aceitar decimais, lixo anexado nem IDs que não sejam grupos.
    if (!idGrupoValidoJogo(idGrupo))
      return res.status(400).json({ error: 'Grupo inválido.' });

    const valorAposta = parseInteiroJogo(aposta);
    if (valorAposta === null || valorAposta < 10)
      return res.status(400).json({ error: 'A aposta mínima é 10 e deve ser um número inteiro.' });

    if (valorAposta > 100_000)
      return res.status(400).json({ error: `Aposta máxima: ${formatarSaldo(100_000)}.` });

    const dadosRodada = { idWhatsApp, requestId, jogo: 'slots', idGrupo, aposta: valorAposta, escolha: null };
    const abertura = await iniciarRequestJogo(dadosRodada);
    if (abertura.resposta) return res.status(abertura.status).json(abertura.corpo);
    rodadaAtual = dadosRodada;

    // Confirma participação e resolve variações PN/LID antes de mexer no saldo.
    const carteiraEncontrada = await encontrarCarteiraJogo(idWhatsApp, idGrupo);
    if (!carteiraEncontrada) {
      const corpo = { error: 'Você não pertence a esse grupo.' };
      await concluirRequestJogo(rodadaAtual, 403, corpo);
      return res.status(403).json(corpo);
    }

    let idResolvido = carteiraEncontrada.idWhatsApp;
    const carteiraIntegrada = await getCarteira(idResolvido, idGrupo);
    if (carteiraIntegrada?.idWhatsApp) idResolvido = carteiraIntegrada.idWhatsApp;
    let carteiraDebitada;
    try {
      carteiraDebitada = await alterarGold(
        idResolvido,
        idGrupo,
        -valorAposta,
        'Slots (aposta)',
      );
    } catch (error) {
      if (error instanceof RangeError) {
        const corpo = { error: 'Saldo insuficiente.', saldo: carteiraIntegrada.gold };
        await concluirRequestJogo(rodadaAtual, 400, corpo);
        return res.status(400).json(corpo);
      }
      throw error;
    }

    // ── Sorteia resultado ─────────────────────────────────────────────────────
    const [r1, r2, r3]   = sortearSlotBackend();
    const { mult, tipo } = calcularResultadoSlot(r1, r2, r3);
    const premio         = Math.floor(valorAposta * mult);
    const lucroLiq       = premio - valorAposta;

    // ── Credita prêmio (se ganhou) ────────────────────────────────────────────
    let saldoFinal = carteiraDebitada.gold;

    if (premio > 0) {
      try {
        const carteiraAtualizada = await alterarGold(
          idResolvido,
          idGrupo,
          premio,
          `Slots (${mult}x)`,
        );
        saldoFinal = carteiraAtualizada.gold;
      } catch (error) {
        try {
          await alterarGold(idResolvido, idGrupo, valorAposta, 'Estorno de aposta: prêmio indisponível');
        } catch (refundError) {
          console.error('[API] Estorno crítico de Slots falhou:', refundError);
        }
        throw error;
      }
    }

    const resultado = {
      resultado: [r1, r2, r3],
      tipo,
      mult,
      premio,
      lucroLiq,
      aposta: valorAposta,
      saldoFinal,
    };
    await concluirRequestJogo(rodadaAtual, 200, resultado);
    return res.json(resultado);

  } catch (err) {
    if (rodadaAtual) {
      try { await concluirRequestJogo(rodadaAtual, 500, { error: 'Erro interno.' }); }
      catch (persistErr) { console.error('[API] Não foi possível salvar estado da rodada Slots:', persistErr.message); }
    }
    console.error('[API] POST /cassino/slots:', err);
    return res.status(500).json({ error: 'Erro interno.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/cassino/cara-ou-coroa
// Body: { idGrupo, escolha (0 = Cara, 1 = Coroa), aposta, requestId }
// Aposta debitada; em caso de vitória, paga 2x (lucro líquido de 1x).
// ─────────────────────────────────────────────────────────────────────────────
router.post('/cassino/cara-ou-coroa', auth, cassinoRateLimit, async (req, res) => {
  let rodadaAtual = null;
  try {
    const idWhatsApp = req.user.idWhatsApp;
    const { idGrupo, escolha, aposta, requestId } = req.body || {};

    if (!idGrupoValidoJogo(idGrupo)) {
      return res.status(400).json({ error: 'Grupo inválido.' });
    }

    const escolhaIdx = parseInteiroJogo(escolha);
    if (escolhaIdx === null || ![0, 1].includes(escolhaIdx)) {
      return res.status(400).json({ error: 'Escolha inválida. Use Cara ou Coroa.' });
    }

    const valorAposta = parseInteiroJogo(aposta);
    if (valorAposta === null || valorAposta < 10) {
      return res.status(400).json({ error: 'A aposta mínima é 10 e deve ser um número inteiro.' });
    }
    if (valorAposta > 100_000) {
      return res.status(400).json({ error: `Aposta máxima: ${formatarSaldo(100_000)}.` });
    }

    const dadosRodada = {
      idWhatsApp, requestId, jogo: 'coinflip', idGrupo,
      aposta: valorAposta, escolha: escolhaIdx,
    };
    const abertura = await iniciarRequestJogo(dadosRodada);
    if (abertura.resposta) return res.status(abertura.status).json(abertura.corpo);
    rodadaAtual = dadosRodada;

    const carteiraEncontrada = await encontrarCarteiraJogo(idWhatsApp, idGrupo);
    if (!carteiraEncontrada) {
      const corpo = { error: 'Você não pertence a esse grupo.' };
      await concluirRequestJogo(rodadaAtual, 403, corpo);
      return res.status(403).json(corpo);
    }

    let idResolvido = carteiraEncontrada.idWhatsApp;
    const carteiraIntegrada = await getCarteira(idResolvido, idGrupo);
    if (carteiraIntegrada?.idWhatsApp) idResolvido = carteiraIntegrada.idWhatsApp;

    let carteiraDebitada;
    try {
      carteiraDebitada = await alterarGold(
        idResolvido,
        idGrupo,
        -valorAposta,
        'Cara ou Coroa (aposta)',
      );
    } catch (error) {
      if (error instanceof RangeError) {
        const corpo = { error: 'Saldo insuficiente.', saldo: carteiraIntegrada.gold };
        await concluirRequestJogo(rodadaAtual, 400, corpo);
        return res.status(400).json(corpo);
      }
      throw error;
    }

    const resultadoIdx = crypto.randomInt(2);
    const ganhou = resultadoIdx === escolhaIdx;
    const premio = ganhou ? valorAposta * 2 : 0;
    let saldoFinal = Number(carteiraDebitada.gold) || 0;

    if (premio > 0) {
      try {
        const carteiraAtualizada = await alterarGold(
          idResolvido,
          idGrupo,
          premio,
          'Cara ou Coroa (vitória 2x)',
        );
        saldoFinal = Number(carteiraAtualizada.gold) || 0;
      } catch (error) {
        try {
          await alterarGold(idResolvido, idGrupo, valorAposta, 'Estorno de aposta: Cara ou Coroa');
        } catch (refundError) {
          console.error('[API] Estorno crítico de Cara ou Coroa falhou:', refundError);
        }
        throw error;
      }
    }

    const resultado = {
      escolhaIdx,
      resultadoIdx,
      escolha: escolhaIdx === 0 ? 'cara' : 'coroa',
      resultado: resultadoIdx === 0 ? 'cara' : 'coroa',
      ganhou,
      aposta: valorAposta,
      premio,
      lucroLiq: ganhou ? valorAposta : -valorAposta,
      saldoFinal,
    };
    await concluirRequestJogo(rodadaAtual, 200, resultado);
    return res.json(resultado);
  } catch (err) {
    if (rodadaAtual) {
      try { await concluirRequestJogo(rodadaAtual, 500, { error: 'Erro interno.' }); }
      catch (persistErr) { console.error('[API] Não foi possível salvar estado da rodada Cara ou Coroa:', persistErr.message); }
    }
    console.error('[API] POST /cassino/cara-ou-coroa:', err);
    return res.status(500).json({ error: 'Erro interno.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/user/grupos/:idWhatsApp
// Retorna os grupos de um usuário com nome e gold (requer JWT).
// ─────────────────────────────────────────────────────────────────────────────
router.get('/user/grupos/:idWhatsApp', auth, async (req, res) => {
  try {
    const idSolicitado = decodeURIComponent(req.params.idWhatsApp || '').trim().toLowerCase();
    const idWhatsApp = String(req.user.idWhatsApp || '').trim().toLowerCase();
    if (!idWhatsApp || idSolicitado !== idWhatsApp) {
      return res.status(403).json({ error: 'Você só pode consultar os grupos da sua própria conta.' });
    }

    const carteiras = await CarteiraGrupo
      .find({ idWhatsApp, $or: [{ xp: { $gt: 0 } }, { mensagens: { $gt: 0 } }] })
      .sort({ xp: -1 })
      .lean();

    if (!carteiras.length)
      return res.json({ grupos: [] });

    const jids = carteiras.map(c => c.idGrupo);
    const nomesMap = {};
    if (jids.length) {
      const docs = await CarteiraGrupo.aggregate([
        { $match: { idGrupo: { $in: jids } } },
        { $group: {
          _id:        '$idGrupo',
          nomeCustom: { $max: '$nomeCustom' },
          nomeGrupo:  { $max: '$nomeGrupo' },
        }},
      ]);
      for (const d of docs) nomesMap[d._id] = nomeGrupo(d, d._id);
    }

    const grupos = carteiras.map(c => ({
      jid:      c.idGrupo,
      nome:     nomesMap[c.idGrupo] || nomeGrupoFallback(c.idGrupo),
      gold:     c.gold     ?? 0,
      xp:       c.xp       ?? 0,
      level:    c.level    ?? 1,
      mensagens: c.mensagens ?? 0,
    }));

    return res.json({ grupos });
  } catch (err) {
    console.error('[API] GET /user/grupos/:idWhatsApp:', err);
    return res.status(500).json({ error: 'Erro interno.' });
  }
});

// ══════════════════════════════════════════════════════════════════════════════
// ROTAS DA CORRIDA (JWT de sessão)
// ══════════════════════════════════════════════════════════════════════════════

// Odds calculadas para ~90% de retorno teórico: probabilidade = velocidade / 37.
// O arredondamento para duas casas e Math.floor do prêmio tornam o retorno real ligeiramente menor.
const CORRIDA_BICHOS_API = [
  { nome: '🐎 Cavalo',    emoji: '🐎', odds: 3.70, velocidade: 9 },
  { nome: '🐅 Tigre',     emoji: '🐅', odds: 4.16, velocidade: 8 },
  { nome: '🦊 Raposa',    emoji: '🦊', odds: 4.76, velocidade: 7 },
  { nome: '🐕 Cachorro',  emoji: '🐕', odds: 5.55, velocidade: 6 },
  { nome: '🐗 Javali',    emoji: '🐗', odds: 6.66, velocidade: 5 },
  { nome: '🐢 Tartaruga', emoji: '🐢', odds: 16.65, velocidade: 2 },
];

const CORRIDA_RATE_MAX    = 10;
const CORRIDA_RATE_JANELA = 60 * 1000;

const corridaRateLimit = rateLimit({
  windowMs:     CORRIDA_RATE_JANELA,
  max:          CORRIDA_RATE_MAX,
  keyGenerator: (req) => req.user?.idWhatsApp || ipKeyGenerator(req.ip || '0.0.0.0'),
  handler: (req, res) => {
    return res.status(429).json({ error: 'Muitas apostas! Aguarde antes de tentar novamente.' });
  },
  skip: (req) => !req.user,
});

function sortearVencedorApi() {
  const pool = CORRIDA_BICHOS_API.flatMap((b, i) => Array(b.velocidade).fill(i));
  return pool[crypto.randomInt(pool.length)];
}

// POST /api/corrida/apostar
// Body: { idGrupo, escolha (0-5), aposta }
router.post('/corrida/apostar', auth, corridaRateLimit, async (req, res) => {
  let rodadaAtual = null;
  try {
    const idWhatsApp = req.user.idWhatsApp;
    const { idGrupo, escolha, aposta, requestId } = req.body || {};

    if (!idGrupoValidoJogo(idGrupo))
      return res.status(400).json({ error: 'Grupo inválido.' });

    const escolhaIdx = parseInteiroJogo(escolha);
    if (escolhaIdx === null || escolhaIdx < 0 || escolhaIdx >= CORRIDA_BICHOS_API.length)
      return res.status(400).json({ error: 'Escolha inválida.' });

    const valorAposta = parseInteiroJogo(aposta);
    if (valorAposta === null || valorAposta < 10)
      return res.status(400).json({ error: 'A aposta mínima é 10 e deve ser um número inteiro.' });

    if (valorAposta > 100_000)
      return res.status(400).json({ error: `Aposta máxima: ${formatarSaldo(100_000)}.` });

    const dadosRodada = { idWhatsApp, requestId, jogo: 'corrida', idGrupo, aposta: valorAposta, escolha: escolhaIdx };
    const abertura = await iniciarRequestJogo(dadosRodada);
    if (abertura.resposta) return res.status(abertura.status).json(abertura.corpo);
    rodadaAtual = dadosRodada;

    const carteiraEncontrada = await encontrarCarteiraJogo(idWhatsApp, idGrupo);
    if (!carteiraEncontrada) {
      const corpo = { error: 'Você não pertence a esse grupo.' };
      await concluirRequestJogo(rodadaAtual, 403, corpo);
      return res.status(403).json(corpo);
    }

    let idResolvido = carteiraEncontrada.idWhatsApp;
    const carteiraIntegrada = await getCarteira(idResolvido, idGrupo);
    if (carteiraIntegrada?.idWhatsApp) idResolvido = carteiraIntegrada.idWhatsApp;
    let carteiraDebitada;
    try {
      carteiraDebitada = await alterarGold(
        idResolvido,
        idGrupo,
        -valorAposta,
        `Corrida (${CORRIDA_BICHOS_API[escolhaIdx].nome})`,
      );
    } catch (error) {
      if (error instanceof RangeError) {
        const corpo = { error: 'Saldo insuficiente.', saldo: carteiraIntegrada.gold };
        await concluirRequestJogo(rodadaAtual, 400, corpo);
        return res.status(400).json(corpo);
      }
      throw error;
    }

    const vencedorIdx = sortearVencedorApi();
    const ganhou      = escolhaIdx === vencedorIdx;
    const bicho       = CORRIDA_BICHOS_API[escolhaIdx];
    const premio      = ganhou ? Math.floor(valorAposta * bicho.odds) : 0;
    const lucroLiq    = premio - valorAposta;

    let saldoFinal = carteiraDebitada.gold;

    if (premio > 0) {
      try {
        const carteiraAtualizada = await alterarGold(
          idResolvido,
          idGrupo,
          premio,
          `Corrida (${bicho.odds}x)`,
        );
        saldoFinal = carteiraAtualizada.gold;
      } catch (error) {
        try {
          await alterarGold(idResolvido, idGrupo, valorAposta, 'Estorno de aposta: prêmio indisponível');
        } catch (refundError) {
          console.error('[API] Estorno crítico de Corrida falhou:', refundError);
        }
        throw error;
      }
    }

    const resultado = {
      vencedorIdx,
      escolhaIdx,
      bichos: CORRIDA_BICHOS_API.map(b => ({ nome: b.nome, emoji: b.emoji, odds: b.odds })),
      ganhou,
      premio,
      lucroLiq,
      aposta: valorAposta,
      saldoFinal,
    };
    await concluirRequestJogo(rodadaAtual, 200, resultado);
    return res.json(resultado);

  } catch (err) {
    if (rodadaAtual) {
      try { await concluirRequestJogo(rodadaAtual, 500, { error: 'Erro interno.' }); }
      catch (persistErr) { console.error('[API] Não foi possível salvar estado da rodada Corrida:', persistErr.message); }
    }
    console.error('[API] POST /corrida/apostar:', err);
    return res.status(500).json({ error: 'Erro interno.' });
  }
});

// GET /api/games/request/:requestId
// Confere o estado de uma rodada do próprio usuário após falha de conexão/servidor.
router.get('/games/request/:requestId', auth, async (req, res) => {
  try {
    const requestId = String(req.params.requestId || '').toLowerCase();
    if (!requestIdJogoValido(requestId)) {
      return res.status(400).json({ error: 'Identificador de rodada inválido.' });
    }

    const registro = await JogoRequest.findOne({
      idWhatsApp: String(req.user.idWhatsApp || '').toLowerCase(),
      requestId,
    }).lean();
    if (!registro) return res.status(404).json({ error: 'Nenhuma rodada registrada com este identificador.' });

    return res.json({
      requestId: registro.requestId,
      jogo: registro.jogo,
      idGrupo: registro.idGrupo,
      status: registro.status,
      httpStatus: registro.httpStatus,
      response: registro.status === 'completed' ? registro.response : null,
    });
  } catch (err) {
    console.error('[API] GET /games/request/:requestId:', err);
    return res.status(500).json({ error: 'Não foi possível conferir o estado da rodada.' });
  }
});

// GET /api/games/wallet/:idGrupo
// Retorna o saldo atual usando a mesma resolução PN/LID usada no processamento de apostas.
router.get('/games/wallet/:idGrupo', auth, async (req, res) => {
  try {
    const idGrupo = decodeURIComponent(req.params.idGrupo || '');
    if (!idGrupoValidoJogo(idGrupo)) {
      return res.status(400).json({ error: 'Grupo inválido.' });
    }

    const carteiraEncontrada = await encontrarCarteiraJogo(req.user.idWhatsApp, idGrupo);
    if (!carteiraEncontrada) {
      return res.status(403).json({ error: 'Você não pertence a esse grupo.' });
    }

    const carteira = await getCarteira(carteiraEncontrada.idWhatsApp, idGrupo);
    return res.json({ idGrupo, gold: Number(carteira?.gold) || 0 });
  } catch (err) {
    console.error('[API] GET /games/wallet/:idGrupo:', err);
    return res.status(500).json({ error: 'Não foi possível atualizar o saldo do jogo.' });
  }
});

// GET /api/corrida/bichos
router.get('/corrida/bichos', (req, res) => {
  return res.json({
    bichos: CORRIDA_BICHOS_API.map((b, i) => ({
      idx: i, nome: b.nome, emoji: b.emoji, odds: b.odds, velocidade: b.velocidade,
    }))
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// PATCH /api/admin/usuario/:idWhatsApp/level
// Define level E xp de um usuário em um grupo específico (ambos juntos).
// Body: { idGrupo, level, xp }
// ─────────────────────────────────────────────────────────────────────────────
router.patch('/admin/usuario/:idWhatsApp/level', adminAuth, async (req, res) => {
  try {
    const termoOriginal = decodeURIComponent(req.params.idWhatsApp);
    const { idGrupo, level, xp } = req.body || {};

    if (level != null && (!Number.isInteger(level) || level < 1))
      return res.status(400).json({ error: 'level deve ser um inteiro >= 1.' });
    if (xp != null && (!Number.isFinite(xp) || xp < 0))
      return res.status(400).json({ error: 'xp deve ser um número >= 0.' });

    const updateData = {};
    if (level != null) updateData.level = level;
    if (xp != null) updateData.xp = xp;

    if (!Object.keys(updateData).length)
      return res.status(400).json({ error: 'Informe level ou xp para atualizar.' });

    const eGlobal = !idGrupo || idGrupo === 'global';

    if (!eGlobal) {
      const idWhatsApp = await resolverIdWhatsApp(termoOriginal, idGrupo);
      if (!idWhatsApp) return res.status(400).json({ error: 'Identificador inválido.' });
      const carteira = await CarteiraGrupo.findOneAndUpdate(
        { idWhatsApp, idGrupo },
        { $set: updateData },
        { returnDocument: 'after', upsert: true }
      ).lean();

      return res.json({ ok: true, idWhatsApp, idGrupo, level: carteira.level, xp: carteira.xp });
    } else {
      const jidsBusca = await resolverIdentidadesUsuario(termoOriginal);
      if (!jidsBusca.length) return res.status(400).json({ error: 'Identificador inválido.' });
      const jidNorm = jidsBusca[0];

      const [resCarteiras] = await Promise.all([
        CarteiraGrupo.updateMany(
          { idWhatsApp: { $in: jidsBusca }, idGrupo: { $regex: /@g\.us$/ } },
          { $set: updateData }
        ),
        Usuario.updateMany(
          { idWhatsApp: { $in: jidsBusca } },
          { $set: updateData }
        )
      ]);

      return res.json({ ok: true, idWhatsApp: jidNorm, gruposAtualizados: resCarteiras.modifiedCount });
    }
  } catch (err) {
    console.error('[API] PATCH /admin/usuario/level:', err);
    return res.status(500).json({ error: 'Erro interno.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/admin/usuario/:idWhatsApp/inventario?idGrupo=xxx
// Retorna os inventários reais do usuário e da carteira do grupo.
router.get('/admin/usuario/:idWhatsApp/inventario', adminAuth, async (req, res) => {
  try {
    const termoOriginal = decodeURIComponent(req.params.idWhatsApp);
    const idGrupo = String(req.query.idGrupo || 'global');
    const jidsBusca = await resolverIdentidadesUsuario(termoOriginal);
    if (!jidsBusca.length) return res.status(400).json({ error: 'Identificador inválido.' });

    const usuario = await Usuario.findOne({ idWhatsApp: { $in: jidsBusca } })
      .select('inventory')
      .lean();

    if (idGrupo === 'global') {
      return res.json({ inventario: listarInventarioAdmin(usuario, null, { incluirGlobal: true }) });
    }
    if (!idGrupo.endsWith('@g.us')) return res.status(400).json({ error: 'Grupo inválido.' });

    const idWhatsApp = await resolverIdWhatsApp(termoOriginal, idGrupo);
    if (!idWhatsApp) return res.status(400).json({ error: 'Identificador inválido.' });
    const carteira = await CarteiraGrupo.findOne({ idWhatsApp, idGrupo })
      .select('inventario itensPets itensPesca itensRoubo itensRouboBanco itensSec')
      .lean();

    return res.json({
      inventario: listarInventarioAdmin(usuario, carteira, { incluirGlobal: true }),
    });
  } catch (err) {
    console.error('[API] GET /admin/usuario/inventario:', err);
    return res.status(500).json({ error: 'Não foi possível carregar os inventários deste usuário.' });
  }
});

// POST /api/admin/usuario/:idWhatsApp/inventario
// Body: { idGrupo, area, item (chave do catálogo), quantidade, nome? }
router.post('/admin/usuario/:idWhatsApp/inventario', adminAuth, async (req, res) => {
  try {
    const termoOriginal = decodeURIComponent(req.params.idWhatsApp);
    const { idGrupo, area, item, nome, quantidade } = req.body || {};
    const qtd = Number(quantidade);

    if (!Number.isSafeInteger(qtd) || qtd < 1 || qtd > 1_000_000) {
      return res.status(400).json({ error: 'quantidade deve ser um inteiro entre 1 e 1000000.' });
    }
    if (typeof item !== 'string' || !item.trim()) {
      return res.status(400).json({ error: 'Selecione um item válido.' });
    }

    const destino = resolverDestinoInventarioAdmin(area, item, nome);
    if (!destino) {
      return res.status(400).json({ error: 'O item não pertence à área escolhida ou não existe no catálogo atual.' });
    }

    const jidsBusca = await resolverIdentidadesUsuario(termoOriginal);
    if (!jidsBusca.length) return res.status(400).json({ error: 'Identificador inválido.' });

    if (destino.escopo === 'global') {
      const usuario = await Usuario.findOneAndUpdate(
        { idWhatsApp: { $in: jidsBusca } },
        { $inc: { [`inventory.${destino.key}`]: qtd } },
        { returnDocument: 'after' }
      ).select('idWhatsApp inventory').lean();
      if (!usuario) return res.status(404).json({ error: 'Perfil do usuário não encontrado.' });

      return res.json({
        ok: true,
        nome: destino.nome,
        quantidade: qtd,
        escopo: 'global',
        inventario: listarInventarioAdmin(usuario, null, { incluirGlobal: true }),
      });
    }

    if (!idGrupo || idGrupo === 'global' || !String(idGrupo).endsWith('@g.us')) {
      return res.status(400).json({ error: 'Este item pertence ao inventário de um grupo. Selecione um grupo antes de adicionar.' });
    }

    const idWhatsApp = await resolverIdWhatsApp(termoOriginal, idGrupo);
    if (!idWhatsApp) return res.status(400).json({ error: 'Identificador inválido.' });
    const carteira = await CarteiraGrupo.findOneAndUpdate(
      { idWhatsApp, idGrupo },
      { $inc: { [`${destino.campo}.${destino.key}`]: qtd } },
      { returnDocument: 'after', upsert: true }
    ).select('inventario itensPets itensPesca itensRoubo itensRouboBanco itensSec').lean();

    const usuario = await Usuario.findOne({ idWhatsApp: { $in: jidsBusca } })
      .select('inventory').lean();
    return res.json({
      ok: true,
      nome: destino.nome,
      quantidade: qtd,
      escopo: 'grupo',
      inventario: listarInventarioAdmin(usuario, carteira, { incluirGlobal: true }),
    });
  } catch (err) {
    console.error('[API] POST /admin/usuario/inventario:', err);
    return res.status(500).json({ error: 'Não foi possível adicionar o item ao inventário.' });
  }
});

// DELETE /api/admin/usuario/:idWhatsApp/inventario
// Body: { idGrupo, area, item (chave técnica) }
router.delete('/admin/usuario/:idWhatsApp/inventario', adminAuth, async (req, res) => {
  try {
    const termoOriginal = decodeURIComponent(req.params.idWhatsApp);
    const { idGrupo, area, item } = req.body || {};
    if (typeof item !== 'string' || !item.trim()) {
      return res.status(400).json({ error: 'Selecione um item válido.' });
    }

    const jidsBusca = await resolverIdentidadesUsuario(termoOriginal);
    if (!jidsBusca.length) return res.status(400).json({ error: 'Identificador inválido.' });

    // Itens personalizados criados pela versão anterior do painel podiam ter
    // sido guardados com o nome digitado (incluindo espaços) como chave literal.
    if (area === '__personalizado__') {
      const chavePersonalizada = item.trim();
      if (!chavePersonalizada || chavePersonalizada.length > 100 || chavePersonalizada.includes('.') || chavePersonalizada.startsWith('$')) {
        return res.status(400).json({ error: 'Nome de item personalizado inválido.' });
      }
      await Usuario.updateOne(
        { idWhatsApp: { $in: jidsBusca } },
        { $unset: { [`inventory.${chavePersonalizada}`]: '' } }
      );
      return res.json({ ok: true });
    }

    // Compatibilidade com itens genéricos criados pelas versões antigas do painel.
    if (!area || area === '__legado__') {
      const nomeItem = item.trim();
      if (nomeItem.includes('.') || nomeItem.startsWith('$')) {
        return res.status(400).json({ error: 'Nome de item legado inválido.' });
      }
      if (!idGrupo || idGrupo === 'global') {
        const usuarioAtual = await Usuario.findOne({ idWhatsApp: { $in: jidsBusca } }).select('inventory').lean();
        if (Array.isArray(usuarioAtual?.inventory)) {
          await Usuario.updateOne({ idWhatsApp: { $in: jidsBusca } }, { $pull: { inventory: { nome: nomeItem } } });
        } else {
          await Usuario.updateOne({ idWhatsApp: { $in: jidsBusca } }, { $unset: { [`inventory.${nomeItem}`]: '' } });
        }
        return res.json({ ok: true });
      }
      if (!String(idGrupo).endsWith('@g.us')) return res.status(400).json({ error: 'Grupo inválido.' });
      const idWhatsApp = await resolverIdWhatsApp(termoOriginal, idGrupo);
      const carteiraAtual = await CarteiraGrupo.findOne({ idWhatsApp, idGrupo }).select('inventario').lean();
      if (Array.isArray(carteiraAtual?.inventario)) {
        await CarteiraGrupo.updateOne({ idWhatsApp, idGrupo }, { $pull: { inventario: { nome: nomeItem } } });
      } else {
        await CarteiraGrupo.updateOne({ idWhatsApp, idGrupo }, { $unset: { [`inventario.${nomeItem}`]: '' } });
      }
      return res.json({ ok: true });
    }

    const destino = resolverDestinoInventarioAdmin(area, item, item);
    if (!destino) return res.status(400).json({ error: 'O item não pertence à área escolhida.' });

    if (destino.escopo === 'global') {
      await Usuario.updateOne(
        { idWhatsApp: { $in: jidsBusca } },
        { $unset: { [`inventory.${destino.key}`]: '' } }
      );
      return res.json({ ok: true });
    }

    if (!idGrupo || idGrupo === 'global' || !String(idGrupo).endsWith('@g.us')) {
      return res.status(400).json({ error: 'Selecione o grupo ao qual este item pertence.' });
    }
    const idWhatsApp = await resolverIdWhatsApp(termoOriginal, idGrupo);
    if (!idWhatsApp) return res.status(400).json({ error: 'Identificador inválido.' });
    await CarteiraGrupo.updateOne(
      { idWhatsApp, idGrupo },
      { $unset: { [`${destino.campo}.${destino.key}`]: '' } }
    );
    return res.json({ ok: true });
  } catch (err) {
    console.error('[API] DELETE /admin/usuario/inventario:', err);
    return res.status(500).json({ error: 'Não foi possível remover o item do inventário.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/auth/cadastrar
// Cria usuário e senha para acesso ao painel.
// Body: { idWhatsApp, username, password }
// O idWhatsApp deve ser de alguém que já existe no banco (membro ativo).
// ─────────────────────────────────────────────────────────────────────────────
const bcrypt = require('bcryptjs');
const OtpCadastro = require('../models/OtpCadastro');
const { hashOtpCode, consumeOtp } = require('../utils/otp');

// Limites de autenticação. Os limites por IP complementam a limitação por código OTP.
const rateLimitCadastro = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  keyGenerator: req => ipKeyGenerator(req.ip || '0.0.0.0'),
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => res.status(429).json({ error: 'Muitas tentativas de cadastro. Tente novamente em 1 hora.' }),
});
const rateLimitRecuperacao = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  keyGenerator: req => ipKeyGenerator(req.ip || '0.0.0.0'),
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => res.status(429).json({ error: 'Muitas tentativas de recuperação. Aguarde 15 minutos.' }),
});
const rateLimitLogin = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  keyGenerator: req => ipKeyGenerator(req.ip || '0.0.0.0'),
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  handler: (req, res) => res.status(429).json({ error: 'Muitas tentativas de login. Aguarde 15 minutos.' }),
});
// Also rate-limit failed login attempts by identifier, not only by IP. This makes
// simple IP rotation less useful for guessing one account's password. The key is
// a one-way digest so usernames/emails/phone numbers are not kept in the limiter map.
const rateLimitLoginIdentificador = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  keyGenerator: req => {
    const identificador = String(req.body?.identifier ?? req.body?.username ?? '').trim().toLowerCase();
    return identificador
      ? `login:${crypto.createHash('sha256').update(identificador).digest('hex')}`
      : ipKeyGenerator(req.ip || '0.0.0.0');
  },
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  handler: (req, res) => res.status(429).json({
    error: 'Muitas tentativas para esta identificação. Aguarde 15 minutos antes de tentar novamente.'
  }),
});

const rateLimitOtp = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 3,
  keyGenerator: req => ipKeyGenerator(req.ip || '0.0.0.0'),
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => res.status(429).json({ error: 'Muitas solicitações de código. Aguarde 5 minutos.' }),
});
const rateLimitResetPassword = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  keyGenerator: req => ipKeyGenerator(req.ip || '0.0.0.0'),
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  handler: (req, res) => res.status(429).json({ error: 'Muitas tentativas de alteração de senha. Aguarde 15 minutos.' }),
});

const OTP_RESPOSTA_GENERICA = {
  ok: true,
  message: 'Se o número estiver associado a um perfil elegível, você receberá um código no WhatsApp privado.',
};
const OTP_ERRO_GENERICO = 'Código inválido ou expirado, ou dados não conferem. Solicite um novo código e tente novamente.';

function parseNumeroWhatsApp(valor) {
  if (typeof valor !== 'string') return null;
  let parte = valor.trim();
  if (parte.toLowerCase().endsWith('@s.whatsapp.net')) {
    parte = parte.slice(0, -'@s.whatsapp.net'.length);
  }
  if (!/^\+?[\d\s().-]+$/.test(parte)) return null;
  const digitos = parte.replace(/\D/g, '');
  return digitos.length >= 8 && digitos.length <= 15 ? digitos : null;
}

async function encontrarUsuarioPorNumero(digitosBase) {
  const variantes = gerarVariantesNumero(digitosBase);
  const variantesPn = variantes.map(numero => `${numero}@s.whatsapp.net`);
  const [mapasIdentidade, usuariosPn] = await Promise.all([
    resolveIdentityMappings(variantesPn),
    Usuario.find({ idWhatsApp: { $in: variantesPn } })
      .select('idWhatsApp username passwordHash telefone tokenVersion')
      .lean(),
  ]);
  const lidMap = mapasIdentidade[0] || null;
  const usuarioLid = lidMap?.lid
    ? await Usuario.findOne({ idWhatsApp: lidMap.lid })
      .select('idWhatsApp username passwordHash telefone tokenVersion')
      .lean()
    : null;

  // PN/LID duplicates can exist in legacy data. Prefer the existing account record
  // with credentials before falling back to a blank identity document, otherwise a
  // duplicate PN row could accidentally shadow a LID account during registration/reset.
  const candidatos = [...usuariosPn, usuarioLid].filter(Boolean);
  const usuarioComConta = candidatos.find(usuario => usuario.username && usuario.passwordHash);
  const pnCanonico = `${String(digitosBase).replace(/\D/g, '')}@s.whatsapp.net`;
  const usuarioPn = usuariosPn.find(usuario => usuario.idWhatsApp === pnCanonico) || usuariosPn[0] || null;
  const usuario = usuarioComConta || usuarioPn || usuarioLid || null;
  return { usuario, lidMap, variantesPn };
}

function idsOtpRelacionados(usuarioId, variantesPn, lidMap) {
  return [...new Set([
    normalizarJidUsuario(usuarioId),
    ...(variantesPn || []).map(normalizarJidUsuario),
    normalizarJidComDominio(lidMap?.lid, 'lid'),
    normalizarJidComDominio(lidMap?.pn, 's.whatsapp.net'),
  ].filter(Boolean))];
}

async function liberarOtpAposFalha(id) {
  if (!id) return;
  try {
    await OtpCadastro.updateOne(
      { _id: id, usado: true, expiresAt: { $gt: new Date() }, tentativas: { $lt: 5 } },
      { $set: { usado: false } },
    );
  } catch (err) {
    console.error('[API] Não foi possível liberar OTP após falha:', err.message);
  }
}

// POST /api/auth/otp/enviar
router.post('/auth/otp/enviar', rateLimitOtp, async (req, res) => {
  try {
    const digitosBase = parseNumeroWhatsApp(req.body?.idWhatsApp);
    if (!digitosBase) return res.status(400).json({ error: 'Número de WhatsApp inválido.' });

    // Verifica o estado do bot antes de consultar a conta, mantendo a mesma resposta
    // para números existentes e inexistentes quando o serviço não pode enviar mensagens.
    const { sock: botSock } = require('../bot');
    if (!botSock) return res.status(503).json({ error: 'Serviço de mensagens indisponível. Tente novamente mais tarde.' });

    const { usuario, lidMap, variantesPn } = await encontrarUsuarioPorNumero(digitosBase);
    if (!usuario || (usuario.username && usuario.passwordHash)) {
      return res.status(202).json(OTP_RESPOSTA_GENERICA);
    }

    const agora = new Date();
    const otpAtual = await OtpCadastro.findOne({
      idWhatsApp: usuario.idWhatsApp,
      finalidade: 'cadastro',
      usado: false,
      expiresAt: { $gt: agora },
    }).select('updatedAt').lean();
    if (otpAtual?.updatedAt && agora.getTime() - new Date(otpAtual.updatedAt).getTime() < 5 * 60 * 1000) {
      return res.status(202).json(OTP_RESPOSTA_GENERICA);
    }

    const codigo = String(crypto.randomInt(100000, 1000000));
    const codigoHash = hashOtpCode(codigo);
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
    const idsRelacionados = idsOtpRelacionados(usuario.idWhatsApp, variantesPn, lidMap);

    // Invalida todos os códigos antigos PN/LID e mantém apenas um OTP canônico por conta.
    await OtpCadastro.updateMany(
      { idWhatsApp: { $in: idsRelacionados }, usado: false },
      { $set: { usado: true } },
    );
    await OtpCadastro.findOneAndUpdate(
      { idWhatsApp: usuario.idWhatsApp },
      { $set: { codigo: codigoHash, finalidade: 'cadastro', expiresAt, usado: false, tentativas: 0 } },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
    );

    const pnDestino = normalizarJidComDominio(lidMap?.pn, 's.whatsapp.net');
    const jidDestino = (pnDestino || (String(usuario.idWhatsApp).endsWith('@s.whatsapp.net') ? normalizarJidUsuario(usuario.idWhatsApp) : `${digitosBase}@s.whatsapp.net`)).split(':')[0];
    try {
      await botSock.sendMessage(jidDestino, {
        text: `🔐 *Tico Bot — Verificação de Conta*\n\nSeu código é:\n\n*${codigo}*\n\n⏰ Válido por 10 minutos. Não compartilhe com ninguém.`,
      });
    } catch (sendError) {
      await OtpCadastro.updateOne(
        { idWhatsApp: usuario.idWhatsApp, codigo: codigoHash, usado: false },
        { $set: { usado: true } },
      );
      console.warn('[API] Não foi possível entregar OTP no privado:', sendError.message);
      return res.status(202).json(OTP_RESPOSTA_GENERICA);
    }

    return res.status(202).json(OTP_RESPOSTA_GENERICA);
  } catch (err) {
    console.error('[API] POST /auth/otp/enviar:', err);
    return res.status(500).json({ error: 'Não foi possível processar a solicitação de código.' });
  }
});

// POST /api/auth/cadastrar
router.post('/auth/cadastrar', rateLimitCadastro, async (req, res) => {
  let otpCadastroClaimId = null;
  try {
    const validation = authInput.validateSignupPayload(req.body, parseNumeroWhatsApp, OTP_ERRO_GENERICO);
    if (!validation.ok) return res.status(400).json({ error: validation.error });

    const {
      phoneDigits: digitosBase,
      username: usernameLimpo,
      password: passwordLimpa,
      email: emailLimpo,
      displayName: nomeExibicao,
      code: codigoLimpo,
    } = validation.value;

    const { usuario, lidMap, variantesPn } = await encontrarUsuarioPorNumero(digitosBase);
    if (!usuario) return res.status(400).json({ error: OTP_ERRO_GENERICO });

    // O OTP só é verificado/consumido depois de validar os campos de entrada; nunca
    // se consulta disponibilidade de conta, username ou email sem prova de posse do WhatsApp.
    const otpCadastro = await consumeOtp(OtpCadastro, usuario.idWhatsApp, codigoLimpo, 'cadastro');
    if (!otpCadastro) return res.status(400).json({ error: OTP_ERRO_GENERICO });
    otpCadastroClaimId = otpCadastro._id;

    if (usuario.username && usuario.passwordHash) {
      await liberarOtpAposFalha(otpCadastroClaimId);
      otpCadastroClaimId = null;
      return res.status(409).json({ error: 'Este perfil já possui uma conta. Entre pela tela de login.' });
    }

    const usernameEmUso = await Usuario.exists({ username: usernameLimpo });
    if (usernameEmUso) {
      await liberarOtpAposFalha(otpCadastroClaimId);
      otpCadastroClaimId = null;
      return res.status(409).json({ error: 'Este nome de usuário já está em uso.' });
    }
    const emailEmUso = await Usuario.exists({ email: emailLimpo });
    if (emailEmUso) {
      await liberarOtpAposFalha(otpCadastroClaimId);
      otpCadastroClaimId = null;
      return res.status(409).json({ error: 'Este email já está sendo usado por outra conta.' });
    }

    const passwordHash = await bcrypt.hash(passwordLimpa, 12);
    const emailInicialAdmin = String(process.env.ADMIN_BOOTSTRAP_EMAIL || '').trim().toLowerCase();
    const telefoneInicialAdmin = String(process.env.ADMIN_BOOTSTRAP_PHONE || '').replace(/\D/g, '');
    const telefoneInformado = String(digitosBase).replace(/\D/g, '');
    const roleInicial = emailLimpo === emailInicialAdmin
      && telefoneInicialAdmin
      && telefoneInformado === telefoneInicialAdmin
      ? 'admin'
      : 'user';
    const atualizada = await Usuario.findOneAndUpdate(
      {
        idWhatsApp: usuario.idWhatsApp,
        $and: [
          { $or: [{ username: { $exists: false } }, { username: null }] },
          { $or: [{ passwordHash: { $exists: false } }, { passwordHash: null }] },
        ],
      },
      { $set: {
        username: usernameLimpo,
        passwordHash,
        telefone: digitosBase,
        email: emailLimpo,
        displayName: nomeExibicao || usuario.displayName || usuario.nome || null,
        role: roleInicial,
      } },
      { returnDocument: 'after', runValidators: true },
    ).select('idWhatsApp').lean();

    if (!atualizada) {
      await liberarOtpAposFalha(otpCadastroClaimId);
      otpCadastroClaimId = null;
      return res.status(409).json({ error: 'Não foi possível concluir o cadastro. Tente entrar ou solicite um novo código.' });
    }

    otpCadastroClaimId = null;
    return res.json({ ok: true, message: 'Conta criada com sucesso! Faça login para acessar o painel.' });
  } catch (err) {
    if (otpCadastroClaimId) await liberarOtpAposFalha(otpCadastroClaimId);
    if (err?.code === 11000) {
      const campo = Object.keys(err.keyPattern || {})[0];
      const mensagem = campo === 'email' ? 'Este email já está sendo usado por outra conta.' : 'Este nome de usuário já está em uso.';
      return res.status(409).json({ error: mensagem });
    }
    console.error('[API] POST /auth/cadastrar:', err);
    return res.status(500).json({ error: 'Erro interno ao criar conta.' });
  }
});

// POST /api/auth/login — aceita nome de usuário, email ou telefone.
const DUMMY_PASSWORD_HASH = '$2b$12$/4C5HRX7b/TVqpPzstGPw.wUkn2e0b9OV6Mq3PK2.7M6cch4DWKw.';
router.post('/auth/login', rateLimitLogin, rateLimitLoginIdentificador, async (req, res) => {
  try {
    const validation = authInput.validateLoginPayload(req.body);
    if (!validation.ok) return res.status(400).json({ error: validation.error });

    const {
      identifier: identificador,
      password,
      digits: digitos,
      looksLikePhone: pareceTelefone,
    } = validation.value;
    const candidatos = [{ username: identificador }, { email: identificador }];
    if (pareceTelefone) {
      const variantes = gerarVariantesNumero(digitos);
      const variantesPn = variantes.map(numero => `${numero}@s.whatsapp.net`);
      candidatos.push({ telefone: { $in: variantes } }, { idWhatsApp: { $in: variantesPn } });
      const mapasIdentidade = await resolveIdentityMappings(variantesPn);
      for (const { lid } of mapasIdentidade) candidatos.push({ idWhatsApp: lid });
    }

    const usuario = await Usuario.findOne({ $or: candidatos }).lean();
    const hash = usuario?.passwordHash || DUMMY_PASSWORD_HASH;
    const senhaCorreta = await bcrypt.compare(password, hash);
    if (!usuario || !usuario.passwordHash || !senhaCorreta) {
      return res.status(401).json({ error: 'Email, telefone, nome de usuário ou senha incorretos.' });
    }

    const tokenVersion = Number(usuario.tokenVersion || 0);
    const sessionJwt = jwt.sign(
      { idWhatsApp: usuario.idWhatsApp, telefone: usuario.telefone, tokenVersion },
      getJwtSecret(),
      { expiresIn: '24h' },
    );
    const response = { jwt: sessionJwt };
    if (usuario.role === 'admin') {
      response.adminToken = jwt.sign(
        { idWhatsApp: usuario.idWhatsApp, tokenVersion, tokenType: 'admin-session', role: 'admin', sessionId: crypto.randomUUID() },
        getJwtSecret(),
        { expiresIn: '1h' },
      );
    }
    return res.json(response);
  } catch (err) {
    console.error('[API] POST /auth/login:', err);
    return res.status(500).json({ error: 'Erro interno.' });
  }
});

// POST /api/auth/recuperar — valida o OTP canônico e o consome uma única vez.
router.post('/auth/recuperar', rateLimitRecuperacao, async (req, res) => {
  let otpClaimId = null;
  try {
    const validation = authInput.validateRecoveryPayload(req.body, parseNumeroWhatsApp, OTP_ERRO_GENERICO);
    if (!validation.ok) return res.status(400).json({ error: validation.error });

    const {
      phoneDigits: digitosBase,
      code: codigoLimpo,
      password: novaSenha,
    } = validation.value;

    const { usuario } = await encontrarUsuarioPorNumero(digitosBase);
    if (!usuario) return res.status(400).json({ error: OTP_ERRO_GENERICO });

    const otpValido = await consumeOtp(OtpCadastro, usuario.idWhatsApp, codigoLimpo, 'recuperacao');
    if (!otpValido) return res.status(400).json({ error: OTP_ERRO_GENERICO });
    otpClaimId = otpValido._id;

    const passwordHash = await bcrypt.hash(novaSenha, 12);
    const atualizado = await Usuario.findOneAndUpdate(
      { idWhatsApp: usuario.idWhatsApp },
      { $set: { passwordHash, telefone: usuario.telefone || digitosBase }, $inc: { tokenVersion: 1 } },
      { returnDocument: 'after', runValidators: true },
    ).select('idWhatsApp').lean();
    if (!atualizado) throw new Error('Usuário desapareceu durante redefinição de senha.');

    otpClaimId = null;
    return res.json({ ok: true, message: 'Senha redefinida com sucesso! Faça login com a nova senha.' });
  } catch (err) {
    if (otpClaimId) await liberarOtpAposFalha(otpClaimId);
    console.error('[API] POST /auth/recuperar:', err);
    return res.status(500).json({ error: 'Erro interno ao redefinir senha.' });
  }
});

// POST /api/auth/resetsenha
// Reseta a senha do usuário — ele precisa estar autenticado via JWT.
// Body: { senhaAtual, novaSenha }
// ─────────────────────────────────────────────────────────────────────────────
router.post('/auth/resetsenha', auth, rateLimitResetPassword, async (req, res) => {
  if (req.user.tokenType === 'profile') return res.status(403).json({ error: 'Entre com usuário/email e senha para alterar sua senha.' });
  try {
    const { senhaAtual, novaSenha } = req.body || {};
    const idWhatsApp = req.user.idWhatsApp;

    if (typeof senhaAtual !== 'string' || !senhaAtual || typeof novaSenha !== 'string')
      return res.status(400).json({ error: 'senhaAtual e novaSenha são obrigatórios.' });
    const passwordValidation = authInput.validatePassword(novaSenha);
    if (!passwordValidation.ok) {
      return res.status(400).json({ error: 'A nova senha deve ter pelo menos 10 caracteres e no máximo 72 bytes em UTF-8.' });
    }

    const usuario = await Usuario.findOne({ idWhatsApp }).lean();
    if (!usuario || !usuario.passwordHash)
      return res.status(404).json({ error: 'Conta não encontrada.' });

    const senhaCorreta = await bcrypt.compare(senhaAtual, usuario.passwordHash);
    if (!senhaCorreta)
      return res.status(401).json({ error: 'Senha atual incorreta.' });

    const novoHash = await bcrypt.hash(novaSenha, 12);
    await Usuario.findOneAndUpdate({ idWhatsApp }, { $set: { passwordHash: novoHash }, $inc: { tokenVersion: 1 } });

    return res.json({ ok: true, message: 'Senha alterada com sucesso!' });

  } catch (err) {
    console.error('[API] POST /auth/resetsenha:', err);
    return res.status(500).json({ error: 'Erro interno.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/admin/grupo/:jid/remover-membro
// Remove um membro de um grupo via bot.
// Body: { idWhatsApp }
// ─────────────────────────────────────────────────────────────────────────────
router.post('/admin/grupo/:jid/remover-membro', adminAuth, async (req, res) => {
  try {
    const jid        = decodeURIComponent(req.params.jid);
    const { idWhatsApp } = req.body || {};

    if (!jid || jid.length > 200)
      return res.status(400).json({ error: 'JID inválido.' });
    if (!idWhatsApp)
      return res.status(400).json({ error: 'idWhatsApp é obrigatório.' });

    const { sock: botSock } = require('../bot');
    if (!botSock)
      return res.status(503).json({ error: 'Bot não conectado.' });

    await botSock.groupParticipantsUpdate(jid, [idWhatsApp], 'remove');

    return res.json({ ok: true });
  } catch (err) {
    console.error('[API] POST /admin/grupo/remover-membro:', err);
    return res.status(500).json({ error: 'Erro interno.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/admin/grupos/sincronizar
// Força a sincronização e limpeza de grupos inativos ou antigos.
// ─────────────────────────────────────────────────────────────────────────────
router.post('/admin/grupos/sincronizar', adminAuth, async (req, res) => {
  try {
    const { rodarAtualizacao } = require('../scripts/atualizarGrupos');
    const { getBotSock }       = require('../bot');
    const sock = getBotSock ? getBotSock() : null;

    if (sock) {
      await rodarAtualizacao(sock);
      return res.json({ ok: true, mensagem: 'Sincronização e limpeza executadas com sucesso via WhatsApp.' });
    } else {
      const CarteiraGrupoModel = require('../models/CarteiraGrupo');
      const GrupoConfigModel   = require('../models/GrupoConfig');
      const resCarteira = await CarteiraGrupoModel.deleteMany({ idGrupo: { $not: /@g\.us$/ } });
      const resConfig   = await GrupoConfigModel.deleteMany({ idGrupo: { $not: /@g\.us$/ } });
      return res.json({
        ok: true,
        mensagem: 'Socket offline. Limpeza de JIDs inválidos concluída no MongoDB.',
        carteirasRemovidas: resCarteira.deletedCount,
        configsRemovidas: resConfig.deletedCount,
      });
    }
  } catch (err) {
    console.error('[API] POST /admin/grupos/sincronizar:', err);
    return res.status(500).json({ error: 'Erro ao sincronizar grupos: ' + err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/admin/broadcast
// Envia mensagem para todos os grupos ativos.
// Body: { mensagem }
// ─────────────────────────────────────────────────────────────────────────────
router.post('/admin/broadcast', adminAuth, async (req, res) => {
  try {
    const { mensagem } = req.body || {};
    if (!mensagem || typeof mensagem !== 'string' || !mensagem.trim())
      return res.status(400).json({ error: 'mensagem é obrigatória.' });
    if (mensagem.length > 4000)
      return res.status(400).json({ error: 'Mensagem muito longa (máx 4000 caracteres).' });

    const { sock: botSock } = require('../bot');
    if (!botSock)
      return res.status(503).json({ error: 'Bot não conectado.' });

    const grupos = await CarteiraGrupo.distinct('idGrupo');
    let enviados = 0, falhas = 0;

    for (const jid of grupos) {
      try {
        await botSock.sendMessage(jid, { text: mensagem.trim() });
        enviados++;
        await new Promise(r => setTimeout(r, 500));
      } catch { falhas++; }
    }

    return res.json({ ok: true, enviados, falhas });
  } catch (err) {
    console.error('[API] POST /admin/broadcast:', err);
    return res.status(500).json({ error: 'Erro interno.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/admin/grupo/:jid/export
// Exporta todos os dados de um grupo em JSON.
// ─────────────────────────────────────────────────────────────────────────────
router.get('/admin/grupo/:jid/export', adminAuth, async (req, res) => {
  try {
    const jid = decodeURIComponent(req.params.jid);
    if (!jid || jid.length > 200) return res.status(400).json({ error: 'JID inválido.' });

    const membros = await CarteiraGrupo.find({ idGrupo: jid }).lean();
    if (!membros.length) return res.status(404).json({ error: 'Nenhum dado encontrado para esse grupo.' });

    const jids = membros.map(m => m.idWhatsApp);
    const usuarios = await Usuario.find({ idWhatsApp: { $in: jids } })
      .select('idWhatsApp nome displayName username telefone warnings banido')
      .lean();
    const usuariosMap = Object.fromEntries(usuarios.map(u => [u.idWhatsApp, u]));

    const contratosClt = await ContratoTrabalho.find({
      idGrupo: jid,
      funcionarioAliases: { $in: jids },
      status: 'ativo',
    }).select('funcionarioJid funcionarioAliases cargo empresaNome').lean();
    const empregoCltPorJid = new Map();
    for (const contrato of contratosClt) {
      for (const identidade of contrato.funcionarioAliases || [contrato.funcionarioJid]) {
        empregoCltPorJid.set(identidade, contrato.cargo + ' — ' + contrato.empresaNome);
      }
    }

    const dados = membros.map(m => {
      const u = usuariosMap[m.idWhatsApp] || {};
      return {
        idWhatsApp:   m.idWhatsApp,
        nome:         nomeExibicaoSeguro({ ...m, ...u }, m.idWhatsApp),
        telefone:     telefoneExibicaoSeguro(u, m.idWhatsApp),
        xp:           m.xp       ?? 0,
        level:        m.level    ?? 1,
        gold:         m.gold     ?? 0,
        mensagens:    m.mensagens ?? 0,
        empregoAtual: empregoCltPorJid.get(m.idWhatsApp) || m.empregoAtual || null,
        banido:       !!u.banido,
      };
    });

    return res.json({
      idGrupo:     jid,
      exportadoEm: new Date(),
      totalMembros: dados.length,
      membros:      dados,
    });
  } catch (err) {
    console.error('[API] GET /admin/grupo/:jid/export:', err);
    return res.status(500).json({ error: 'Erro interno.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/admin/relacionamentos
// Lista todos os relacionamentos ativos (casadoCom no Usuario).
// ─────────────────────────────────────────────────────────────────────────────
router.get('/admin/relacionamentos', adminAuth, async (req, res) => {
  try {
    const comRelacionamento = await Usuario.find({
      casadoCom: { $exists: true, $ne: null, $ne: '' }
    }).select('idWhatsApp nome telefone casadoCom casadoTipo casadoDesde casadoNamoroDesde casadoCasamentoDesde casadoGrupo').lean();

    // Resolve os pares PN/LID pela camada central de identidade.
    const idsRelacionamento = comRelacionamento.map(u => u.idWhatsApp);
    const lidMaps = await resolveIdentityMappings(idsRelacionamento);
    const lidParaPn = Object.fromEntries(lidMaps.map(({ lid, pn }) => [lid, pn]));
    const pnParaLid = Object.fromEntries(lidMaps.map(({ pn, lid }) => [pn, lid]));

    // Índice por JID E por PN equivalente
    const porJid = new Map();
    for (const u of comRelacionamento) {
      porJid.set(u.idWhatsApp, u);
      const pn = lidParaPn[u.idWhatsApp];
      if (pn) porJid.set(pn, u);
    }

    // Detecta e limpa fantasmas
    const fantasmas = comRelacionamento.filter(u => {
      const parceiro = porJid.get(u.casadoCom);
      if (!parceiro) return true;
      const casadoComParceiro = parceiro.casadoCom;
      const lidEquivalente = pnParaLid[u.idWhatsApp] || lidParaPn[u.idWhatsApp];
      return casadoComParceiro !== u.idWhatsApp && casadoComParceiro !== lidEquivalente;
    });

    if (fantasmas.length) {
      const jidsFantasma = fantasmas.map(u => u.idWhatsApp);
      await Usuario.updateMany(
        { idWhatsApp: { $in: jidsFantasma } },
        { $unset: { casadoCom: '', casadoTipo: '', casadoDesde: '', casadoNamoroDesde: '', casadoCasamentoDesde: '' } }
      );
      console.log(`[Admin] Limpou ${fantasmas.length} relacionamento(s) fantasma(s).`);
    }

    // Só processa os válidos
    const validos = comRelacionamento.filter(u => {
      const parceiro = porJid.get(u.casadoCom);
      if (!parceiro) return false;
      const casadoComParceiro = parceiro.casadoCom;
      const lidEquivalente = pnParaLid[u.idWhatsApp] || lidParaPn[u.idWhatsApp];
      return casadoComParceiro === u.idWhatsApp || casadoComParceiro === lidEquivalente;
    });

    // Resolve nomes dos grupos
    const jidsGruposRel = [...new Set(comRelacionamento.map(u => u.casadoGrupo).filter(Boolean))];
    const nomesGruposRel = jidsGruposRel.length
      ? await CarteiraGrupo.aggregate([
          { $match: { idGrupo: { $in: jidsGruposRel } } },
          { $group: { _id: '$idGrupo', nomeCustom: { $max: '$nomeCustom' }, nomeGrupo: { $max: '$nomeGrupo' } } },
        ])
      : [];
    const nomesGruposRelMap = Object.fromEntries(
      nomesGruposRel.map(g => [g._id, nomeGrupo(g, g._id)])
    );

    // Resolve @lid → telefone real para todos os JIDs envolvidos
    const todosLidsRel = [...comRelacionamento.map(u => u.idWhatsApp), ...comRelacionamento.map(u => u.casadoCom)]
      .filter(j => j?.endsWith('@lid'));
    const lidMapsRel = await resolveIdentityMappings(todosLidsRel);
    const lidParaPnRel = Object.fromEntries(lidMapsRel.map(({ lid, pn }) => [lid, pn]));

    function telefoneExibicao(jid) {
      const pn = normalizarJid(lidParaPnRel[jid] || jid) || '';
      return pn.endsWith('@s.whatsapp.net') ? (extrairNumero(pn) || null) : null;
    }

    // Deduplica pares (A-B e B-A viram um só)
    const vistos = new Set();
    const relacionamentos = [];

    for (const u of validos) {
      const jidA  = u.idWhatsApp;
      const jidB  = u.casadoCom;
      const chave = [jidA, jidB].sort().join('|');
      if (vistos.has(chave)) continue;
      vistos.add(chave);

      const parceiro = porJid.get(jidB) || {};
      const [nomeA, nomeB] = await Promise.all([
        resolveDisplayName(jidA, null, {}, {
          preferredName: u.displayName || u.nome || u.username,
          fallback: 'Usuário',
        }),
        resolveDisplayName(jidB, null, {}, {
          preferredName: parceiro.displayName || parceiro.nome || parceiro.username,
          fallback: 'Usuário',
        }),
      ]);

      relacionamentos.push({
        jidA,
        jidB,
        nomeA,
        nomeB,
        telefoneA: telefoneExibicao(jidA),
        telefoneB: telefoneExibicao(jidB),
        tipo:      u.casadoTipo  || 'namoro',
        desde:     u.casadoDesde || null,
        namoroDesde: u.casadoNamoroDesde || null,
        casamentoDesde: u.casadoCasamentoDesde || null,
        idGrupo:   u.casadoGrupo || null,
        nomeGrupo: u.casadoGrupo
          ? (nomesGruposRelMap[u.casadoGrupo] || nomeGrupoFallback(u.casadoGrupo))
          : null,
        xp: 0,
      });
    }

    return res.json({ relacionamentos, fantasmasLimpos: fantasmas.length });
  } catch (err) {
    console.error('[API] GET /admin/relacionamentos:', err);
    return res.status(500).json({ error: 'Erro interno.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/admin/relacionamentos/encerrar
// Encerra um relacionamento entre dois usuários.
// Body: { jidA, jidB, idGrupo? }
// ─────────────────────────────────────────────────────────────────────────────
router.post('/admin/relacionamentos/encerrar', adminAuth, async (req, res) => {
  try {
    const { jidA, jidB } = req.body || {};
    if (!jidA || !jidB) return res.status(400).json({ error: 'jidA e jidB são obrigatórios.' });

    await Usuario.updateMany(
      { idWhatsApp: { $in: [jidA, jidB] } },
      { $unset: { casadoCom: '', casadoTipo: '', casadoDesde: '', casadoNamoroDesde: '', casadoCasamentoDesde: '' } }
    );

    return res.json({ ok: true });
  } catch (err) {
    console.error('[API] POST /admin/relacionamentos/encerrar:', err);
    return res.status(500).json({ error: 'Erro interno.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/admin/pets
// Lista todos os pets ativos no banco.
// ─────────────────────────────────────────────────────────────────────────────
router.get('/admin/pets', adminAuth, async (req, res) => {
  try {
    const carteirasComPet = await CarteiraGrupo.find({
      'pet.name': { $exists: true, $nin: [null, ''] },
    }).select('idWhatsApp idGrupo pet nomeCustom nome').lean();

    if (!carteirasComPet.length) return res.json({ pets: [] });

    const jids = [...new Set(carteirasComPet.map(c => c.idWhatsApp))];
    const usuarios = await Usuario.find({ idWhatsApp: { $in: jids } })
      .select('idWhatsApp nome displayName username telefone')
      .lean();
    const usuariosMap = Object.fromEntries(usuarios.map(u => [u.idWhatsApp, u]));

    const jidsGrupos = [...new Set(carteirasComPet.map(c => c.idGrupo))];
    const nomesGrupos = await CarteiraGrupo.aggregate([
      { $match: { idGrupo: { $in: jidsGrupos } } },
      { $group: { _id: '$idGrupo', nomeCustom: { $max: '$nomeCustom' }, nomeGrupo: { $max: '$nomeGrupo' } } },
    ]);
    const nomesGruposMap = Object.fromEntries(
      nomesGrupos.map(g => [g._id, nomeGrupo(g, g._id)])
    );

    const pets = await Promise.all(carteirasComPet.map(async c => {
      const u = usuariosMap[c.idWhatsApp] || {};
      const nomeDono = await resolveDisplayName(c.idWhatsApp, null, {}, {
        preferredName: u.displayName || u.nome || u.username,
        fallback: 'Usuário',
      });
      return {
        idDono: c.idWhatsApp,
        nomeDono,
        nome:      c.pet.name,
        tipo:      c.pet.type    || '?',
        rarity:    c.pet.rarity  || '?',
        hp:        c.pet.health  ?? 100,
        maxHp:     100,
        energia:   c.pet.energy  ?? 0,
        fome:      c.pet.fullness ?? 0,
        higiene:   c.pet.hygiene ?? 100,
        nivel:     c.pet.level   ?? 1,
        xp:        c.pet.xp      ?? 0,
        happiness: c.pet.happiness ?? 0,
        estagio:   c.pet.level >= 50 ? 'Lendário' : c.pet.level >= 25 ? 'Adulto' : c.pet.level >= 10 ? 'Jovem' : 'Filhote',
        acessorios: c.pet.accessories ?? [],
        idGrupo:   c.idGrupo,
        nomeGrupo: nomesGruposMap[c.idGrupo] || nomeGrupoFallback(c.idGrupo),
      };
    }));

    return res.json({ pets });
  } catch (err) {
    console.error('[API] GET /admin/pets:', err);
    return res.status(500).json({ error: 'Erro interno.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/admin/pets/curar
// Restaura HP do pet ao máximo.
// Body: { idDono, idGrupo? }
// ─────────────────────────────────────────────────────────────────────────────
router.post('/admin/pets/curar', adminAuth, async (req, res) => {
  try {
    const { idDono, idGrupo } = req.body || {};
    if (!idDono)  return res.status(400).json({ error: 'idDono é obrigatório.' });
    if (!idGrupo) return res.status(400).json({ error: 'idGrupo é obrigatório.' });

    const carteira = await CarteiraGrupo.findOne({ idWhatsApp: idDono, idGrupo });
    if (!carteira?.pet?.name) return res.status(404).json({ error: 'Pet não encontrado.' });

    carteira.pet.health    = 100;
    carteira.pet.energy    = 100;
    carteira.pet.happiness = Math.min(100, (carteira.pet.happiness ?? 0) + 20);
    await carteira.save();

    return res.json({ ok: true, health: carteira.pet.health, energy: carteira.pet.energy });
  } catch (err) {
    console.error('[API] POST /admin/pets/curar:', err);
    return res.status(500).json({ error: 'Erro interno.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/admin/pets/alimentar
// Zera a fome do pet.
// Body: { idDono, idGrupo? }
// ─────────────────────────────────────────────────────────────────────────────
router.post('/admin/pets/alimentar', adminAuth, async (req, res) => {
  try {
    const { idDono, idGrupo } = req.body || {};
    if (!idDono)  return res.status(400).json({ error: 'idDono é obrigatório.' });
    if (!idGrupo) return res.status(400).json({ error: 'idGrupo é obrigatório.' });

    const carteira = await CarteiraGrupo.findOne({ idWhatsApp: idDono, idGrupo });
    if (!carteira?.pet?.name) return res.status(404).json({ error: 'Pet não encontrado.' });

    carteira.pet.fullness  = 100;
    carteira.pet.happiness = Math.min(100, (carteira.pet.happiness ?? 0) + 10);
    await carteira.save();

    return res.json({ ok: true, fullness: carteira.pet.fullness });
  } catch (err) {
    console.error('[API] POST /admin/pets/alimentar:', err);
    return res.status(500).json({ error: 'Erro interno.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/user/telefone/:idWhatsApp
// Resolve @lid para telefone real pela camada central de identidade.
// Rota pública — não expõe dados sensíveis além do número formatado.
// ─────────────────────────────────────────────────────────────────────────────
router.get('/user/telefone/:idWhatsApp', auth, async (req, res) => {
  try {
    const idRaw = decodeURIComponent(req.params.idWhatsApp || '').trim().toLowerCase();
    const idProprio = String(req.user.idWhatsApp || '').trim().toLowerCase();
    if (!idProprio || idRaw !== idProprio) {
      return res.status(403).json({ error: 'Por privacidade, só é possível consultar o seu próprio número.' });
    }

    // Somente após a verificação de propriedade, resolve o número do próprio usuário.
    if (!idRaw.endsWith('@lid')) {
      const numero = idRaw.replace('@s.whatsapp.net', '').replace(/\D/g, '');
      return res.json({ telefone: numero || null });
    }

    // Consulta apenas o vínculo validado pelo módulo central.
    const identidade = await resolvePhoneAndJid(idRaw);
    const numero = identidade.pnJid ? extrairNumero(identidade.pnJid) : '';
    return res.json({ telefone: numero || null });

  } catch (err) {
    console.error('[API] GET /user/telefone/:idWhatsApp:', err);
    return res.status(500).json({ error: 'Erro interno.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/admin/contas
// Lista todos os usuários com conta cadastrada (username + email + telefone).
// ─────────────────────────────────────────────────────────────────────────────
router.get('/admin/contas', adminAuth, contasAuth, async (req, res) => {
  try {
    const contas = await Usuario.find({
      username: { $exists: true, $ne: null },
    })
      .select('idWhatsApp nome displayName telefone username email createdAt')
      .sort({ createdAt: -1 })
      .lean();

    const contasExibicao = contas.map(conta => ({
      ...conta,
      nome: nomeExibicaoSeguro(conta, conta.idWhatsApp),
      telefone: telefoneExibicaoSeguro(conta, conta.idWhatsApp),
    }));
    return res.json({ contas: contasExibicao });
  } catch (err) {
    console.error('[API] GET /admin/contas:', err);
    return res.status(500).json({ error: 'Erro interno.' });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// DELETE /api/auth/conta
// Apaga os dados de conta do usuário (mantém dados do jogo).
// ─────────────────────────────────────────────────────────────────────────────
router.delete('/auth/conta', auth, async (req, res) => {
  if (req.user.tokenType === 'profile') return res.status(403).json({ error: 'Entre com usuário/email e senha para apagar a conta.' });
  try {
    const idWhatsApp = req.user.idWhatsApp;

    await Usuario.findOneAndUpdate(
      { idWhatsApp },
      { $unset: { username: '', passwordHash: '', email: '' }, $inc: { tokenVersion: 1 } }
    );

    const idsOtp = await resolverIdentidadesUsuario(idWhatsApp);
    await OtpCadastro.deleteMany({ idWhatsApp: { $in: idsOtp } });

    return res.json({ ok: true });
  } catch (err) {
    console.error('[API] DELETE /auth/conta:', err);
    return res.status(500).json({ error: 'Erro interno.' });
  }
});

// ─── Moderação PPP: somente sessões administrativas autenticadas ──────────────
const { createAdminBillingRouter } = require('./api.admin.billing');
router.use('/admin/billing', createAdminBillingRouter({
  adminAuth,
  getBotSock: () => {
    try {
      const botModule = require.cache[require.resolve('../bot')];
      return botModule?.exports?.getBotSock?.() || null;
    } catch { return null; }
  },
}));
const { createAdminPppRouter } = require('./api.admin.ppp');
router.use('/admin/ppp', createAdminPppRouter({
  adminAuth,
  getBotSock: () => {
    try {
      const botModule = require.cache[require.resolve('../bot')];
      return botModule?.exports?.getBotSock?.() || null;
    } catch { return null; }
  },
}));

// ─── PPP: rotas da aplicação web, protegidas pela sessão principal ───────────
const { createPppRouter } = require('./api.ppp');
router.use('/ppp', auth, createPppRouter({
  getBotSock: () => {
    try {
      const botModule = require.cache[require.resolve('../bot')];
      return botModule?.exports?.getBotSock?.() || null;
    } catch { return null; }
  },
}));

// ─── OBRIGATÓRIO: Mantém a exportação do router como a última linha ───────────
module.exports = router;