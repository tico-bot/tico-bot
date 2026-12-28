'use strict';

const {
  normalizarJidUsuario, resolveIdentityMappings, resolveCanonicalUserId,
} = require('../utils/identity');
const { nomeExibicaoSeguro, telefoneExibicaoSeguro } = require('../utils/public-user');
const { mapParaObjeto, somarMap } = require('../utils/mapas');

const MAX_MATCHES = 3000;
const MAX_PAGE = 100;
const MAX_LIMIT = 30;
const DEFAULT_LIMIT = 20;
const USER_FIELDS = 'idWhatsApp nome displayName username uid telefone role banido warnings';
const WALLET_FIELDS = 'idWhatsApp idGrupo nome nomeGrupo nomeCustom xp level gold mensagens banco.amount empregoAtual updatedAt';

class AdminDirectoryError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function lerBusca(query = {}) {
  if (typeof query.q !== 'string') throw new AdminDirectoryError(400, 'Informe um termo para pesquisar.');
  const q = query.q.normalize('NFC').trim();
  const uteis = [...fold(q).replace(/[\p{Cf}\s]/gu, '')].length;
  if (q.length < 2 || q.length > 80 || uteis < 2 || /[\u0000-\u001f\u007f]/u.test(q)) {
    throw new AdminDirectoryError(400, 'A pesquisa deve ter entre 2 e 80 caracteres.');
  }
  const inteiro = (value, fallback, max, campo) => {
    if (value === undefined) return fallback;
    if ((typeof value !== 'string' && typeof value !== 'number') || !/^[1-9]\d*$/u.test(String(value))) {
      throw new AdminDirectoryError(400, campo + ' inválido.');
    }
    const numero = Number(value);
    if (!Number.isSafeInteger(numero) || numero > max) throw new AdminDirectoryError(400, campo + ' fora do limite.');
    return numero;
  };
  return {
    q,
    page: inteiro(query.page, 1, MAX_PAGE, 'Página'),
    limit: inteiro(query.limit, DEFAULT_LIMIT, MAX_LIMIT, 'Limite'),
  };
}

const classesLatinas = Object.freeze({
  a: '[aáàâãäå]', e: '[eéèêë]', i: '[iíìîï]', o: '[oóòôõö]',
  u: '[uúùûü]', c: '[cç]', n: '[nñ]', y: '[yýÿ]',
});
function fold(valor) {
  return String(valor || '').normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR');
}
function regexLiteral(valor) {
  return String(valor).replace(/[.*+?^$(){}|[\]\\]/g, '\\$&');
}
function regexNome(valor) {
  // Classe fixa de caracteres; toda entrada que não seja uma letra conhecida
  // é escapada literalmente, inclusive metacaracteres de expressão regular.
  const pattern = [...fold(valor)].map(char => classesLatinas[char]
    ? classesLatinas[char] + '[\\u0300-\\u036f]*'
    : regexLiteral(char)).join('');
  return new RegExp(pattern, 'iu');
}

function montarFiltrosBusca(q) {
  const usernameTerm = q.replace(/^@(?=[a-z0-9_])/iu, '');
  const nome = regexNome(q);
  const bruto = new RegExp(regexLiteral(q), 'i');
  const filtros = [
    { nome }, { displayName: nome }, { username: regexNome(usernameTerm) },
    { uid: bruto }, { idWhatsApp: bruto },
  ];
  const alias = [];
  const parecidoComTelefone = /^[+\d\s().-]+$/u.test(q) && /\d/u.test(q);
  if (parecidoComTelefone) {
    const digitos = q.replace(/\D/g, '');
    if (digitos.length >= 2 && digitos.length <= 15) {
      const telefone = new RegExp(digitos.split('').join('[\\s()+.-]*'), 'u');
      const pn = new RegExp(regexLiteral(digitos) + '\\d*@s\\.whatsapp\\.net$', 'i');
      filtros.push({ telefone }, { idWhatsApp: pn });
      alias.push({ pn });
    }
    // Dígitos nus podem procurar o identificador LID literalmente, mas
    // nunca são convertidos em telefone. Com formatação de telefone,
    // buscamos somente PN e telefone realmente existente.
    if (/^\d+$/u.test(q)) alias.push({ lid: bruto }, { pn: bruto });
  } else if (/^[\d@.\-a-z:]+$/iu.test(q) && q.includes('@')) {
    alias.push({ pn: bruto }, { lid: bruto });
    const id = normalizarJidUsuario(q);
    if (id) filtros.push({ idWhatsApp: id });
  }
  return { filtros, alias };
}

