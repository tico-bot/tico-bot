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
const LidMapping = require('../models/LidMapping');
const ContratoTrabalho = require('../models/trabalho/ContratoTrabalho');
const JogoRequest   = require('../models/JogoRequest');
const { normalizarJid, normalizarJidUsuario, normalizarJidComDominio, extrairNumero, resolveIdentityAliases, resolveIdentityMappings, gerarVariantesTelefone, gerarJidsTelefone: gerarJidsTelefoneCentral, resolvePhoneAndJid } = require('../utils/identity');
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
const { createAdminUserDirectory, selecionarCarteiraGrupo } = require('../services/tico-admin-user-directory');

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

/** Ações administrativas usam exclusivamente equivalências verificadas atuais. */
async function resolverIdentidadesAdminUsuario(rawId) {
  const id = normalizarJidUsuario(rawId);
  return id ? resolveIdentityAliases([id], { verifiedOnly: true }) : [];
}

/** Protege as operações que delegam ao helper econômico legado, cujo
 * resolvedor também descobre variantes de telefone não verificadas. */
async function validarEscopoCarteiraAdmin(id, idGrupo) {
  const permitidos = await resolverIdentidadesAdminUsuario(id);
  if (!permitidos.length) return false;
  const legados = await resolverJidsEquivalentes(id);
  const extras = legados.filter(jid => !permitidos.includes(jid));
  return !extras.length || !await CarteiraGrupo.exists({
    idWhatsApp: { $in: extras }, idGrupo,
  });
}

