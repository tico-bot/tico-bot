'use strict';

const { isIncludedVipGroup } = require('../config/tico-vip-groups');
const { getActiveCommunitySubscriptionForGroup } = require('./tico-vip-comunidade/beneficios-vip');

const CACHE_TTL_MS = 10_000;
const ERROR_CACHE_TTL_MS = 3_000;
const MAX_CACHE_ENTRIES = 500;
const groupAccessCache = new Map();

function storeCache(cacheKey, status, now, expiresAt = null, ttl = CACHE_TTL_MS) {
  if (groupAccessCache.size >= MAX_CACHE_ENTRIES) {
    for (const [key, entry] of groupAccessCache) {
      if (entry.cacheUntil <= now) groupAccessCache.delete(key);
    }
    if (groupAccessCache.size >= MAX_CACHE_ENTRIES) {
      groupAccessCache.delete(groupAccessCache.keys().next().value);
    }
  }

  const cacheUntil = expiresAt
    ? Math.min(now + ttl, expiresAt)
    : now + ttl;
  groupAccessCache.set(cacheKey, { status, cacheUntil });
}

async function getGroupAccessStatus(groupId, options = {}) {
  const nowDate = options.now instanceof Date ? options.now : new Date();
  const now = nowDate.getTime();

  if (typeof groupId !== 'string' || !groupId.endsWith('@g.us')) return 'unavailable';
  const instanceRole = String(options.instanceRole || process.env.TICO_INSTANCE_ROLE || 'primary')
    .trim().toLowerCase();
  // Consultas com dependências injetadas não compartilham o cache de produção.
  const useCache = options.skipCache !== true && !options.Subscription && !options.GroupConfig &&
    !options.getCommunitySubscription && options.secondaryMongoUri === undefined;
  const instanceId = String(options.instanceId ?? process.env.TICO_INSTANCE_ID ?? '').trim();
  const cacheKey = groupId + ':' + JSON.stringify([instanceRole, instanceId]);
  if (instanceRole !== 'secondary' && isIncludedVipGroup(groupId)) return 'full';

  // Concessões vitalícias do Tico VIP Comunidade pertencem ao número principal.
  // Elas precisam ser reconhecidas pela mesma política que decide o modo grátis.
  if (instanceRole === 'primary') {
    const lifetimeCommunity = await getActiveCommunitySubscriptionForGroup(groupId, {
      instanceRole,
      now: nowDate,
    });
    if (lifetimeCommunity?.lifetimeGrant === true) {
      if (useCache) {
        storeCache(cacheKey, 'full', now);
      }
      return 'full';
    }
  }

  if (useCache) {
    const cached = groupAccessCache.get(cacheKey);
    if (cached && cached.cacheUntil > now) return cached.status;
  }

  try {
    // O VIP manual concede acesso completo sem alterar a assinatura de cobrança.
    // Só é consultado no número principal, seguindo a mesma separação dos VIP incluídos.
    const GroupConfig = options.GroupConfig || (!options.Subscription ? require('../models/GrupoConfig') : null);
    if (instanceRole !== 'secondary' && GroupConfig?.findOne) {
      try {
        let configQuery = GroupConfig.findOne({ idGrupo: groupId });
        if (configQuery && typeof configQuery.select === 'function') {
          configQuery = configQuery.select('planoAcessoManual');
        }
        if (configQuery && typeof configQuery.lean === 'function') configQuery = configQuery.lean();
        const config = await configQuery;
        if (config?.planoAcessoManual === 'vip') {
          if (useCache) {
            storeCache(cacheKey, 'full', now);
          }
          return 'full';
        }
      } catch (error) {
        console.warn('[TicoAccess] Não foi possível consultar o plano manual do grupo:', error?.message || error);
      }
    }

    const Subscription = options.Subscription || require('../models/billing/TicoBilling').Subscription;
    if (!Subscription || typeof Subscription.findOne !== 'function') return 'unavailable';

    let query = Subscription.findOne({
      groupId,
      status: 'active',
      expiresAt: { $gt: nowDate },
    });
    if (query && typeof query.lean === 'function') query = query.lean();
    const subscription = await query;

    const expiresAt = subscription ? new Date(subscription.expiresAt).getTime() : NaN;
    const active = Boolean(
      subscription &&
      ['basic', 'support'].includes(subscription.plan) &&
      subscription.status === 'active' &&
      Number.isFinite(expiresAt) &&
      expiresAt > now
    );
    if (active) {
      if (useCache) {
        storeCache(cacheKey, 'full', now, expiresAt);
      }
      return 'full';
    }

    // O plano comunitário só concede acesso completo dentro do processo
    // secundário. O número principal nunca herda os dados ou os direitos
    // operacionais da instância dedicada.
    const secondaryUri = String(options.secondaryMongoUri ?? process.env.TICO_SECONDARY_MONGO_URI ?? '').trim();
    let communitySubscription = null;
    if (instanceRole === 'secondary' && secondaryUri && instanceId) {
      const lookup = options.getCommunitySubscription ||
        ((id, currentTime) => require('./tico-vip-comunidade/runtime')
          .getActiveCommunitySubscriptionForGroup(id, currentTime));
      communitySubscription = await lookup(groupId, nowDate);
      if (communitySubscription?.instanceId !== instanceId) communitySubscription = null;
    }

    const communityExpiry = communitySubscription
      ? new Date(communitySubscription.expiresAt).getTime()
      : NaN;
    const communityActive = Boolean(
      communitySubscription &&
      communitySubscription.status === 'active' &&
      Number.isFinite(communityExpiry) &&
      communityExpiry > now &&
      typeof communitySubscription.dedicatedNumber === 'string' &&
      /^\+?[0-9]{8,15}$/.test(communitySubscription.dedicatedNumber.trim())
    );
    const status = communityActive ? 'full' : 'limited';

    if (useCache) {
      storeCache(cacheKey, status, now, communityActive ? communityExpiry : null);
    }
    return status;
  } catch (error) {
    if (useCache) {
      storeCache(cacheKey, 'unavailable', now, null, ERROR_CACHE_TTL_MS);
    }
    console.error('[TicoAccess] Não foi possível verificar a assinatura do grupo:', error?.message || error);
    return 'unavailable';
  }
}

