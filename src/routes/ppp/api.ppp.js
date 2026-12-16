'use strict';

const express = require('express');
const rateLimit = require('express-rate-limit');
const PPPPerfilDefault = require('../../models/ppp/PPPPerfil');
const PPPAcaoDefault = require('../../models/ppp/PPPAcao');
const PPPMatchDefault = require('../../models/ppp/PPPMatch');
const PPPDenunciaDefault = require('../../models/ppp/PPPDenuncia');
const UsuarioDefault = require('../../models/accounts/Usuario');
const {
  PppApiError,
  fail,
  aliasesDaSessao,
  obterSocket,
  obterContextoGrupo,
  exigirMembro,
  exigirPerfilMembro,
  exigirIdentidadeNaRede,
  perfilDoDono,
  perfilCompativel,
  bloqueioEntre,
  idsDoPerfil,
  validarCamposPerfil,
  gerarCodigoPPP,
} = require('./ppp-api.shared.js');
const { listarDescoberta, listarMatches, obterResumo } = require('./ppp-api.discovery.js');
const { attachPppMutationRoutes, processarFotoPPP } = require('./api.ppp.mutations.js');
const { fetchBuffer: fetchImageBuffer } = require('../../fetchurl');

const { normalizarJidUsuario } = require('../../utils/identity/identity');

function codeFrom(value) {
  const code = String(value || '').trim().toUpperCase();
  if (!/^[A-F0-9]{8}$/.test(code)) fail(400, 'O código PPP precisa ter 8 caracteres hexadecimais.', 'INVALID_PROFILE_CODE');
  return code;
}

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function queryOwnedProfile(PPPPerfil, code, aliases) {
  return PPPPerfil.findOne({
    codigo: code,
    ativo: true,
    $or: [
      { userJid: { $in: aliases } },
      { identificadores: { $in: aliases } },
    ],
  });
}

function queryOwnedActiveProfile(PPPPerfil, aliases) {
  return PPPPerfil.findOne({
    ativo: true,
    $or: [
      { userJid: { $in: aliases } },
      { identificadores: { $in: aliases } },
    ],
  });
}

function queryOwnedProfiles(PPPPerfil, aliases) {
  return PPPPerfil.find({
    ativo: true,
    $or: [
      { userJid: { $in: aliases } },
      { identificadores: { $in: aliases } },
    ],
  }).sort({ updatedAt: -1 });
}

async function assertProfileSlotAvailable(PPPPerfil, aliases) {
  const existing = await queryOwnedActiveProfile(PPPPerfil, aliases).lean();
  if (existing) {
    fail(
      409,
      'Este número já possui um perfil PPP universal ativo. Cada número pode ter apenas um perfil em toda a rede. Use a edição para alterar o cadastro existente.',
      'PROFILE_ALREADY_EXISTS'
    );
  }
}

async function profilesVisibleToOwner(PPPPerfil, aliases, sock) {
  await exigirIdentidadeNaRede(sock, aliases);
  const documents = await queryOwnedProfiles(PPPPerfil, aliases).lean();
  return documents.map(perfilDoDono);
}

function validarCadastroPerfil(body = {}, { photoProvided = false } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    fail(400, 'O corpo do cadastro é inválido.', 'INVALID_BODY');
  }
  return validarCamposPerfil({}, body, { creating: true, photoProvided });
}

async function exigirFotoWhatsApp(sock, aliases, downloadImage = fetchImageBuffer) {
  const indisponivel = () => fail(
    422,
    'O Tico não conseguiu obter sua foto do WhatsApp. Verifique se sua foto está visível para seus contactos ou envie uma foto personalizada.',
    'WHATSAPP_PHOTO_UNAVAILABLE'
  );
  if (typeof sock?.profilePictureUrl !== 'function' || typeof downloadImage !== 'function') indisponivel();

  for (const jid of [...new Set((aliases || []).filter(value => typeof value === 'string' && value))]) {
    try {
      const url = await sock.profilePictureUrl(jid, 'image');
      if (!url) continue;
      const parsed = new URL(url);
      const hostPermitido = parsed.hostname === 'whatsapp.net'
        || parsed.hostname.endsWith('.whatsapp.net')
        || parsed.hostname.endsWith('.fbcdn.net');
      if (parsed.protocol !== 'https:' || !hostPermitido) continue;
      const image = await downloadImage(parsed.toString(), {
        timeout: 10_000,
        maxBytes: 6 * 1024 * 1024,
        allowedHosts: ['.whatsapp.net', '.fbcdn.net'],
      });
      if (!Buffer.isBuffer(image) || !image.length) continue;
      await processarFotoPPP(image);
      return true;
    } catch {
      // A foto pode estar privada, ausente ou inacessível para este identificador.
    }
  }
  indisponivel();
}