async function resolverIdWhatsApp(rawId, idGrupo) {
  const ids = await resolverIdentidadesAdminUsuario(rawId);
  if (!ids.length) return null;
  const filtro = { idWhatsApp: { $in: ids }, idGrupo };
  if (ids.length === 1) {
    const carteira = await CarteiraGrupo.findOne(filtro).select('idWhatsApp').lean();
    return carteira?.idWhatsApp || ids[0];
  }
  const carteiras = await CarteiraGrupo.find(filtro).select('idWhatsApp xp mensagens updatedAt').lean();
  return selecionarCarteiraGrupo(carteiras, ids[0])?.idWhatsApp || ids[0];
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
router.use('/public', require('./api.public.plans').createPublicPlansRouter());
router.use('/public', require('./api.public.commands').createPublicCommandsRouter());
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

// A busca incremental tem limites próprios; não consome a quota de login
// nem modifica a proteção por IP das outras rotas administrativas.
const adminDirectory = createAdminUserDirectory({
  Usuario, CarteiraGrupo, ContratoTrabalho, LidMapping,
  calcularLevel, nomeGrupo, nomeGrupoFallback,
});
const rateLimitAdminBuscaIp = rateLimit({
  windowMs: 60_000, max: 180,
  keyGenerator: req => ipKeyGenerator(req.ip || '0.0.0.0'),
  standardHeaders: true, legacyHeaders: false,
  handler: (_req, res) => res.status(429).json({ error: 'Muitas pesquisas. Aguarde um minuto.' }),
});
const rateLimitAdminBusca = rateLimit({
  windowMs: 60_000, max: 90,
  keyGenerator: req => req.admin?.idWhatsApp || ipKeyGenerator(req.ip || '0.0.0.0'),
  standardHeaders: true, legacyHeaders: false,
  handler: (_req, res) => res.status(429).json({ error: 'Muitas pesquisas. Aguarde um minuto.' }),
});
require('./api/admin-user-search')(router, {
  directory: adminDirectory, adminAuth,
  ipLimiter: rateLimitAdminBuscaIp, adminLimiter: rateLimitAdminBusca,
});
// As rotas administrativas preexistentes conservam a proteção global.
router.use('/admin', rateLimitAdmin);

const bcrypt = require('bcryptjs');

const OtpCadastro = require('../models/OtpCadastro');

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

// POST /api/auth/login — aceita nome de usuário, email ou telefone.
const DUMMY_PASSWORD_HASH = '$2b$12$/4C5HRX7b/TVqpPzstGPw.wUkn2e0b9OV6Mq3PK2.7M6cch4DWKw.';

// Registrar no mesmo router preserva a ordem e os middlewares de cada rota.
require('./api/sessao')(router, {
  crypto,
  jwt,
  AuthToken,
  Usuario,
  normalizarJidUsuario,
  extrairNumero,
  resolveIdentityMappings,
  getJwtSecret,
  parseNumeroWhatsApp,
  encontrarUsuarioPorNumero,
});
require('./api/ranking')(router, {
  Usuario,
  CarteiraGrupo,
  resolveIdentityMappings,
  validarNomeExibicao,
  dadosPublicosUsuario,
  calcularLevel,
  nomeGrupo,
});
require('./api/perfil')(router, {
  Usuario,
  CarteiraGrupo,
  ContratoTrabalho,
  normalizarJidUsuario,
  extrairNumero,
  resolveIdentityMappings,
  resolvePhoneAndJid,
  validarNomeExibicao,
  mapParaObjeto,
  calcularTotalMensagens,
  calcularTotalAcumulado,
  nomeExibicaoSeguro,
  telefoneExibicaoSeguro,
  calcularLevel,
  nomeGrupo,
  nomeGrupoFallback,
  gerarJidsTelefone,
  resolverJidsEquivalentes,
  resolverIdentidadesUsuario,
  auth,
});
require('./api/suporte')(router, { auth, accountAuth, adminAuth, adminDirectory });
require('./api/preferencias')(router, { Usuario, resolveIdentityAliases, authInput, auth });
require('./api/social')(router, {
  Usuario,
  Follow,
  UserBlock,
  SocialReport,
  nomeExibicaoSeguro,
  auth,
  optionalAuth,
  accountAuth,
  findSocialProfile,
  deduplicarPerfisSocial,
  registrarNotificacao,
});
require('./api/notas')(router, {
  Usuario,
  Follow,
  UserBlock,
  Notification,
  Note,
  NoteReply,
  NoteLike,
  nomeExibicaoSeguro,
  auth,
  accountAuth,
});
require('./api/notificacoes')(router, {
  Usuario,
  Follow,
  Notification,
  CarteiraGrupo,
  ContratoTrabalho,
  nomeExibicaoSeguro,
  nomeGrupo,
  nomeGrupoFallback,
  resolverIdentidadesUsuario,
  auth,
  accountAuth,
  findSocialProfile,
  registrarNotificacao,
});
require('./api/admin-contas')(router, {
  adminDirectory,
  crypto,
  jwt,
  Usuario,
  CarteiraGrupo,
  ContratoTrabalho,
  normalizarJidUsuario,
  resolveIdentityAliases,
  mapParaObjeto,
  somarMap,
  nomeExibicaoSeguro,
  telefoneExibicaoSeguro,
  calcularLevel,
  nomeGrupo,
  nomeGrupoFallback,
  getJwtSecret,
  CONTAS_KEY,
  ADMIN_BOOTSTRAP_EMAIL,
  ADMIN_BOOTSTRAP_PHONE,
  compararChaveSegura,
  adminAuth,
  rateLimitAdminLoginIdentificador,
  bcrypt,
  DUMMY_PASSWORD_HASH,
});
require('./api/admin-saldos')(router, {
  Usuario,
  CarteiraGrupo,
  normalizarJidUsuario,
  getCarteira,
  transferirGold,
  mapParaObjeto,
  resolverJidsEquivalentes: resolverIdentidadesAdminUsuario,
  resolverIdentidadesUsuario: resolverIdentidadesAdminUsuario,
  resolverIdWhatsApp,
  validarEscopoCarteiraAdmin,
  adminAuth,
});
require('./api/admin-grupos')(router, {
  Usuario,
  CarteiraGrupo,
  resolveIdentityMappings,
  nomeExibicaoSeguro,
  telefoneExibicaoSeguro,
  adminAuth,
});
require('./api/admin-auditoria')(router, {
  Usuario,
  CarteiraGrupo,
  resolveDisplayName,
  listarIncidentesAuditoria,
  obterEventosAuditoria,
  parseTimelineLimit,
  parseTimelineCursor,
  resolverIdWhatsApp,
  adminAuth,
});
require('./api/jogos')(router, {
  crypto,
  CarteiraGrupo,
  JogoRequest,
  getCarteira,
  alterarGold,
  formatarSaldo,
  rateLimit,
  ipKeyGenerator,
  criarRouterMinas,
  nomeGrupo,
  nomeGrupoFallback,
  resolverIdentidadesUsuario,
  auth,
});
require('./api/admin-inventario')(router, {
  Usuario,
  CarteiraGrupo,
  resolverDestinoInventarioAdmin,
  listarInventarioAdmin,
  resolverIdentidadesUsuario: resolverIdentidadesAdminUsuario,
  resolverIdWhatsApp,
  adminAuth,
});
require('./api/autenticacao')(router, {
  crypto,
  jwt,
  Usuario,
  normalizarJidUsuario,
  normalizarJidComDominio,
  resolveIdentityMappings,
  authInput,
  rateLimit,
  ipKeyGenerator,
  gerarVariantesNumero,
  getJwtSecret,
  auth,
  bcrypt,
  OtpCadastro,
  parseNumeroWhatsApp,
  encontrarUsuarioPorNumero,
  DUMMY_PASSWORD_HASH,
});
require('./api/admin-membros')(router, {
  Usuario,
  CarteiraGrupo,
  ContratoTrabalho,
  nomeExibicaoSeguro,
  telefoneExibicaoSeguro,
  adminAuth,
});
require('./api/admin-relacionamentos')(router, {
  Usuario,
  CarteiraGrupo,
  normalizarJid,
  extrairNumero,
  resolveIdentityMappings,
  resolveDisplayName,
  nomeGrupo,
  nomeGrupoFallback,
  adminAuth,
});
require('./api/admin-pets')(router, { Usuario, CarteiraGrupo, resolveDisplayName, nomeGrupo, nomeGrupoFallback, adminAuth });
const { createStickerGallery } = require('../services/tico-media/sticker-gallery');
const stickerGallery = createStickerGallery();
require('./api/contas')(router, {
  withdrawGallery: stickerGallery.withdrawAccount,
  Usuario,
  extrairNumero,
  resolvePhoneAndJid,
  nomeExibicaoSeguro,
  telefoneExibicaoSeguro,
  resolverIdentidadesUsuario,
  auth,
  adminAuth,
  contasAuth,
  OtpCadastro,
});


// A API pode ser carregada sem iniciar o processo do bot.
function getBotSock() {
  return require.cache[require.resolve('../bot')]?.exports?.getBotSock?.() ?? null;
}

const { createAdminBillingRouter } = require('./api.admin.billing');
router.use('/admin/billing', createAdminBillingRouter({
  adminAuth,
  getBotSock,
}));
const { createAdminPppRouter } = require('./api.admin.ppp');
router.use('/admin/ppp', createAdminPppRouter({
  adminAuth,
  getBotSock,
}));

// ─── PPP: rotas da aplicação web, protegidas pela sessão principal ───────────
const { createPppRouter } = require('./api.ppp');
router.use('/ppp', auth, createPppRouter({
  getBotSock,
}));

// ─── OBRIGATÓRIO: Mantém a exportação do router como a última linha ───────────
const { createGroupPanelRouter } = require('./api/group-panel');
router.use('/group-panel', createGroupPanelRouter({ auth, getBotSock, Usuario, getJwtSecret }));
const { createCheckoutRouter } = require('./api/checkout');
router.use('/checkout', createCheckoutRouter({ auth, accountAuth, getBotSock, Usuario }));
const { createStudioRouter } = require('./api/studio');
const { createStickerGalleryRouter, createAdminStickerGalleryRouter } = require('./api/sticker-gallery');
router.use('/studio', createStudioRouter({ auth, Usuario, getBotSock, gallery: stickerGallery }));
router.use('/gallery', createStickerGalleryRouter({ auth, Usuario, getBotSock, gallery: stickerGallery }));
const { createAgendaRouter } = require('./api/agenda');
router.use('/agenda', createAgendaRouter({ auth, Usuario }));
const { createProgressRouter } = require('./api/progress');
router.use('/progress',createProgressRouter({auth,Usuario,getBotSock}));
router.use('/admin/stickers', createAdminStickerGalleryRouter({ adminAuth, gallery: stickerGallery }));

module.exports = router;
