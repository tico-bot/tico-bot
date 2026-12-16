'use strict';

const PPPPerfil = require('../../models/ppp/PPPPerfil');
const PPPAcao = require('../../models/ppp/PPPAcao');
const PPPMatch = require('../../models/ppp/PPPMatch');
const {
  idsDoPerfil,
  obterMembrosDaRede,
  exigirIdentidadeNaRede,
  perfilPublico,
  faixaEtariaSegura,
  bloqueioEntre,
  perfilCompativel,
  uniqueIds,
} = require('./ppp-api.shared.js');

async function listarDescoberta({ source, aliases, sock, limit = 24 }) {
  const network = await obterMembrosDaRede(sock);
  await exigirIdentidadeNaRede(sock, uniqueIds([...aliases, ...idsDoPerfil(source)]), network);

  const actions = await PPPAcao.find({
    $or: [
      { avaliadorJid: { $in: aliases } },
      { avaliadorAliases: { $in: aliases } },
    ],
  }).select('perfilCodigo').lean();
  const vistos = new Set(actions.map(item => item.perfilCodigo));

  const candidatos = await PPPPerfil.find({
    ativo: true,
    faixaEtaria: faixaEtariaSegura(source),
    _id: { $ne: source._id },
  }).sort({ updatedAt: -1, createdAt: -1 }).limit(1000).lean();

  const identidadesVistas = new Set(uniqueIds([...aliases, ...idsDoPerfil(source)]));
  const disponiveis = [];
  for (const perfil of candidatos) {
    if (disponiveis.length >= Math.min(60, Math.max(1, limit))) break;
    if (vistos.has(perfil.codigo)) continue;

    const ids = idsDoPerfil(perfil);
    if (!ids.length || ids.some(id => identidadesVistas.has(id))) continue;
    if (!ids.some(id => network.members.has(id))) continue;
    if (bloqueioEntre(source, perfil) || !perfilCompativel(source, perfil)) continue;

    ids.forEach(id => identidadesVistas.add(id));
    disponiveis.push(perfilPublico(perfil));
  }
  return {
    profiles: disponiveis,
    remainingEstimate: null,
    scope: 'global',
  };
}

async function listarMatches({ profiles, aliases, sock, Usuario, PPPMatchModel = PPPMatch, PPPPerfilModel = PPPPerfil }) {
  const meusPerfis = profiles.filter(Boolean);
  if (!meusPerfis.length) return [];

  const network = await obterMembrosDaRede(sock);
  await exigirIdentidadeNaRede(sock, aliases, network);

  const codes = meusPerfis.map(perfil => perfil.codigo);
  const matches = await PPPMatchModel.find({
    ativo: true,
    $or: [
      { codigoA: { $in: codes } },
      { codigoB: { $in: codes } },
    ],
  }).sort({ createdAt: -1 }).limit(50).lean();

  const partnerCodes = [...new Set(matches.map(match =>
    codes.includes(match.codigoA) ? match.codigoB : match.codigoA
  ))];
  const partners = await PPPPerfilModel.find({
    codigo: { $in: partnerCodes },
    ativo: true,
  }).lean();
  const byCode = new Map(partners.map(perfil => [perfil.codigo, perfil]));
  const partnerJids = [...new Set(partners.map(perfil => perfil.userJid).filter(Boolean))];
  const accounts = Usuario && partnerJids.length
    ? await Usuario.find({ idWhatsApp: { $in: partnerJids } })
      .select('idWhatsApp uid username')
      .lean()
    : [];
  const accountByJid = new Map(accounts.map(account => [account.idWhatsApp, account]));
  const result = [];
  const seenPairs = new Set();

  for (const match of matches) {
    const ownCode = codes.includes(match.codigoA) ? match.codigoA : match.codigoB;
    const partnerCode = ownCode === match.codigoA ? match.codigoB : match.codigoA;
    const own = meusPerfis.find(perfil => perfil.codigo === ownCode);
    const partner = byCode.get(partnerCode);
    const faixaA = faixaEtariaSegura(own);
    const faixaB = faixaEtariaSegura(partner);
    if (!own || !partner || !faixaA || faixaA !== faixaB || bloqueioEntre(own, partner)) continue;
    const pair = [ownCode, partnerCode].sort().join(':');
    if (seenPairs.has(pair)) continue;
    if (!idsDoPerfil(partner).some(id => network.members.has(id))) continue;

    seenPairs.add(pair);
    const account = accountByJid.get(partner.userJid);
    result.push({
      code: partner.codigo,
      name: partner.nome,
      username: typeof account?.username === 'string' ? account.username : '',
      profileId: typeof account?.uid === 'string' ? account.uid : '',
      age: partner.idade,
      ageBand: faixaB,
      bio: partner.bio || '',
      matchedAt: match.createdAt || null,
      contactAvailable: own.permitirContato === true
        && partner.permitirContato === true,
    });
  }
  return result;
}

async function obterResumo({ profiles }) {
  const codes = profiles.map(perfil => perfil.codigo);
  if (!codes.length) return { profiles: 0, matches: 0, received: 0, given: 0 };

  const [matches, received, given] = await Promise.all([
    PPPMatch.countDocuments({
      ativo: true,
      $or: [{ codigoA: { $in: codes } }, { codigoB: { $in: codes } }],
    }),
    PPPAcao.countDocuments({ perfilCodigo: { $in: codes }, escolha: 'pega' }),
    PPPAcao.countDocuments({ avaliadorPerfilCodigo: { $in: codes }, escolha: 'pega' }),
  ]);
  return { profiles: profiles.length, matches, received, given };
}

module.exports = { listarDescoberta, listarMatches, obterResumo };