function invalidateGroupAccessCache(groupId) {
  if (!groupId) return groupAccessCache.clear();
  for (const key of groupAccessCache.keys()) {
    if (key.startsWith(groupId + ':')) groupAccessCache.delete(key);
  }
}

const FREE_GROUP_COMMANDS = Object.freeze([
  // Figurinhas: 2
  's', 'sa',

  // Utilidades e perfil: 17
  'ping', 'cep', 'clima', 'calcular', 'moedas', 'traduzir', 'inverter',
  'gerarnome', 'morse', 'demorse', 'perfil', 'bio', 'level', 'ranklevel',
  'qrcode', 'piada', 'fato',

  // Economia: 17
  'prata', 'loja', 'inventario', 'buy', 'vender', 'garimpar', 'minerar',
  'explorar', 'pesquisar', 'minerios', 'missao', 'rankprata',
  'fazenda', 'invfazenda', 'lojasementes', 'plantar', 'colher',

  // Jogos e continuacoes necessarias para completar partidas: 24
  'quiz', 'quizhelp', 'quizfut', 'quizgeo', 'quizhis', 'quizmat', 'quizctec',
  'quizanime', 'anagrama', 'ppt', 'forca', 'letra', 'chutar', 'adivinha',
  'palpite', 'contas', 'resp', 'charada', 'termo', 'tentar', 'velha',
  'jogar', 'dado', 'sorte',

  // Entretenimento: 5
  'animal', 'memoria', 'vilao', 'heroi', 'previsao',
]);

const FREE_GROUP_COMMAND_SET = new Set(FREE_GROUP_COMMANDS);

const FREE_GROUP_COMMAND_ALIASES = Object.freeze({
  gold: 'prata',
  real: 'prata',
  reais: 'prata',
  inv: 'inventario',
  missoes: 'missao',
  rankgold: 'rankprata',
  quizfutebol: 'quizfut',
  charadas: 'charada',
  codigomorse: 'morse',
  decodificarmorse: 'demorse',
  nivel: 'level',
  mylevel: 'level',
  meunivel: 'level',
  ranknivel: 'ranklevel',
  rankxp: 'ranklevel',
  toplevel: 'ranklevel',
  topnivel: 'ranklevel',
  lojavara: 'varas',
  varapesca: 'varas',
  lojaisca: 'iscas',
  isca: 'iscas',
  pesca: 'pescar',
  invpesca: 'inventariopesca',
  minhapesca: 'inventariopesca',
});

const COMMUNITY_MANAGEMENT_COMMANDS = new Set([
  // Comandos de cadastro/remoção têm validação própria de titularidade e admin.
  'comunidade', 'comgrupos', 'comadd', 'comrem', 'comlimites',
  'compainel', 'comstatus', 'comsuporte', 'comnumero',
  'botconfig', 'botnome', 'botfoto',
  'legendaban', 'fundoban', 'banconfig', 'banpadrao',
]);

const FREE_GROUP_COMMAND_DEPENDENCIES = new Set([
  // Categories opened from the text-mode store menu.
  'lojafood', 'lojapet', 'lojafamilia', 'lojatec', 'lojacasal',

  // Complete fishing loop exposed as a category by !loja and !menujogos.
  'pescar', 'varas', 'iscas', 'buypesca', 'inventariopesca',
  'sellpesca', 'givepesca', 'rankingpesca', 'statspesca',
]);

const NATAL_GROUP_COMMANDS = new Set(['arvore', 'enfeite', 'presente']);

