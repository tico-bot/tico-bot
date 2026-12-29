'use strict';

const {
  resolveIdentityAliases,
  getParticipantJids,
  resolveIdentityMappings,
  normalizarJidUsuario,
} = require('../../utils/identity/identity');
const {
  obterFaixaEtaria,
  sanitizarTexto,
  perfilAtendePreferenciasPPP,
  gerarCodigoPPP,
  gerarChaveMatch,
} = require('../../utils/public/ppp');
const { getGroupMetadataCached } = require('../../handlers/grupo/helpers');
const { isRateLimitError } = require('../../utils/groups/group-query-cache');

class PppApiError extends Error {
  constructor(status, message, code = 'PPP_ERROR') {
    super(message);
    this.name = 'PppApiError';
    this.status = status;
    this.code = code;
  }
}

function fail(status, message, code) {
  throw new PppApiError(status, message, code);
}

// Reutiliza a lista da rede por poucos segundos e compartilha consultas simultâneas.
// A chave é o próprio socket: uma reconexão nunca herda membros de uma sessão anterior.
const NETWORK_MEMBERS_CACHE_TTL_MS = 8_000;
const networkMembersCache = new WeakMap();

function isGroupJid(value) {
  return typeof value === 'string' && /^\d[\d-]{5,}@g\.us$/i.test(value);
}

function uniqueIds(values = []) {
  return [...new Set(values.map(normalizarJidUsuario).filter(Boolean))];
}

function idsDoPerfil(perfil) {
  return uniqueIds([perfil?.userJid, ...(perfil?.identificadores || [])]);
}

async function aliasesDaSessao(idWhatsApp) {
  const id = normalizarJidUsuario(idWhatsApp);
  if (!id) fail(401, 'A identidade da sessão é inválida.', 'INVALID_SESSION_ID');
  const aliases = await resolveIdentityAliases([id], { includeBrazilianVariants: true });
  return uniqueIds([id, ...aliases]);
}

async function obterSocket(getBotSock) {
  let sock = null;
  try { sock = typeof getBotSock === 'function' ? getBotSock() : null; } catch {}
  // O bot cria o socket antes do evento connection=open. Não expor esse socket
  // intermediário à API evita consultas de grupo durante o handshake do WhatsApp.
  if (!sock || typeof sock.groupMetadata !== 'function'
      || typeof sock.groupFetchAllParticipating !== 'function'
      || !sock.user?.id) {
    fail(503, 'O WhatsApp ainda não está conectado. Aguarde alguns instantes e tente novamente.', 'WHATSAPP_UNAVAILABLE');
  }
  return sock;
}

async function obterContextoGrupo(sock, grupoId) {
  if (!isGroupJid(grupoId)) fail(400, 'Informe um grupo válido.', 'INVALID_GROUP');
  let metadata;
  try {
    metadata = await getGroupMetadataCached(sock, grupoId);
  } catch {
    fail(503, 'Não foi possível confirmar a participação no grupo de origem.', 'GROUP_UNAVAILABLE');
  }
  if (!Array.isArray(metadata?.participants)) {
    fail(503, 'O WhatsApp não retornou os participantes do grupo.', 'GROUP_METADATA_INVALID');
  }
  const membros = new Set();
  for (const participante of metadata.participants) {
    for (const id of getParticipantJids(participante)) membros.add(id);
  }
  return { metadata, membros };
}

function pertenceAoGrupo(membros, ids) {
  return (ids || []).some(id => membros.has(id));
}

async function exigirMembro(sock, grupoId, ids, mensagem = 'Você precisa continuar no grupo de origem para usar este recurso.') {
  const contexto = await obterContextoGrupo(sock, grupoId);
  if (!pertenceAoGrupo(contexto.membros, ids)) fail(403, mensagem, 'GROUP_MEMBERSHIP_REQUIRED');
  return contexto;
}

