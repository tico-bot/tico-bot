'use strict';

const express = require('express');
const PPPPerfilDefault = require('../../models/ppp/PPPPerfil');
const PPPDenunciaDefault = require('../../models/ppp/PPPDenuncia');
const PPPMatchDefault = require('../../models/ppp/PPPMatch');
const sharp = require('sharp');
const { fetchBuffer: fetchImageBuffer } = require('../../fetchurl');
const { idsDoPerfil } = require('./ppp-api.shared.js');

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function normalizarCodigo(value) {
  const code = String(value || '').trim().toUpperCase();
  return /^[A-F0-9]{8}$/.test(code) ? code : null;
}

function escaparRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function perfilPublicoAdmin(profile) {
  if (!profile) return null;
  return {
    code: profile.codigo,
    name: profile.nome || 'Sem nome',
    age: Number(profile.idade) || null,
    ageBand: profile.faixaEtaria || null,
    bio: profile.bio || '',
    sex: profile.sexo || null,
    gender: profile.genero || null,
    genderOther: profile.generoOutro || '',
    orientation: profile.orientacaoSexual || null,
    preference: profile.preferenciaGenero || 'todos',
    ageSearchMin: profile.idadeBuscaMin ?? null,
    ageSearchMax: profile.idadeBuscaMax ?? null,
    contactAllowed: profile.permitirContato === true,
    photoType: profile.fotoTipo || 'none',
    active: profile.ativo === true,
    createdAt: profile.createdAt || null,
    updatedAt: profile.updatedAt || null,
    blockedAt: profile.bloqueioAdminEm || null,
  };
}