const FREE_GROUP_INTERNAL_INTERACTIVE_COMMANDS = new Set([
  'quizresposta',
  'ticoloja-categoria',
  'ticoloja-item',
  'ticoloja-confirm',
  'ticoloja-cancel',
]);

const FREE_GROUP_MENU_COMMANDS = new Set([
  'menu',
  'menufig',
  'menuefeitos',
  'alteradores',
  'menuadm',
  'menujogos',
  'brincadeiras',
  'menuppp',
  'menuprata',
  'menugold',
  'menumarket',
  'menumercado',
  'menuroubar',
  'menusec',
  'menupet',
  'menumediev',
  'menucasal',
  'menurelacionamento',
  'menurelacionamentos',
  'menuaniversario',
  'menufilho',
  'menuutil',
  'menuwork',
  'menuemprego',
  'menuvip',
  'meupainel',
  'painel',
  'site',
  'link',
  'menubaixar',
  'menufutebol',
]);

function normalizarNomeComando(valor) {
  return String(valor || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function extrairComandoEArgumentos(texto) {
  const semPrefixo = String(texto || '').trim().replace(/^[^\p{L}\p{N}]+/u, '');
  const correspondencia = semPrefixo.match(/^([\p{L}\p{N}_-]+)(?:\s+([\s\S]*))?$/u);
  if (!correspondencia) return null;
  return {
    nome: normalizarNomeComando(correspondencia[1]),
    argumentos: String(correspondencia[2] || '').trim(),
  };
}

function isFreeGroupCommandAllowed(commandText, options = {}) {
  const comando = extrairComandoEArgumentos(commandText);
  if (!comando || !comando.nome) return false;

  const { nome, argumentos } = comando;

  // Community management and the group prefix have dedicated admin validation.
  if (COMMUNITY_MANAGEMENT_COMMANDS.has(nome) || nome === 'prefixo') return true;

  // The personal activity lookup is read-only; weekly administration still requires full access.
  if (nome === 'atividade' || nome === 'actividade') return argumentos.length === 0;

  // Menus are read-only navigation. Commands displayed in them remain gated.
  if (FREE_GROUP_MENU_COMMANDS.has(nome)) return true;
  if (nome === 'planos') return argumentos.length === 0;
  // Retirada de consentimento não exige renovação do plano.
  if (['destaque','sugestaogrupo'].includes(nome)&&/^retirar\s+[a-f0-9]{12}$/iu.test(argumentos))return true;

  // Quiz and shop buttons use Tico-owned callbacks, not public free commands.
  if (FREE_GROUP_INTERNAL_INTERACTIVE_COMMANDS.has(nome)) {
    const callback = extrairComandoEArgumentos(options.interactiveCommand);
    return Boolean(
      callback &&
      callback.nome === nome &&
      callback.argumentos === argumentos
    );
  }

  const comandoCanonico = FREE_GROUP_COMMAND_ALIASES[nome] || nome;

  // Natal: the handler validates group context and protects management options with admin checks.
  if (NATAL_GROUP_COMMANDS.has(comandoCanonico)) return true;

  // Auxiliary routes complete features already exposed by the free catalog.
  if (FREE_GROUP_COMMAND_DEPENDENCIES.has(comandoCanonico) || comandoCanonico === 'autorename') return true;
  if (!FREE_GROUP_COMMAND_SET.has(comandoCanonico)) return false;

  // The handler itself verifies admin status before changing group XP settings.
  if (comandoCanonico === 'level' && argumentos && !/^(on|off)$/iu.test(argumentos)) return false;

  return true;
}

function buildLimitedGroupAccessNotice(prefix = '!') {
  const commandPrefix = String(prefix || '!').trim() || '!';
  return [
    '\u26A0\uFE0F MODO GR\u00C1TIS',
    '',
    'Este grupo utiliza o acesso gratuito do Tico.',
    '',
    '65 COMANDOS PRINCIPAIS + 14 AUXILIARES',
    'Use ' + commandPrefix + 'menu para consultar o cat\u00E1logo completo do Tico B\u00E1sico.',
    'Os auxiliares completam os jogos, as categorias da loja e o sistema de pesca.',
    'Os demais comandos e recursos continuam bloqueados neste plano.',
    '',
    'QUER LIBERAR TODOS OS RECURSOS?',
    'Consulte os planos dispon\u00EDveis com ' + commandPrefix + 'planos no privado do Tico.',
  ].join('\n');
}

module.exports = {
  getGroupAccessStatus,
  invalidateGroupAccessCache,
  buildLimitedGroupAccessNotice,
  FREE_GROUP_COMMANDS,
  FREE_GROUP_COMMAND_ALIASES,
  FREE_GROUP_MENU_COMMANDS,
  FREE_GROUP_COMMAND_DEPENDENCIES,
  FREE_GROUP_INTERNAL_INTERACTIVE_COMMANDS,
  COMMUNITY_MANAGEMENT_COMMANDS,
  isFreeGroupCommandAllowed,
};