async function obterMembrosDaRede(sock) {
  if (!sock || typeof sock !== 'object' || typeof sock.groupFetchAllParticipating !== 'function') {
    fail(503, 'Não foi possível consultar os grupos que formam a rede PPP.', 'NETWORK_GROUPS_UNAVAILABLE');
  }

  let cache = networkMembersCache.get(sock);
  const now = Date.now();
  if (cache?.value && cache.expiresAt > now) return cache.value;
  if (cache?.pending) return cache.pending;
  if (!cache) {
    cache = { value: null, expiresAt: 0, pending: null };
    networkMembersCache.set(sock, cache);
  }

  const pending = (async () => {
    let groups;
    let lastError = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        groups = await sock.groupFetchAllParticipating();
        lastError = null;
        break;
      } catch (error) {
        lastError = error;
        // Limite do WhatsApp deve respeitar o cooldown central, sem novas tentativas imediatas.
        if (isRateLimitError(error) || error?.code === 'WHATSAPP_RATE_LIMIT_COOLDOWN') break;
        if (attempt < 3) await new Promise(resolve => setTimeout(resolve, 500 * attempt));
      }
    }

    if (lastError) {
      const reason = String(lastError?.message || lastError || 'erro desconhecido')
        .replace(/[\r\n\t]+/g, ' ')
        .replace(/Bearer\s+[^\s]+/gi, 'Bearer [REDACTED]')
        .replace(/\b\d{5,}@(s\.whatsapp\.net|lid|g\.us)\b/gi, '[JID]')
        .slice(0, 240);
      if (lastError?.code !== 'WHATSAPP_RATE_LIMIT_COOLDOWN') {
        console.error('[API PPP] groupFetchAllParticipating falhou:', reason);
      }
      fail(503, 'Não foi possível consultar os grupos que formam a rede PPP.', 'NETWORK_GROUPS_UNAVAILABLE');
    }

    const groupIds = Object.entries(groups || {})
      .filter(([groupId, cached]) => isGroupJid(groupId) && (!cached?.id || cached.id === groupId))
      .map(([groupId]) => groupId);
    const members = new Set();
    let verifiedGroups = 0;

    for (let index = 0; index < groupIds.length; index += 10) {
      const batch = groupIds.slice(index, index + 10);
      const contexts = await Promise.all(batch.map(async groupId => {
        try {
          const { membros } = await obterContextoGrupo(sock, groupId);
          return membros;
        } catch {
          return null;
        }
      }));

      for (const context of contexts) {
        if (!context) continue;
        verifiedGroups++;
        for (const jid of context) members.add(jid);
      }
    }

    if (groupIds.length && verifiedGroups === 0) {
      fail(503, 'Não foi possível confirmar os participantes dos grupos da rede PPP.', 'NETWORK_MEMBERS_UNAVAILABLE');
    }

    const result = { members, verifiedGroups };
    cache.value = result;
    cache.expiresAt = Date.now() + NETWORK_MEMBERS_CACHE_TTL_MS;
    return result;
  })();

  cache.pending = pending;
  try {
    return await pending;
  } finally {
    if (cache.pending === pending) cache.pending = null;
  }
}

async function exigirIdentidadeNaRede(sock, aliases, network = null) {
  const context = network || await obterMembrosDaRede(sock);
  if (!(aliases || []).some(id => context.members.has(id))) {
    fail(403, 'Você precisa participar de pelo menos um grupo em que o Tico esteja presente para usar a rede PPP.', 'NETWORK_MEMBERSHIP_REQUIRED');
  }
  return context;
}

async function exigirPerfilMembro(sock, perfil, aliases, network = null) {
  const ids = uniqueIds([...aliases, ...idsDoPerfil(perfil)]);
  return exigirIdentidadeNaRede(sock, ids, network);
}

function faixaEtariaSegura(perfil) {
  const derivada = obterFaixaEtaria(perfil?.idade);
  return derivada && derivada === perfil?.faixaEtaria ? derivada : null;
}

function perfilAdultoSeguro(perfil) {
  return faixaEtariaSegura(perfil) === '18+';
}

function perfilPublico(perfil) {
  const faixa = faixaEtariaSegura(perfil);
  return {
    code: perfil.codigo,
    name: sanitizarTexto(perfil.nome, 32) || 'Participante',
    age: perfil.idade,
    ageBand: faixa,
    ageIsSelfDeclared: true,
    bio: sanitizarTexto(perfil.bio, 160),
    sex: perfil.sexo || null,
    gender: perfil.genero || null,
    genderOther: perfil.genero === 'outro' ? sanitizarTexto(perfil.generoOutro, 40) : '',
    orientation: faixa === '18+' ? (perfil.orientacaoSexual || null) : null,
    photoType: ['whatsapp', 'custom', 'none'].includes(perfil.fotoTipo) ? perfil.fotoTipo : 'none',
    createdAt: perfil.createdAt || null,
  };
}