function createAdminPppRouter(options = {}) {
  const router = express.Router();
  const adminAuth = options.adminAuth;
  const PPPPerfil = options.PPPPerfil || PPPPerfilDefault;
  const PPPDenuncia = options.PPPDenuncia || PPPDenunciaDefault;
  const PPPMatch = options.PPPMatch || PPPMatchDefault;
  const getBotSock = options.getBotSock || (() => null);
  const downloadPhoto = options.fetchBuffer || fetchImageBuffer;
  const normalizePhoto = options.normalizePhoto || (buffer => sharp(buffer, { limitInputPixels: 40_000_000 })
    .rotate()
    .resize(640, 640, { fit: 'cover', withoutEnlargement: true })
    .webp({ quality: 80, effort: 4 })
    .toBuffer());

  if (typeof adminAuth !== 'function') {
    throw new TypeError('A autenticação administrativa é obrigatória para o PPP.');
  }

  router.use(adminAuth);

  router.get('/summary', asyncRoute(async (req, res) => {
    const [profilesTotal, profilesActive, reportsTotal, reportsPending] = await Promise.all([
      PPPPerfil.countDocuments({}),
      PPPPerfil.countDocuments({ ativo: true }),
      PPPDenuncia.countDocuments({}),
      PPPDenuncia.countDocuments({ status: 'pendente' }),
    ]);
    return res.json({
      profilesTotal,
      profilesActive,
      profilesBlocked: Math.max(0, profilesTotal - profilesActive),
      reportsTotal,
      reportsPending,
    });
  }));

  router.get('/reports', asyncRoute(async (req, res) => {
    const status = String(req.query.status || 'pendente').toLowerCase();
    const allowed = ['pendente', 'analisada', 'descartada', 'todas'];
    if (!allowed.includes(status)) {
      return res.status(400).json({ error: 'Filtro de denúncias inválido.' });
    }
    const rawLimit = Number(req.query.limit || 50);
    const limit = Number.isInteger(rawLimit) ? Math.min(100, Math.max(1, rawLimit)) : 50;
    const filter = status === 'todas' ? {} : { status };
    const reports = await PPPDenuncia.find(filter)
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();
    const codes = [...new Set(reports.map(item => item.perfilCodigo).filter(Boolean))];
    const profiles = codes.length
      ? await PPPPerfil.find({ codigo: { $in: codes } })
        .select('codigo nome idade ativo faixaEtaria')
        .lean()
      : [];
    const byCode = new Map(profiles.map(profile => [profile.codigo, profile]));
    return res.json({
      reports: reports.map(report => {
        const profile = byCode.get(report.perfilCodigo);
        return {
          id: String(report._id),
          profileCode: report.perfilCodigo,
          reason: report.motivo,
          source: report.origem || 'usuario',
          status: report.status || 'pendente',
          createdAt: report.createdAt || null,
          updatedAt: report.updatedAt || null,
          profile: profile ? {
            code: profile.codigo,
            name: profile.nome || 'Sem nome',
            age: Number(profile.idade) || null,
            active: profile.ativo === true,
            ageBand: profile.faixaEtaria || null,
          } : null,
        };
      }),
    });
  }));

  router.get('/profiles', asyncRoute(async (req, res) => {
    const status = String(req.query.status || 'ativos').toLowerCase();
    if (!['ativos', 'bloqueados', 'todos'].includes(status)) {
      return res.status(400).json({ error: 'Filtro de perfis inválido.' });
    }
    const rawLimit = Number(req.query.limit || 100);
    const limit = Number.isInteger(rawLimit) ? Math.min(200, Math.max(1, rawLimit)) : 100;
    const filter = status === 'todos' ? {} : { ativo: status === 'ativos' };
    const search = String(req.query.q || '').trim().slice(0, 60);
    if (search) {
      const expression = new RegExp(escaparRegex(search), 'i');
      filter.$or = [{ codigo: expression }, { nome: expression }];
    }
    const profiles = await PPPPerfil.find(filter)
      .select('codigo nome idade faixaEtaria bio sexo genero generoOutro orientacaoSexual preferenciaGenero idadeBuscaMin idadeBuscaMax permitirContato fotoTipo ativo createdAt updatedAt bloqueioAdminEm')
      .sort({ updatedAt: -1 })
      .limit(limit)
      .lean();
    return res.json({ profiles: profiles.map(perfilPublicoAdmin) });
  }));

  router.get('/profiles/:code', asyncRoute(async (req, res) => {
    const code = normalizarCodigo(req.params.code);
    if (!code) return res.status(400).json({ error: 'Código PPP inválido.' });
    const profile = await PPPPerfil.findOne({ codigo: code }).lean();
    if (!profile) return res.status(404).json({ error: 'Perfil PPP não encontrado.' });
    const reports = await PPPDenuncia.find({ perfilCodigo: code })
      .sort({ createdAt: -1 })
      .limit(20)
      .lean();
    return res.json({
      profile: perfilPublicoAdmin(profile),
      reports: reports.map(report => ({
        id: String(report._id),
        reason: report.motivo,
        source: report.origem || 'usuario',
        status: report.status || 'pendente',
        createdAt: report.createdAt || null,
      })),
    });
  }));

  router.get('/profiles/:code/photo', asyncRoute(async (req, res) => {
    const code = normalizarCodigo(req.params.code);
    if (!code) return res.status(400).json({ error: 'Código PPP inválido.' });

    const profile = await PPPPerfil.findOne({ codigo: code })
      .select('+fotoCustom')
      .lean();
    if (!profile) return res.status(404).json({ error: 'Perfil PPP não encontrado.' });

    let imageBuffer = null;
    if (profile.fotoTipo === 'custom') {
      const photo = profile.fotoCustom;
      imageBuffer = Buffer.isBuffer(photo)
        ? photo
        : (photo?.buffer ? Buffer.from(photo.buffer) : null);
    }

    if (!imageBuffer?.length && profile.fotoTipo !== 'none') {
      let sock = null;
      try { sock = typeof getBotSock === 'function' ? getBotSock() : null; } catch {}
      if (typeof sock?.profilePictureUrl === 'function') {
        for (const jid of idsDoPerfil(profile)) {
          try {
            const url = await sock.profilePictureUrl(jid, 'image');
            if (!url) continue;
            const parsed = new URL(url);
            if (parsed.protocol !== 'https:'
                || !(parsed.hostname === 'whatsapp.net'
                  || parsed.hostname.endsWith('.whatsapp.net')
                  || parsed.hostname.endsWith('.fbcdn.net'))) {
              continue;
            }
            imageBuffer = await downloadPhoto(parsed.toString(), {
              timeout: 10_000,
              maxBytes: 6 * 1024 * 1024,
              allowedHosts: ['.whatsapp.net', '.fbcdn.net'],
            });
            if (imageBuffer?.length) break;
          } catch {
            // A foto pode estar oculta, removida ou indisponível para este identificador.
          }
        }
      }
    }

    if (!Buffer.isBuffer(imageBuffer) || !imageBuffer.length) {
      return res.status(404).json({ error: 'Este perfil não possui uma foto PPP disponível.' });
    }

    let output;
    try { output = await normalizePhoto(imageBuffer); }
    catch {
      return res.status(415).json({ error: 'Não foi possível processar a foto deste perfil.' });
    }
    if (!Buffer.isBuffer(output) || !output.length || output.length > 360 * 1024) {
      return res.status(413).json({ error: 'A foto excede o limite de exibição.' });
    }

    res.set({
      'Content-Type': 'image/webp',
      'Content-Length': String(output.length),
      'Content-Disposition': 'inline',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    return res.send(output);
  }));

  router.patch('/reports/:id/status', asyncRoute(async (req, res) => {
    const body = req.body || {};
    if (!body || typeof body !== 'object' || Array.isArray(body)
        || Object.keys(body).some(key => key !== 'status')) {
      return res.status(400).json({ error: 'A atualização contém campos não permitidos.' });
    }
    if (!/^[0-9a-f]{24}$/i.test(String(req.params.id || ''))) {
      return res.status(400).json({ error: 'Identificador de denúncia inválido.' });
    }
    const status = String(body.status || '').toLowerCase();
    if (!['pendente', 'analisada', 'descartada'].includes(status)) {
      return res.status(400).json({ error: 'Estado de denúncia inválido.' });
    }
    const report = await PPPDenuncia.findByIdAndUpdate(
      req.params.id,
      { $set: { status } },
      { returnDocument: 'after', runValidators: true }
    ).lean();
    if (!report) return res.status(404).json({ error: 'Denúncia não encontrada.' });
    return res.json({ ok: true, id: String(report._id), status: report.status });
  }));

  router.post('/profiles/:code/block', asyncRoute(async (req, res) => {
    const code = normalizarCodigo(req.params.code);
    if (!code) return res.status(400).json({ error: 'Código PPP inválido.' });
    const body = req.body || {};
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length) {
      return res.status(400).json({ error: 'Esta ação não recebe campos adicionais.' });
    }
    const adminId = String(req.admin?.idWhatsApp || '').trim();
    if (!adminId) return res.status(401).json({ error: 'Sessão administrativa inválida.' });

    const target = await PPPPerfil.findOne({ codigo: code, ativo: true }).lean();
    if (!target) return res.status(404).json({ error: 'Perfil PPP não encontrado ou já bloqueado.' });

    const deactivation = await PPPPerfil.updateOne(
      { _id: target._id, codigo: code, ativo: true },
      { $set: { ativo: false, bloqueioAdminEm: new Date(), bloqueioAdminPor: adminId } }
    );
    if (!deactivation?.matchedCount) {
      return res.status(409).json({ error: 'O perfil foi alterado por outra operação. Atualize e tente novamente.' });
    }

    const [matches, reports] = await Promise.all([
      PPPMatch.updateMany(
        { $or: [{ codigoA: code }, { codigoB: code }] },
        { $set: { ativo: false } }
      ),
      PPPDenuncia.updateMany(
        { perfilCodigo: code, status: 'pendente' },
        { $set: { status: 'analisada' } }
      ),
    ]);

    return res.json({
      ok: true,
      blocked: true,
      code,
      name: target.nome || 'Sem nome',
      closedMatches: matches?.modifiedCount || 0,
      resolvedReports: reports?.modifiedCount || 0,
      message: 'Perfil removido da Rede PPP. Matches encerrados e denúncias pendentes encaminhadas como analisadas.',
    });
  }));

  return router;
}

module.exports = { createAdminPppRouter, perfilPublicoAdmin };
