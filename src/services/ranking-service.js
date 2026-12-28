'use strict';

const Usuario = require('../models/Usuario');
const CarteiraGrupo = require('../models/CarteiraGrupo');
const { resolveIdentityMappings, resolveCanonicalUserId, normalizarJidUsuario, validarNomeExibicao } = require('../utils/identity');
const { dadosPublicosUsuario } = require('../utils/public-user');
const { calcularTotalAcumulado } = require('../utils/message-count');

const MAX_RANKING_LIMIT = 200;
const DEFAULT_RANKING_LIMIT = 100;
const SORT_FIELDS = Object.freeze(['xp', 'gold', 'mensagens']);

function normalizarNumero(valor) {
  const numero = Number(valor);
  return Number.isFinite(numero) ? Math.max(0, numero) : 0;
}

function calcularProgressoXp(xp) {
  const valor = normalizarNumero(xp);
  const level = CarteiraGrupo.levelFromXp(valor);
  const xpInicioNivel = CarteiraGrupo.xpParaLevel(level);
  const xpProximoNivel = CarteiraGrupo.xpParaLevel(level + 1);
  const intervalo = Math.max(1, xpProximoNivel - xpInicioNivel);
  const xpNoNivel = Math.max(0, valor - xpInicioNivel);

  return {
    level,
    xpInicioNivel,
    xpProximoNivel,
    xpRestante: Math.max(0, xpProximoNivel - valor),
    xpProgresso: Math.min(100, Math.floor((xpNoNivel / intervalo) * 100)),
  };
}

function compararRanking(a, b, sortBy) {
  const diferencaPrincipal = normalizarNumero(b[sortBy]) - normalizarNumero(a[sortBy]);
  if (diferencaPrincipal) return diferencaPrincipal;

  for (const campo of SORT_FIELDS) {
    if (campo === sortBy) continue;
    const diferenca = normalizarNumero(b[campo]) - normalizarNumero(a[campo]);
    if (diferenca) return diferenca;
  }

  const porNome = a.nome.localeCompare(b.nome, 'pt-BR', { sensitivity: 'base' });
  return porNome || a._key.localeCompare(b._key);
}

/**
 * Consolida carteiras globais e aplica a ordenação no conjunto completo.
 * A limitação ocorre depois da consolidação, garantindo posições corretas
 * para experiência, Prata e mensagens.
 */
async function obterRankingGlobal({ limit = DEFAULT_RANKING_LIMIT, sortBy = 'xp' } = {}) {
  const matchGrupo = { $match: { idGrupo: { $regex: /@g\.us$/ } } };

  // As carteiras são a fonte do ranking de grupos. Mantemos a dimensão do
  // grupo para aplicar a mesma regra de deduplicação PN/LID de getCarteira.
  const agregados = await CarteiraGrupo.aggregate([
    matchGrupo,
    {
      $group: {
        _id: '$idWhatsApp',
        carteiras: { $push: { idGrupo: '$idGrupo', xp: '$xp', gold: '$gold', mensagens: '$mensagens' } },
      },
    },
  ]);

  const jids = [...new Set(agregados.flatMap(item => [item._id, normalizarJidUsuario(item._id)]).filter(id => typeof id === 'string' && id))];
  const lidMaps = await resolveIdentityMappings(jids);
  const lidParaPn = Object.fromEntries(lidMaps.map(({ lid, pn }) => [lid, pn]));
  const pnParaLid = Object.fromEntries(lidMaps.map(({ pn, lid }) => [pn, lid]));
  const todosJidsBusca = [...new Set([...jids, ...Object.values(lidParaPn), ...Object.values(pnParaLid)])];

  const [usuarios, carteirasNome] = await Promise.all([
    todosJidsBusca.length
      ? Usuario.find({ idWhatsApp: { $in: todosJidsBusca } })
        .select('idWhatsApp uid nome displayName username telefone bio mostrarTelefonePublico profilePrivate')
        .lean()
      : [],
    jids.length
      ? CarteiraGrupo.find({ idWhatsApp: { $in: jids }, nome: { $exists: true, $ne: null } })
        .select('idWhatsApp nome')
        .lean()
      : [],
  ]);

  const usuariosMap = Object.fromEntries(usuarios.map(usuario => [normalizarJidUsuario(usuario.idWhatsApp) || usuario.idWhatsApp, usuario]));
  const usersByJid = new Map(Object.entries(usuariosMap));
  const nomesMap = Object.fromEntries(carteirasNome.map(carteira => [normalizarJidUsuario(carteira.idWhatsApp) || carteira.idWhatsApp, carteira.nome]));

  const porIdentidade = new Map();
  for (const item of agregados) {
    const id = normalizarJidUsuario(item._id);
    if (!id) continue;
    const chave = lidParaPn[id] || id;
    if (!porIdentidade.has(chave)) porIdentidade.set(chave, []);
    porIdentidade.get(chave).push(...(Array.isArray(item.carteiras) ? item.carteiras : []));
  }

  const rankingCompleto = await Promise.all([...porIdentidade.entries()].map(async ([id, carteiras]) => {
    const pn = id.endsWith('@s.whatsapp.net') ? id : null;
    const lid = id.endsWith('@lid') ? id : (pn ? pnParaLid[pn] : null);
    const candidatos = [...new Set([usuariosMap[id], pn ? usuariosMap[pn] : null, lid ? usuariosMap[lid] : null].filter(Boolean))];
    const publico = dadosPublicosUsuario(candidatos, pn || id);
    const canonicalUserId = await resolveCanonicalUserId(id, { identityMappings: lidMaps, usersByJid });
    const perfilCanonico = usuariosMap[canonicalUserId] || null;
    const xp = calcularTotalAcumulado({ carteiras, campo: 'xp' });
    const gold = calcularTotalAcumulado({ carteiras, campo: 'gold' });
    const mensagens = calcularTotalAcumulado({ carteiras, campo: 'mensagens' });
    const progressao = calcularProgressoXp(xp);

    return {
      _key: id,
      username: perfilCanonico?.username || null,
      profileId: perfilCanonico?.uid || null,
      nome: publico.nome || validarNomeExibicao(nomesMap[id] || (lid ? nomesMap[lid] : null), [id]) || 'Anônimo',
      telefone: publico.telefone,
      telefoneOculto: publico.telefoneOculto,
      bio: publico.bio,
      xp,
      gold,
      mensagens,
      level: progressao.level,
      xpInicioNivel: progressao.xpInicioNivel,
      xpProximoNivel: progressao.xpProximoNivel,
      xpRestante: progressao.xpRestante,
      xpProgresso: progressao.xpProgresso,
    };
  }));

  rankingCompleto.sort((a, b) => compararRanking(a, b, sortBy));
  const ranking = rankingCompleto.slice(0, limit).map(({ _key, ...usuario }, index) => ({
    ...usuario,
    posicao: index + 1,
  }));

  const totalMensagens = rankingCompleto.reduce((total, usuario) => total + usuario.mensagens, 0);

  return {
    ranking,
    total: rankingCompleto.length,
    totalMensagens,
    atualizadoEm: new Date().toISOString(),
    sortBy,
    limit,
  };
}

module.exports = {
  obterRankingGlobal,
  MAX_RANKING_LIMIT,
  DEFAULT_RANKING_LIMIT,
  SORT_FIELDS,
};