function perfilDoDono(perfil) {
  return {
    ...perfilPublico(perfil),
    preferenceGender: perfil.preferenciaGenero || 'todos',
    ageFilterMin: Number.isInteger(perfil.idadeBuscaMin) ? perfil.idadeBuscaMin : null,
    ageFilterMax: Number.isInteger(perfil.idadeBuscaMax) ? perfil.idadeBuscaMax : null,
    contactEnabled: perfilAdultoSeguro(perfil) && perfil.permitirContato === true,
  };
}

function limitesDaFaixa(faixa) {
  return faixa === '13-17' ? { min: 13, max: 17 } : { min: 18, max: 100 };
}

function validarFiltroIdade(faixa, min, max) {
  if (min === null && max === null) return { min: null, max: null };
  const limites = limitesDaFaixa(faixa);
  if (!Number.isInteger(min) || !Number.isInteger(max)
      || min > max || min < limites.min || max > limites.max) {
    fail(400, 'O filtro de idade precisa permanecer dentro da sua faixa etária.', 'INVALID_AGE_FILTER');
  }
  return { min, max };
}

function sanitizarPerfilInput(body = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    fail(400, 'O corpo da requisição é inválido.', 'INVALID_BODY');
  }
  const allowed = new Set([
    'nome', 'idade', 'bio', 'sexo', 'genero', 'generoOutro',
    'preferenciaGenero', 'idadeBuscaMin', 'idadeBuscaMax',
    'orientacaoSexual', 'permitirContato', 'fotoTipo',
  ]);
  const unknown = Object.keys(body).filter(key => !allowed.has(key));
  if (unknown.length) fail(400, 'A requisição contém campos não permitidos.', 'UNKNOWN_FIELDS');
  return body;
}

