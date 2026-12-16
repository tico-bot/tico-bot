'use strict';

const sharp = require('sharp');
const {
  fail,
  idsDoPerfil,
  exigirPerfilMembro,
  perfilCompativel,
  bloqueioEntre,
  faixaEtariaSegura,
  gerarChaveMatch,
  resolveIdentityMappings,
} = require('./ppp-api.shared.js');
const { normalizarJidUsuario } = require('../../utils/identity/identity');

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function attachPppMutationRoutes(router, deps) {
  const { PPPPerfil, PPPAcao, PPPMatch, PPPDenuncia, codeFrom, queryOwnedProfile, queryOwnedProfiles } = deps;

  router.post('/profiles/:code/photo', asyncRoute(async (req, res) => {
    const code = codeFrom(req.params.code);
    const profile = await queryOwnedProfile(PPPPerfil, code, req.pppAliases);
    if (!profile) fail(404, 'Perfil PPP não encontrado.', 'PROFILE_NOT_FOUND');
    await exigirPerfilMembro(req.pppSock, profile, req.pppAliases);

    if (Object.keys(req.body || {}).some(key => key !== 'image')) {
      fail(400, 'O envio da foto contém campos não permitidos.', 'UNKNOWN_FIELDS');
    }
    const dataUrl = req.body?.image;
    const match = typeof dataUrl === 'string'
      ? dataUrl.match(/^data:image\/(?:jpeg|png|webp|heif|avif|tiff|gif);base64,([A-Za-z0-9+/=]+)$/i)
      : null;
    if (!match) fail(400, 'Envie uma imagem válida em formato JPEG, PNG ou WebP.', 'INVALID_PHOTO');
    const input = Buffer.from(match[1], 'base64');
    if (!input.length || input.length > 768 * 1024) {
      fail(413, 'A imagem enviada é muito grande. Reduza o tamanho e tente novamente.', 'PHOTO_TOO_LARGE');
    }

    const output = await processarFotoPPP(input);
    profile.fotoCustom = output;
    profile.fotoTipo = 'custom';
    await profile.save();
    return res.json({ ok: true, photoType: 'custom' });
  }));

  router.post('/actions', asyncRoute(async (req, res) => {
    const body = req.body || {};
    if (Object.keys(body).some(key => !['sourceCode', 'targetCode', 'choice'].includes(key))) {
      fail(400, 'A ação contém campos não permitidos.', 'UNKNOWN_FIELDS');
    }
    const sourceCode = codeFrom(body.sourceCode);
    const targetCode = codeFrom(body.targetCode);
    const choice = String(body.choice || '').toLowerCase();
    if (!['pega', 'pensa', 'passa'].includes(choice)) {
      fail(400, 'Escolha uma das opções PEGA, PENSA ou PASSA.', 'INVALID_CHOICE');
    }
    const source = await queryOwnedProfile(PPPPerfil, sourceCode, req.pppAliases);
    const target = await PPPPerfil.findOne({ codigo: targetCode, ativo: true });
    if (!source || !target) fail(404, 'Um dos perfis não está mais disponível.', 'PROFILE_NOT_FOUND');
    await exigirPerfilMembro(req.pppSock, source, req.pppAliases);
    await exigirPerfilMembro(req.pppSock, target, idsDoPerfil(target));
    if (source.codigo === target.codigo || idsDoPerfil(source).some(id => idsDoPerfil(target).includes(id))) {
      fail(400, 'Você não pode avaliar seu próprio perfil.', 'SELF_INTERACTION');
    }
    if (!perfilCompativel(source, target)) {
      fail(403, 'Esta interação não está disponível para os filtros e regras de segurança do PPP.', 'PROFILE_NOT_COMPATIBLE');
    }

    const targetIds = idsDoPerfil(target);
    const already = await PPPAcao.findOne({
      perfilCodigo: target.codigo,
      $or: [
        { avaliadorJid: { $in: req.pppAliases } },
        { avaliadorAliases: { $in: req.pppAliases } },
      ],
    }).lean();
    if (already) fail(409, 'Você já avaliou este perfil.', 'ACTION_ALREADY_RECORDED');

    try {
      await PPPAcao.create({
        grupoId: 'rede-ppp',
        avaliadorJid: source.userJid,
        avaliadorAliases: idsDoPerfil(source),
        avaliadorPerfilCodigo: source.codigo,
        avaliadoJid: target.userJid,
        perfilCodigo: target.codigo,
        escolha: choice,
      });
    } catch (error) {
      if (error?.code === 11000) fail(409, 'Você já avaliou este perfil.', 'ACTION_ALREADY_RECORDED');
      throw error;
    }

    let match = null;
    if (choice === 'pega') {
      const reciprocal = await PPPAcao.findOne({
        perfilCodigo: source.codigo,
        escolha: 'pega',
        $or: [
          { avaliadorJid: { $in: targetIds } },
          { avaliadorAliases: { $in: targetIds } },
        ],
      }).lean();
      if (reciprocal) {
        match = await PPPMatch.findOne({
          $or: [
            { codigoA: source.codigo, codigoB: target.codigo },
            { codigoA: target.codigo, codigoB: source.codigo },
          ],
        }).lean();
        if (!match) {
          const participants = [source, target].sort((a, b) => a.userJid.localeCompare(b.userJid));
          const chave = gerarChaveMatch('rede-ppp', source.codigo, target.codigo);
          match = await PPPMatch.findOneAndUpdate(
            { chave },
            {
              $setOnInsert: {
                grupoId: 'rede-ppp',
                chave,
                participanteA: participants[0].userJid,
                participanteB: participants[1].userJid,
                codigoA: participants[0].codigo,
                codigoB: participants[1].codigo,
                ativo: true,
              },
            },
            { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
          );
        }
      }
    }
    return res.status(201).json({
      recorded: true,
      choice,
      match: match ? { confirmed: true, profileCode: target.codigo, name: target.nome } : { confirmed: false },
    });
  }));

  router.post('/blocks', asyncRoute(async (req, res) => {
    const targetCode = codeFrom(req.body?.targetCode);
    if (Object.keys(req.body || {}).some(key => key !== 'targetCode')) {
      fail(400, 'O bloqueio contém campos não permitidos.', 'UNKNOWN_FIELDS');
    }
    const target = await PPPPerfil.findOne({ codigo: targetCode, ativo: true });
    if (!target) fail(404, 'Perfil PPP não encontrado.', 'PROFILE_NOT_FOUND');
    await exigirPerfilMembro(req.pppSock, target, idsDoPerfil(target));
    const ownProfiles = await queryOwnedProfiles(PPPPerfil, req.pppAliases);
    if (!ownProfiles.length || ownProfiles.some(profile =>
      idsDoPerfil(profile).some(id => idsDoPerfil(target).includes(id)))) {
      fail(400, 'Não foi possível bloquear este perfil.', 'INVALID_BLOCK');
    }
    await exigirPerfilMembro(req.pppSock, ownProfiles[0], req.pppAliases);
    const targetIds = idsDoPerfil(target);
    for (const profile of ownProfiles) {
      await profile.updateOne({ $addToSet: { bloqueados: { $each: targetIds } } });
    }
    return res.json({ ok: true, blocked: true });
  }));

  router.post('/reports', asyncRoute(async (req, res) => {
    const body = req.body || {};
    if (Object.keys(body).some(key => !['targetCode', 'reason'].includes(key))) {
      fail(400, 'A denúncia contém campos não permitidos.', 'UNKNOWN_FIELDS');
    }
    const targetCode = codeFrom(body.targetCode);
    const reason = String(body.reason || '').trim().replace(/\s+/g, ' ').slice(0, 300);
    if (reason.length < 8) fail(400, 'O motivo precisa ter pelo menos 8 caracteres.', 'INVALID_REPORT_REASON');
    const target = await PPPPerfil.findOne({ codigo: targetCode, ativo: true });
    if (!target) fail(404, 'Perfil PPP não encontrado.', 'PROFILE_NOT_FOUND');
    await exigirPerfilMembro(req.pppSock, target, idsDoPerfil(target));
    const ownProfiles = await queryOwnedProfiles(PPPPerfil, req.pppAliases);
    if (!ownProfiles.length || ownProfiles.some(profile =>
      idsDoPerfil(profile).some(id => idsDoPerfil(target).includes(id)))) {
      fail(400, 'Não foi possível enviar esta denúncia.', 'INVALID_REPORT');
    }
    const recent = await PPPDenuncia.countDocuments({
      denuncianteJid: { $in: req.pppAliases },
      createdAt: { $gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
    });
    if (recent >= 3) fail(429, 'Você atingiu o limite de 3 denúncias em 24 horas.', 'REPORT_LIMIT');
    const author = ownProfiles[0];
    await exigirPerfilMembro(req.pppSock, author, req.pppAliases);
    await PPPDenuncia.create({
      grupoId: 'rede-ppp',
      denuncianteJid: author.userJid,
      denunciadoJid: target.userJid,
      perfilCodigo: target.codigo,
      motivo: reason,
    });
    const targetIds = idsDoPerfil(target);
    for (const profile of ownProfiles) {
      await profile.updateOne({ $addToSet: { bloqueados: { $each: targetIds } } });
    }
    return res.status(201).json({ ok: true, reported: true, blocked: true });
  }));

  router.get('/contact/:profileCode', asyncRoute(async (req, res) => {
    const targetCode = codeFrom(req.params.profileCode);
    const target = await PPPPerfil.findOne({ codigo: targetCode, ativo: true }).lean();
    if (!target) fail(404, 'Não foi encontrado um Match ativo com autorização mútua para partilhar contacto.', 'CONTACT_NOT_AVAILABLE');
    const ownProfiles = await queryOwnedProfiles(PPPPerfil, req.pppAliases).lean();
    const ownCodes = ownProfiles.map(profile => profile.codigo);
    const match = await PPPMatch.findOne({
      ativo: true,
      $or: [
        { codigoA: targetCode, codigoB: { $in: ownCodes } },
        { codigoB: targetCode, codigoA: { $in: ownCodes } },
      ],
    }).lean();
    const ownCode = match ? (match.codigoA === targetCode ? match.codigoB : match.codigoA) : null;
    const source = ownProfiles.find(profile => profile.codigo === ownCode);
    const sourceBand = faixaEtariaSegura(source);
    const targetBand = faixaEtariaSegura(target);
    if (!source || !sourceBand || sourceBand !== targetBand
        || source.permitirContato !== true || target.permitirContato !== true
        || (source.bloqueados || []).some(id => idsDoPerfil(target).includes(id))
        || (target.bloqueados || []).some(id => idsDoPerfil(source).includes(id))) {
      fail(403, 'Não foi encontrado um Match ativo com autorização mútua para partilhar contacto.', 'CONTACT_NOT_AVAILABLE');
    }
    await exigirPerfilMembro(req.pppSock, source, req.pppAliases);
    await exigirPerfilMembro(req.pppSock, target, idsDoPerfil(target));

    const targetIds = idsDoPerfil(target);
    const directPn = targetIds.find(id => id.endsWith('@s.whatsapp.net'));
    const mappings = directPn ? [] : await resolveIdentityMappings(targetIds);
    const mappedPn = mappings.map(item => normalizarJidUsuario(item.pn))
      .find(id => id?.endsWith('@s.whatsapp.net'));
    const pn = directPn || mappedPn;
    if (!pn) fail(404, 'O WhatsApp não disponibilizou um número telefónico verificável para este Match.', 'CONTACT_NOT_AVAILABLE');
    return res.json({ phone: '+' + pn.split('@')[0], profileCode: target.codigo });
  }));
}

async function processarFotoPPP(buffer) {
  if (!Buffer.isBuffer(buffer) || !buffer.length || buffer.length > 768 * 1024) {
    fail(413, 'A imagem enviada é muito grande.', 'PHOTO_TOO_LARGE');
  }
  try {
    const image = sharp(buffer, { limitInputPixels: 40_000_000 }).rotate();
    const metadata = await image.metadata();
    if (!metadata.width || !metadata.height
        || !['jpeg', 'png', 'webp', 'heif', 'avif', 'tiff', 'gif'].includes(metadata.format)) {
      fail(400, 'O formato da imagem não é suportado.', 'INVALID_PHOTO_FORMAT');
    }
    const output = await image
      .resize(640, 640, { fit: 'cover', position: 'attention', withoutEnlargement: true })
      .webp({ quality: 76, effort: 4 })
      .toBuffer();
    if (output.length > 360 * 1024) {
      fail(413, 'A imagem ficou acima do limite de 360 KB após a compressão.', 'PHOTO_TOO_LARGE');
    }
    return output;
  } catch (error) {
    if (error?.status) throw error;
    fail(400, 'Não foi possível processar esta imagem. Escolha outra foto.', 'PHOTO_PROCESSING_FAILED');
  }
}

module.exports = { attachPppMutationRoutes, processarFotoPPP };