function sortWallet(a, b, canonicalId) {
  const numero = value => Number.isFinite(Number(value)) ? Number(value) : 0;
  return numero(b.gold) - numero(a.gold) || numero(b.xp) - numero(a.xp) ||
    Number(b.idWhatsApp === canonicalId) - Number(a.idWhatsApp === canonicalId) ||
    numero(b.mensagens) - numero(a.mensagens) ||
    String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')) ||
    String(a.idWhatsApp || '').localeCompare(String(b.idWhatsApp || ''));
}
function selecionarCarteiraGrupo(carteiras, canonicalId) {
  return [...(Array.isArray(carteiras) ? carteiras : [])].sort((a, b) => sortWallet(a, b, canonicalId))[0] || null;
}
function deduplicarCarteiras(carteiras, canonicalId) {
  const porGrupo = new Map();
  for (const c of carteiras || []) {
    if (!c || typeof c.idGrupo !== 'string' || !c.idGrupo.endsWith('@g.us')) continue;
    if (!porGrupo.has(c.idGrupo)) porGrupo.set(c.idGrupo, []);
    porGrupo.get(c.idGrupo).push(c);
  }
  const numero = valor => Number.isFinite(Number(valor)) ? Number(valor) : 0;
  // A regra consolidada do Tico (getCarteira) usa máximos, não somas de
  // espelhos PN/LID, e preserva o primeiro investimento ativo. Aqui é
  // somente uma projeção de leitura: nenhuma carteira é criada ou mesclada.
  return [...porGrupo.values()].map(rows => {
    const ordenadas = [...rows].sort((a, b) => sortWallet(a, b, canonicalId));
    const bancoAtivo = ordenadas.find(c => numero(c.banco?.amount) > 0)?.banco;
    return {
      ...ordenadas[0],
      gold: Math.max(...ordenadas.map(c => numero(c.gold))),
      xp: Math.max(...ordenadas.map(c => numero(c.xp))),
      mensagens: Math.max(...ordenadas.map(c => numero(c.mensagens))),
      banco: bancoAtivo || ordenadas[0].banco,
    };
  }).sort((a, b) => sortWallet(a, b, canonicalId));
}
function warningsUnicos(usuarios) {
  const porGrupo = new Map();
  for (const usuario of usuarios) {
    for (const [grupo, valor] of Object.entries(mapParaObjeto(usuario.warnings))) {
      const n = Number(valor);
      if (!Number.isFinite(n) || n <= 0) continue;
      porGrupo.set(grupo, Math.max(porGrupo.get(grupo) || 0, n));
    }
  }
  return Object.fromEntries(porGrupo);
}

function querySeguro(query, limit, sort) {
  if (sort && typeof query.sort === 'function') query = query.sort(sort);
  if (typeof query.limit === 'function') query = query.limit(limit + 1);
  if (typeof query.maxTimeMS === 'function') query = query.maxTimeMS(2500);
  return query.lean();
}
function verificarLimite(rows, limit = MAX_MATCHES) {
  if (rows.length > limit) throw new AdminDirectoryError(422, 'Muitos resultados. Refine sua pesquisa.');
  return rows;
}