function validarCamposPerfil(perfil, body, { creating = false, photoProvided = false } = {}) {
  const input = sanitizarPerfilInput(body);
  if (creating && !Object.hasOwn(input, 'fotoTipo')) {
    fail(400, 'A foto é obrigatória. Escolha a foto do WhatsApp ou envie uma imagem personalizada.', 'PHOTO_REQUIRED');
  }
  const faixaAtual = creating ? null : faixaEtariaSegura(perfil);
  if (!creating && !faixaAtual) {
    fail(409, 'Este perfil contém uma idade e uma faixa etária inconsistentes. Corrija o cadastro antes de editá-lo.', 'PROFILE_AGE_DATA_INCONSISTENT');
  }
  const next = {};

  if (creating || Object.hasOwn(input, 'nome')) {
    const nome = sanitizarTexto(input.nome, 32);
    if (!nome) fail(400, 'O apelido precisa conter entre 1 e 32 caracteres.', 'INVALID_NAME');
    next.nome = nome;
  }
  if (creating || Object.hasOwn(input, 'idade')) {
    const faixa = obterFaixaEtaria(input.idade);
    if (!faixa) fail(400, 'Informe uma idade declarada inteira entre 13 e 100.', 'INVALID_AGE');
    if (!creating && faixa !== faixaAtual) {
      fail(400, 'A edição não pode transferir o perfil entre as faixas 13–17 e 18+. Exclua e cadastre um novo perfil.', 'AGE_BAND_CHANGE_BLOCKED');
    }
    next.idade = Number(input.idade);
    if (creating) next.faixaEtaria = faixa;
  }

  if (Object.hasOwn(input, 'bio')) next.bio = sanitizarTexto(input.bio, 160);
  if (Object.hasOwn(input, 'fotoTipo')) {
    const value = input.fotoTipo;
    if (!['whatsapp', 'none', 'custom'].includes(value)) {
      fail(400, 'Escolha uma origem de foto válida.', 'INVALID_PHOTO_TYPE');
    }
    if (creating && !['whatsapp', 'custom'].includes(value)) {
      fail(400, 'A foto é obrigatória. Escolha a foto do WhatsApp ou envie uma imagem personalizada.', 'PHOTO_REQUIRED');
    }
    if (creating && value === 'custom' && !photoProvided) {
      fail(400, 'Envie a foto personalizada para concluir o cadastro.', 'PHOTO_UPLOAD_REQUIRED');
    }
    if (!creating && value === 'custom' && perfil.fotoTipo !== 'custom') {
      fail(400, 'Envie uma nova foto personalizada antes de selecionar essa opção.', 'PHOTO_UPLOAD_REQUIRED');
    }
    next.fotoTipo = value;
  }
  if (Object.hasOwn(input, 'sexo')) {
    const value = input.sexo;
    if (value !== null && !['masculino', 'feminino', 'intersexo'].includes(value)) {
      fail(400, 'O campo sexo contém uma opção inválida.', 'INVALID_SEX');
    }
    next.sexo = value;
  }
  if (Object.hasOwn(input, 'genero')) {
    const value = input.genero;
    if (value !== null && !['homem', 'mulher', 'nao-binario', 'agenero', 'outro'].includes(value)) {
      fail(400, 'O campo gênero contém uma opção inválida.', 'INVALID_GENDER');
    }
    next.genero = value;
  }
  if (Object.hasOwn(input, 'generoOutro')) next.generoOutro = sanitizarTexto(input.generoOutro, 40);
  const generoFinal = Object.hasOwn(input, 'genero') ? next.genero : perfil?.genero;
  const descricaoGenero = Object.hasOwn(input, 'generoOutro') ? next.generoOutro : perfil?.generoOutro;
  if (generoFinal === 'outro' && !descricaoGenero) {
    fail(400, 'Descreva brevemente sua identidade de gênero na opção Outro.', 'GENDER_DESCRIPTION_REQUIRED');
  }
  if (Object.hasOwn(input, 'genero') && next.genero !== 'outro') next.generoOutro = '';
  if (Object.hasOwn(input, 'preferenciaGenero')) {
    const value = input.preferenciaGenero;
    if (!['todos', 'homem', 'mulher', 'nao-binario', 'agenero', 'outro'].includes(value)) {
      fail(400, 'A preferência de gênero contém uma opção inválida.', 'INVALID_PREFERENCE');
    }
    next.preferenciaGenero = value;
  }
  if (Object.hasOwn(input, 'idadeBuscaMin') || Object.hasOwn(input, 'idadeBuscaMax')) {
    const min = input.idadeBuscaMin ?? null;
    const max = input.idadeBuscaMax ?? null;
    const filter = validarFiltroIdade(next.faixaEtaria || faixaAtual, min, max);
    next.idadeBuscaMin = filter.min;
    next.idadeBuscaMax = filter.max;
  }
  if (Object.hasOwn(input, 'orientacaoSexual')) {
    if ((next.faixaEtaria || faixaAtual) !== '18+') {
      fail(403, 'Orientação sexual está disponível somente para perfis 18+.', 'ADULT_ONLY_FIELD');
    }
    const value = input.orientacaoSexual;
    if (value !== null && !['heterossexual', 'homossexual', 'bissexual', 'pansexual', 'assexual', 'demissexual', 'queer', 'outro'].includes(value)) {
      fail(400, 'A orientação sexual contém uma opção inválida.', 'INVALID_ORIENTATION');
    }
    next.orientacaoSexual = value;
  }
  if (Object.hasOwn(input, 'permitirContato')) {
    if (typeof input.permitirContato !== 'boolean') {
      fail(400, 'A autorização de contacto precisa ser booleana.', 'INVALID_CONTACT_PERMISSION');
    }
    if (input.permitirContato && (next.faixaEtaria || faixaAtual) !== '18+') {
      fail(403, 'A partilha de telefone é reservada a perfis adultos (18+).', 'ADULT_ONLY_CONTACT');
    }
    next.permitirContato = input.permitirContato;
  }
  return next;
}

function bloqueioEntre(perfilA, perfilB) {
  const a = new Set(perfilA?.bloqueados || []);
  const b = new Set(perfilB?.bloqueados || []);
  return idsDoPerfil(perfilB).some(id => a.has(id))
    || idsDoPerfil(perfilA).some(id => b.has(id));
}

function perfilCompativel(autor, alvo) {
  if (!autor || !alvo) return false;
  const faixaAutor = faixaEtariaSegura(autor);
  const faixaAlvo = faixaEtariaSegura(alvo);
  if (!faixaAutor || faixaAutor !== faixaAlvo) return false;
  return Boolean(perfilAtendePreferenciasPPP(autor, alvo) && !bloqueioEntre(autor, alvo));
}

module.exports = {
  PppApiError,
  fail,
  isGroupJid,
  uniqueIds,
  idsDoPerfil,
  aliasesDaSessao,
  obterSocket,
  obterContextoGrupo,
  exigirMembro,
  exigirPerfilMembro,
  obterMembrosDaRede,
  exigirIdentidadeNaRede,
  perfilPublico,
  perfilDoDono,
  faixaEtariaSegura,
  perfilAdultoSeguro,
  limitesDaFaixa,
  sanitizarPerfilInput,
  validarCamposPerfil,
  bloqueioEntre,
  perfilCompativel,
  gerarCodigoPPP,
  gerarChaveMatch,
  resolveIdentityMappings,
};