async function processarImagemDoCadastro(dataUrl) {
  const match = typeof dataUrl === 'string'
    ? dataUrl.match(/^data:image\/(?:jpeg|png|webp|heif|avif|tiff|gif);base64,([A-Za-z0-9+/=]+)$/i)
    : null;
  if (!match) fail(400, 'Envie uma imagem válida em formato JPEG, PNG ou WebP.', 'INVALID_PHOTO');
  const input = Buffer.from(match[1], 'base64');
  if (!input.length || input.length > 768 * 1024) {
    fail(413, 'A imagem enviada é muito grande. Reduza o tamanho e tente novamente.', 'PHOTO_TOO_LARGE');
  }
  return processarFotoPPP(input);
}

async function obterFotoWhatsAppPPP(sock, aliases, downloadImage = fetchImageBuffer) {
  if (typeof sock?.profilePictureUrl !== 'function' || typeof downloadImage !== 'function') return null;
  for (const jid of [...new Set((aliases || []).filter(value => typeof value === 'string' && value))]) {
    try {
      const url = await sock.profilePictureUrl(jid, 'image');
      if (!url) continue;
      const parsed = new URL(url);
      const hostPermitido = parsed.hostname === 'whatsapp.net' || parsed.hostname.endsWith('.whatsapp.net') || parsed.hostname.endsWith('.fbcdn.net');
      if (parsed.protocol !== 'https:' || !hostPermitido) continue;
      const image = await downloadImage(parsed.toString(), { timeout: 10_000, maxBytes: 6 * 1024 * 1024, allowedHosts: ['.whatsapp.net', '.fbcdn.net'] });
      if (Buffer.isBuffer(image) && image.length) return await processarFotoPPP(image);
    } catch { /* A foto pode ter sido ocultada ou removida depois do cadastro. */ }
  }
  return null;
}