function createAdminUserDirectory({
  Usuario, CarteiraGrupo, ContratoTrabalho, LidMapping,
  resolveMappings = resolveIdentityMappings,
  resolveCanonical = resolveCanonicalUserId,
  calcularLevel, nomeGrupo, nomeGrupoFallback,
}) {
  async function aliasesVerificados(ids) {
    const norm = [...new Set(ids.map(normalizarJidUsuario).filter(Boolean))];
    if (!norm.length) return [];
    // Reconsulta os dois lados encontrados para nunca usar mapeamento
    // parcialmente observado que possa esconder um vínculo conflitante.
    const primeiro = await resolveMappings(norm, { verifiedOnly: true });
    const todosIds = [...new Set([...norm, ...primeiro.flatMap(m => [m.pn, m.lid])])];
    if (todosIds.length === norm.length) return primeiro;
    return resolveMappings(todosIds, { verifiedOnly: true });
  }
  function criarMapaAliases(mappings) {
    const map = new Map();
    for (const { pn, lid } of mappings) {
      map.set(pn, [pn, lid]); map.set(lid, [pn, lid]);
    }
    return map;
  }

  async function carregarUsuarios(filter, limit = MAX_MATCHES) {
    return verificarLimite(await querySeguro(
      Usuario.find(filter).select(USER_FIELDS), limit, { idWhatsApp: 1 },
    ), limit);
  }
  async function registradosPorId(ids) {
    if (!ids.length) return new Set();
    // O hash é utilizado somente na condição do Mongo para saber se há
    // cadastro completo; nenhum hash/e-mail sai do banco nessa consulta.
    const rows = await querySeguro(Usuario.find({
      idWhatsApp: { $in: ids },
      username: { $type: 'string', $ne: '' },
      passwordHash: { $type: 'string', $ne: '' },
    }).select('idWhatsApp'), ids.length);
    return new Set(rows.map(row => row.idWhatsApp));
  }
  async function criarResumo(ids, perfis, mappings, registeredIds, carteirasNome = []) {
    const usuarios = perfis.filter(u => ids.includes(u.idWhatsApp));
    const nomeDaCarteira = carteirasNome.map(c => nomeExibicaoSeguro(c, c.idWhatsApp)).find(n => n !== 'Participante');
    if (!usuarios.length) {
      const carteira = carteirasNome.find(c => c.idWhatsApp.endsWith('@lid')) || carteirasNome[0];
      if (!carteira) return null;
      const canonicalId = carteira.idWhatsApp;
      const pn = ids.find(id => id.endsWith('@s.whatsapp.net'));
      return {
        idWhatsApp: canonicalId, nome: nomeDaCarteira || 'Participante',
        username: null, uid: null,
        telefone: telefoneExibicaoSeguro({}, pn || canonicalId),
        role: 'user', banido: false, warns: 0, warnsPorGrupo: {},
        aliases: ids.filter(id => id !== canonicalId), registrado: false,
      };
    }
    // A função central prefere perfil com cadastro existente, depois LID
    // validado. Só informa username ao helper quando o cadastro é completo,
    // pois campo de nome de perfil não prova a existência de credenciais.
    const usersByJid = new Map(usuarios.map(u => [u.idWhatsApp, {
      idWhatsApp: u.idWhatsApp,
      username: registeredIds.has(u.idWhatsApp) ? u.username || true : null,
    }]));
    const principal = ids.find(id => id.endsWith('@lid')) || ids[0];
    const canonicalId = await resolveCanonical(principal, { identityMappings: mappings, usersByJid });
    const canonical = usuarios.find(u => u.idWhatsApp === canonicalId) || usuarios[0];
    const ordenados = [canonical, ...usuarios.filter(u => u !== canonical)];
    const nome = ordenados.map(u => nomeExibicaoSeguro(u, u.idWhatsApp)).find(n => n !== 'Participante') || nomeDaCarteira || 'Participante';
    const pn = ids.find(id => id.endsWith('@s.whatsapp.net'));
    const telefone = pn ? telefoneExibicaoSeguro(canonical, pn)
      : ordenados.map(u => telefoneExibicaoSeguro(u, u.idWhatsApp)).find(n => n && n !== '—') || '—';
    const warnsPorGrupo = warningsUnicos(ordenados);
    return {
      idWhatsApp: canonical.idWhatsApp,
      nome,
      username: canonical.username || null,
      telefone,
      uid: canonical.uid || null,
      role: ordenados.some(u => u.role === 'admin') ? 'admin' : 'user',
      banido: ordenados.some(u => u.banido === true),
      warns: somarMap(warnsPorGrupo),
      warnsPorGrupo,
      aliases: ids.filter(id => id !== canonical.idWhatsApp),
      registrado: registeredIds.has(canonical.idWhatsApp),
    };
  }
  function classificarResultado(q, row, perfis) {
    const busca = fold(q.replace(/^@/, ''));
    const campos = [
      row.nome, row.username, row.uid, row.idWhatsApp, row.telefone,
      ...row.aliases, ...perfis.flatMap(u => [u.nome, u.displayName, u.username, u.uid]),
    ].map(fold).filter(Boolean);
    const digits = /^[+\d\s().-]+$/u.test(q) ? q.replace(/\D/g, '') : '';
    if (campos.includes(busca) || (digits && row.telefone === digits)) return 0;
    if (campos.some(campo => campo.startsWith(busca))) return 1;
    return 2;
  }

  async function carregarCarteirasDaBusca(filtros) {
    // Busca somente os campos que realmente existem na carteira. O Mongo
    // agrupa por JID antes de limitar, sem devolver saldos ou inventários.
    const correspondencias = filtros.filter(f => Object.hasOwn(f, 'nome') || Object.hasOwn(f, 'idWhatsApp'));
    const pipeline = [
      { $match: { idGrupo: { $regex: /@g\.us$/u }, $or: correspondencias } },
      { $group: { _id: '$idWhatsApp', nome: { $max: '$nome' } } },
      { $sort: { _id: 1 } },
      { $limit: MAX_MATCHES + 1 },
    ];
    const aggregate = CarteiraGrupo.aggregate(pipeline);
    if (typeof aggregate.option === 'function') aggregate.option({ maxTimeMS: 2500 });
    return verificarLimite(await aggregate).filter(c => normalizarJidUsuario(c._id))
      .map(c => ({ idWhatsApp: c._id, nome: c.nome }));
  }

  async function buscar({ q, page, limit }) {
    const { filtros, alias } = montarFiltrosBusca(q);
    let idsDaPesquisa = [];
    if (alias.length) {
      const hits = verificarLimite(await querySeguro(
        LidMapping.find({ source: 'group_metadata', $or: alias }).select('pn lid'),
        MAX_MATCHES, { lid: 1 },
      ));
      // A busca de alias parcial pode encontrar uma linha inconsistente;
      // só expande depois da confirmação de unicidade central.
      const verificados = await aliasesVerificados(hits.flatMap(m => [m.pn, m.lid]));
      idsDaPesquisa = [...new Set(verificados.flatMap(m => [m.pn, m.lid]))];
    }
    if (idsDaPesquisa.length) filtros.push({ idWhatsApp: { $in: idsDaPesquisa } });
    const [matches, carteirasNome] = await Promise.all([
      carregarUsuarios({ $or: filtros }),
      carregarCarteirasDaBusca(filtros),
    ]);
    const idsIniciais = verificarLimite([...new Set([...matches, ...carteirasNome]
      .map(u => u.idWhatsApp).filter(normalizarJidUsuario))]);
    if (!idsIniciais.length) return { usuarios: [], total: 0, page, limit, hasMore: false };
    const mappings = await aliasesVerificados([...idsIniciais, ...idsDaPesquisa]);
    const mapaAliases = criarMapaAliases(mappings);
    const allIds = [...new Set(idsIniciais.flatMap(id => mapaAliases.get(id) || [id]))];
    const [perfis, registrados] = await Promise.all([
      carregarUsuarios({ idWhatsApp: { $in: allIds } }, MAX_MATCHES * 2),
      registradosPorId(allIds),
    ]);
    const grupos = new Map();
    for (const id of idsIniciais) {
      const ids = mapaAliases.get(id) || [id];
      grupos.set(ids.slice().sort().join('|'), ids);
    }
    const perfisPorId = new Map(perfis.map(u => [u.idWhatsApp, u]));
    const carteirasPorId = new Map(carteirasNome.map(c => [c.idWhatsApp, c]));
    const encontrados = await Promise.all([...grupos.values()].map(async ids => {
      const candidatos = ids.map(id => perfisPorId.get(id)).filter(Boolean);
      const carteiras = ids.map(id => carteirasPorId.get(id)).filter(Boolean);
      const resumo = await criarResumo(ids, candidatos, mappings, registrados, carteiras);
      return resumo && { ...resumo, score: classificarResultado(q, resumo, [...candidatos, ...carteiras]) };
    }));
    const usuarios = encontrados.filter(Boolean).sort((a, b) =>
      a.score - b.score || a.nome.localeCompare(b.nome, 'pt-BR', { sensitivity: 'base' }) ||
      a.idWhatsApp.localeCompare(b.idWhatsApp));
    const offset = (page - 1) * limit;
    return {
      usuarios: usuarios.slice(offset, offset + limit).map(({ score, warnsPorGrupo, ...user }) => user),
      total: usuarios.length,
      page,
      limit,
      hasMore: page < MAX_PAGE && offset + limit < usuarios.length,
    };
  }

  async function detalhe(rawId) {
    const id = normalizarJidUsuario(rawId);
    if (!id) throw new AdminDirectoryError(400, 'Identificador inválido.');
    const mappings = await aliasesVerificados([id]);
    const ids = criarMapaAliases(mappings).get(id) || [id];
    const [usuarios, registrados, carteiraRaw] = await Promise.all([
      carregarUsuarios({ idWhatsApp: { $in: ids } }, 2),
      registradosPorId(ids),
      querySeguro(CarteiraGrupo.find({
        idWhatsApp: { $in: ids }, idGrupo: { $regex: /@g\.us$/u },
      }).select(WALLET_FIELDS), MAX_MATCHES * 2),
    ]);
    verificarLimite(carteiraRaw, MAX_MATCHES * 2);
    if (!usuarios.length && !carteiraRaw.length) throw new AdminDirectoryError(404, 'Usuário não encontrado.');
    const resumo = await criarResumo(ids, usuarios, mappings, registrados);
    const canonicalId = resumo?.idWhatsApp || id;
    const carteiras = deduplicarCarteiras(carteiraRaw, canonicalId);
    const idsGrupos = carteiras.map(c => c.idGrupo);
    const nomesDocs = idsGrupos.length ? await CarteiraGrupo.aggregate([
      { $match: { idGrupo: { $in: idsGrupos } } },
      { $group: { _id: '$idGrupo', nomeCustom: { $max: '$nomeCustom' }, nomeGrupo: { $max: '$nomeGrupo' } } },
    ]) : [];
    const nomes = Object.fromEntries(nomesDocs.map(g => [g._id, nomeGrupo(g, g._id)]));
    const contratos = idsGrupos.length && ContratoTrabalho ? await ContratoTrabalho.find({
      idGrupo: { $in: idsGrupos }, funcionarioAliases: { $in: ids }, status: 'ativo',
    }).select('idGrupo cargo empresaNome').lean() : [];
    const cargos = new Map(contratos.map(c => [c.idGrupo, c.cargo + ' — ' + c.empresaNome]));
    const numero = value => Number.isFinite(Number(value)) ? Number(value) : 0;
    const grupos = carteiras.map(c => ({
      idGrupo: c.idGrupo,
      nomeGrupo: nomes[c.idGrupo] || nomeGrupo(c, c.idGrupo) || nomeGrupoFallback(c.idGrupo),
      xp: numero(c.xp), level: calcularLevel(numero(c.xp)), gold: numero(c.gold),
      mensagens: numero(c.mensagens), bancoInvestido: numero(c.banco?.amount),
      empregoAtual: cargos.get(c.idGrupo) || c.empregoAtual || null,
    }));
    const total = campo => grupos.reduce((sum, c) => sum + c[campo], 0);
    const xp = total('xp');
    return {
      usuario: {
        ...(resumo || {
          idWhatsApp: canonicalId, nome: nomeExibicaoSeguro(carteiras[0] || {}, canonicalId),
          username: null, telefone: telefoneExibicaoSeguro({}, ids.find(x => x.endsWith('@s.whatsapp.net')) || id),
          uid: null, role: 'user', banido: false, warns: 0, warnsPorGrupo: {}, aliases: ids.filter(x => x !== canonicalId), registrado: false,
        }),
        xp, level: calcularLevel(xp), gold: total('gold'), mensagens: total('mensagens'),
        bancoInvestido: total('bancoInvestido'),
        grupos,
      },
    };
  }
  return { buscar, detalhe };
}

module.exports = {
  AdminDirectoryError, createAdminUserDirectory, lerBusca, montarFiltrosBusca,
  selecionarCarteiraGrupo, deduplicarCarteiras,
};