function createPppRouter(options = {}) {
  const router = express.Router();
  const PPPPerfil = options.PPPPerfil || PPPPerfilDefault;
  const PPPAcao = options.PPPAcao || PPPAcaoDefault;
  const PPPMatch = options.PPPMatch || PPPMatchDefault;
  const PPPDenuncia = options.PPPDenuncia || PPPDenunciaDefault;
  const Usuario = options.Usuario || UsuarioDefault;
  const getBotSock = options.getBotSock || (() => {
    try {
      const botModule = require.cache[require.resolve('../bot')];
      return botModule?.exports?.getBotSock?.() || null;
    } catch { return null; }
  });

  router.use(rateLimit({
    windowMs: 60 * 1000,
    limit: 90,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Muitas solicitações PPP. Aguarde um minuto e tente novamente.' },
  }));

  router.use(asyncRoute(async (req, res, next) => {
    if (req.user?.tokenType === 'profile') {
      return res.status(403).json({ error: 'Entre com usuário e senha para acessar o PPP pelo site.' });
    }
    const account = await Usuario.findOne({ idWhatsApp: req.user.idWhatsApp })
      .select('banido').lean();
    if (!account || account.banido) {
      return res.status(403).json({ error: 'Esta conta não pode acessar o PPP.' });
    }
    req.pppAliases = await aliasesDaSessao(req.user.idWhatsApp);
    req.pppSock = await obterSocket(getBotSock);
    return next();
  }));

  router.get('/', asyncRoute(async (req, res) => {
    const profiles = await profilesVisibleToOwner(PPPPerfil, req.pppAliases, req.pppSock);
    const rawProfiles = await queryOwnedProfiles(PPPPerfil, req.pppAliases).lean();
    const activeProfiles = rawProfiles.filter(profile => profiles.some(item => item.code === profile.codigo));
    const summary = await obterResumo({ profiles: activeProfiles });
    return res.json({
      ok: true,
      profiles,
      summary,
      safety: {
        ageBands: ['13-17', '18+'],
        ageIsSelfDeclared: true,
        adultFieldsRestricted: true,
        contactRequiresMutualConsent: true,
        phoneVisibleByDefault: false,
        universalProfile: true,
        profileScope: 'global',
        networkMembershipRequired: true,
      },
    });
  }));

  router.get('/groups', asyncRoute(async (req, res) => {
    if (typeof req.pppSock.groupFetchAllParticipating !== 'function') {
      fail(503, 'Não foi possível listar os grupos disponíveis no WhatsApp.', 'GROUP_LIST_UNAVAILABLE');
    }
    let groups;
    try { groups = await req.pppSock.groupFetchAllParticipating(); }
    catch { fail(503, 'Não foi possível consultar seus grupos do WhatsApp.', 'GROUP_LIST_UNAVAILABLE'); }
    const result = [];
    for (const [groupId, cached] of Object.entries(groups || {})) {
      if (cached?.id && cached.id !== groupId) continue;
      try {
        const { metadata, membros } = await obterContextoGrupo(req.pppSock, groupId);
        if (!req.pppAliases.some(id => membros.has(id))) continue;
        result.push({
          id: groupId,
          name: metadata.subject || cached?.subject || 'Grupo do WhatsApp',
          participantCount: membros.size,
        });
      } catch {
        // Grupos sem metadados válidos não podem ser usados para cadastro.
      }
    }
    result.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    return res.json({ groups: result });
  }));

  router.get('/profiles', asyncRoute(async (req, res) => {
    const profiles = await profilesVisibleToOwner(PPPPerfil, req.pppAliases, req.pppSock);
    return res.json({ profiles });
  }));

  router.post('/profiles', asyncRoute(async (req, res) => {
    await exigirIdentidadeNaRede(req.pppSock, req.pppAliases);
    await assertProfileSlotAvailable(PPPPerfil, req.pppAliases);
    const payload = req.body || {};
    const imageData = payload.image;
    const profileInput = { ...payload };
    delete profileInput.image;
    if (imageData !== undefined && typeof imageData !== 'string') {
      fail(400, 'A foto enviada possui um formato inválido.', 'INVALID_PHOTO');
    }
    const fields = validarCadastroPerfil(profileInput, { photoProvided: imageData !== undefined });
    let customPhoto;
    if (fields.fotoTipo === 'custom') {
      customPhoto = await processarImagemDoCadastro(imageData);
    } else {
      if (imageData !== undefined) {
        fail(400, 'Envie uma foto personalizada apenas quando essa opção estiver selecionada.', 'UNEXPECTED_PHOTO');
      }
      await exigirFotoWhatsApp(req.pppSock, req.pppAliases);
    }

    let created = null;
    for (let attempt = 0; attempt < 4 && !created; attempt++) {
      try {
        created = await PPPPerfil.create({
          userJid: normalizarJidUsuario(req.user.idWhatsApp),
          identificadores: req.pppAliases,
          codigo: gerarCodigoPPP(),
          ...fields,
          ...(customPhoto ? { fotoCustom: customPhoto } : {}),
        });
      } catch (error) {
        if (error?.code === 11000 && attempt < 3) continue;
        if (error?.code === 11000) fail(409, 'Este número já possui um perfil PPP ativo.', 'PROFILE_ALREADY_EXISTS');
        throw error;
      }
    }
    return res.status(201).json({ profile: perfilDoDono(created) });
  }));

  router.get('/profiles/:code/photo', asyncRoute(async (req, res) => {
    const code = codeFrom(req.params.code);
    const profile = await PPPPerfil.findOne({ codigo: code, ativo: true }).select('+fotoCustom').lean();
    if (!profile) fail(404, 'Foto PPP não encontrada.', 'PHOTO_NOT_FOUND');

    const isOwner = idsDoPerfil(profile).some(id => req.pppAliases.includes(id));
    await exigirIdentidadeNaRede(req.pppSock, req.pppAliases);
    await exigirIdentidadeNaRede(req.pppSock, idsDoPerfil(profile));
    if (!isOwner) {
      const own = await queryOwnedActiveProfile(PPPPerfil, req.pppAliases).lean();
      if (!own || !perfilCompativel(own, profile) || bloqueioEntre(own, profile)) {
        fail(404, 'Foto PPP não encontrada.', 'PHOTO_NOT_FOUND');
      }
    }
    const photo = profile.fotoCustom;
    let buffer = Buffer.isBuffer(photo) ? photo : (photo?.buffer ? Buffer.from(photo.buffer) : null);
    if (profile.fotoTipo === 'whatsapp') buffer = await obterFotoWhatsAppPPP(req.pppSock, idsDoPerfil(profile));
    if (!Buffer.isBuffer(buffer) || !buffer.length) fail(404, 'Este perfil não possui uma foto PPP disponível.', 'PHOTO_NOT_FOUND');
    res.set({ 'Content-Type': 'image/webp', 'Content-Length': String(buffer.length), 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
    return res.send(buffer);
  }));

  router.patch('/profiles/:code', asyncRoute(async (req, res) => {
    const code = codeFrom(req.params.code);
    const profile = await queryOwnedProfile(PPPPerfil, code, req.pppAliases);
    if (!profile) fail(404, 'Perfil PPP não encontrado.', 'PROFILE_NOT_FOUND');
    await exigirPerfilMembro(req.pppSock, profile, req.pppAliases);
    const fields = validarCamposPerfil(profile, req.body || {});
    if (!Object.keys(fields).length) fail(400, 'Nenhuma alteração válida foi enviada.', 'EMPTY_UPDATE');
    Object.assign(profile, fields);
    if (fields.fotoTipo && fields.fotoTipo !== 'custom') {
      profile.set('fotoCustom', undefined);
      profile.markModified('fotoCustom');
    }
    await profile.save();
    return res.json({ profile: perfilDoDono(profile) });
  }));

  router.delete('/profiles/:code', asyncRoute(async (req, res) => {
    const code = codeFrom(req.params.code);
    const profile = await queryOwnedProfile(PPPPerfil, code, req.pppAliases);
    if (!profile) fail(404, 'Perfil PPP não encontrado.', 'PROFILE_NOT_FOUND');
    await exigirPerfilMembro(req.pppSock, profile, req.pppAliases);
    await Promise.all([
      PPPAcao.deleteMany({ $or: [{ avaliadorPerfilCodigo: code }, { perfilCodigo: code }] }),
      PPPMatch.deleteMany({ $or: [{ codigoA: code }, { codigoB: code }] }),
      PPPDenuncia.deleteMany({ perfilCodigo: code }),
      PPPPerfil.deleteOne({ _id: profile._id }),
    ]);
    return res.json({ ok: true, deleted: true });
  }));

  router.get('/discovery', asyncRoute(async (req, res) => {
    const code = codeFrom(req.query.profileCode);
    const source = await queryOwnedProfile(PPPPerfil, code, req.pppAliases);
    if (!source) fail(404, 'Perfil PPP não encontrado.', 'PROFILE_NOT_FOUND');
    const rawLimit = Number(req.query.limit || 24);
    const limit = Number.isInteger(rawLimit) ? Math.min(60, Math.max(1, rawLimit)) : 24;
    const result = await listarDescoberta({
      source, aliases: req.pppAliases, sock: req.pppSock, limit,
    });
    return res.json(result);
  }));

  router.get('/matches', asyncRoute(async (req, res) => {
    const profiles = await queryOwnedProfiles(PPPPerfil, req.pppAliases).lean();
    const matches = await listarMatches({ profiles, aliases: req.pppAliases, sock: req.pppSock, Usuario });
    return res.json({ matches });
  }));

  attachPppMutationRoutes(router, { PPPPerfil, PPPAcao, PPPMatch, PPPDenuncia, codeFrom, queryOwnedProfile, queryOwnedProfiles });

  router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error instanceof PppApiError) {
      return res.status(error.status).json({ error: error.message, code: error.code });
    }
    if (error?.name === 'ValidationError') {
      return res.status(400).json({ error: 'Os dados enviados não passaram pela validação do PPP.' });
    }
    if (error?.code === 11000) {
      return res.status(409).json({ error: 'Esta operação já foi registada.' });
    }
    console.error('[API PPP] Erro não tratado:', error?.stack || error?.message || error);
    return res.status(500).json({ error: 'Não foi possível concluir a operação PPP.' });
  });

  return router;
}

module.exports = { createPppRouter, codeFrom, queryOwnedProfile, queryOwnedActiveProfile, queryOwnedProfiles, assertProfileSlotAvailable, validarCadastroPerfil, exigirFotoWhatsApp, obterFotoWhatsAppPPP };
