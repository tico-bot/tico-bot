'use strict';

// Integração do Tico com a Futebol API própria.
// Em desenvolvimento usa localhost; em produção configure FUTEBOL_API_URL.
const DEFAULT_API_URL = 'https://brasileirao-api-dczc.onrender.com';
const TIME_ZONE = 'America/Cuiaba';

const { enviarMenuComandos } = require('./menus/helpers');
const { formatarCartaoTicoOrnamentado } = require('../utils/mensagens');
const API_TIMEOUT_MS = 10000;

function getApiBaseUrl() {
  const configured = String(process.env.FUTEBOL_API_URL || process.env.BRASILEIRAO_API_URL || '')
    .trim().replace(/\/+$/, '');
  // Prevent an old localhost setting from breaking the bot on Render.
  if (!configured || /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(configured)) {
    return DEFAULT_API_URL;
  }
  return configured;
}

function getApiHeaders() {
  const headers = { Accept: 'application/json' };
  const key = process.env.FUTEBOL_API_KEY || process.env.BRASILEIRAO_API_KEY;
  if (key) headers['X-API-Key'] = key;
  return headers;
}

function apiError(message, code) {
  const error = new Error(message);
  error.code = code || 'FOOTBALL_API_ERROR';
  return error;
}

function directFootballDataPath(endpoint) {
  const parsed = new URL(endpoint, 'https://api.local');
  if (!parsed.pathname.startsWith('/api/futebol/')) return null;
  const apiPath = parsed.pathname.slice('/api/futebol'.length);
  if (apiPath === '/competitions') return null; // The public API already serves this catalogue without a key.
  return '/v4' + apiPath + parsed.search;
}

async function requestFootballDataDirect(endpoint) {
  const token = process.env.FOOTBALL_DATA_API_KEY || process.env.FOOTBALL_API_KEY;
  if (!token) {
    throw apiError(
      'O servidor da API está online, mas o provedor internacional não está configurado. Configure FOOTBALL_DATA_API_KEY no ambiente do Tico.',
      'PROVIDER_NOT_CONFIGURED'
    );
  }
  const path = directFootballDataPath(endpoint);
  if (!path) throw apiError('Esta consulta não tem fallback direto disponível.', 'DIRECT_FALLBACK_UNAVAILABLE');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);
  try {
    const response = await fetch(new URL(path, 'https://api.football-data.org'), {
      headers: { Accept: 'application/json', 'X-Auth-Token': token },
      signal: controller.signal
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      const message = response.status === 403 || response.status === 401
        ? 'A chave FOOTBALL_DATA_API_KEY foi recusada ou não tem acesso a esta competição.'
        : (data?.message || ('football-data.org respondeu com HTTP ' + response.status + '.'));
      throw apiError(message, response.status === 403 || response.status === 401 ? 'PROVIDER_AUTH_ERROR' : 'PROVIDER_HTTP_ERROR');
    }
    return data;
  } catch (error) {
    if (error.name === 'AbortError') throw apiError('O provedor internacional demorou para responder.', 'FOOTBALL_API_TIMEOUT');
    if (error.code) throw error;
    throw apiError('Não consegui conectar ao provedor internacional de futebol.', 'PROVIDER_UNAVAILABLE');
  } finally {
    clearTimeout(timer);
  }
}

async function requestApi(endpoint) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);
  try {
    const url = new URL(endpoint, getApiBaseUrl() + '/');
    const response = await fetch(url, { headers: getApiHeaders(), signal: controller.signal });
    const payload = await response.json().catch(() => null);
    if (!response.ok || payload?.success !== true) {
      // Brazilian tables/matches always come from our API. The public deployment's
      // international provider may lack its key, so international requests fall back
      // to the same football-data.org provider using the bot's existing environment key.
      if (payload?.error?.code === 'PROVIDER_NOT_CONFIGURED' && endpoint.startsWith('/api/futebol/')) {
        return requestFootballDataDirect(endpoint);
      }
      throw apiError(payload?.error?.message || ('A API respondeu com HTTP ' + response.status + '.'), payload?.error?.code || ('HTTP_' + response.status));
    }
    return payload.data;
  } catch (error) {
    // If the public API host is unreachable from the bot's runtime, try the
    // international provider directly. Brazilian tables remain tied to our API.
    if (endpoint.startsWith('/api/futebol/') && !endpoint.endsWith('/competitions') &&
        (error.name !== 'AbortError') && (!error.code || error.code === 'FOOTBALL_API_UNAVAILABLE')) {
      try {
        return await requestFootballDataDirect(endpoint);
      } catch (fallbackError) {
        if (fallbackError.code) throw fallbackError;
        throw apiError('Não consegui conectar nem à nossa API nem ao provedor internacional de futebol.', 'FOOTBALL_API_UNAVAILABLE');
      }
    }
    if (error.name === 'AbortError') {
      throw apiError('A API demorou para responder. Tente novamente em instantes.', 'FOOTBALL_API_TIMEOUT');
    }
    if (error.code) throw error;
    throw apiError('Não consegui conectar à nossa API. Confira se ela está online e se FUTEBOL_API_URL aponta para o endereço correto.', 'FOOTBALL_API_UNAVAILABLE');
  } finally {
    clearTimeout(timer);
  }
}

function localDate(offsetDays = 0) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const date = new Date(Number(values.year), Number(values.month) - 1, Number(values.day) + offsetDays);
  return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
}

function displayDate(value) {
  if (!value) return 'data a definir';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: TIME_ZONE, day: '2-digit', month: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).format(date);
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
  const parts = value.split('-').map(Number);
  const date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  return date.getUTCFullYear() === parts[0] && date.getUTCMonth() === parts[1] - 1 && date.getUTCDate() === parts[2];
}

function numberOr(...values) {
  for (const value of values) {
    if (value !== undefined && value !== null && value !== '' && Number.isFinite(Number(value))) return Number(value);
  }
  return 0;
}

function formatSeasonLabel(season) {
  const startDate = String(season?.startDate || '');
  const endDate = String(season?.endDate || '');
  const startYear = /^\d{4}-/.test(startDate) ? startDate.slice(0, 4) : '';
  const endYear = /^\d{4}-/.test(endDate) ? endDate.slice(0, 4) : '';
  if (!startYear) return '';
  if (endYear && endYear !== startYear) return startYear + '/' + endYear.slice(-2);
  return startYear;
}

function formatInternationalStandings(data, code) {
  const competition = data?.competition || {};
  const allStandings = Array.isArray(data?.standings) ? data.standings : [];
  // Some provider responses can include TOTAL, HOME and AWAY tables together.
  // Prefer the overall ranking so the bot never prints three misleading tables
  // for one league. Keep separate TOTAL tables for group-based competitions.
  const totalStandings = allStandings.filter((item) => item?.type === 'TOTAL');
  const standings = totalStandings.length ? totalStandings : allStandings;
  const seasonLabel = formatSeasonLabel(data?.season);
  const season = seasonLabel ? ' ' + seasonLabel : '';
  const normalizedCode = String(code).toUpperCase();
  const isLeagueTable = ['PL', 'PD', 'BL1', 'SA', 'FL1', 'PPL', 'DED'].includes(normalizedCode);
  const isChampionsLeaguePhase = normalizedCode === 'CL' && standings.some((item) => item?.stage === 'LEAGUE_STAGE');
  const titulo = '🌍 ' + String(competition.name || normalizedCode).toUpperCase() + season;
  const lines = [
    '🏆 *CLASSIFICAÇÃO ATUAL*',
    '',
    '*POS. CLUBE — PTS | J | V | E | D | GP | GC | SG*',
    ...(isChampionsLeaguePhase
      ? ['🎯 *1º–8º — VAGA DIRETA AOS OITAVOS*']
      : isLeagueTable ? ['🏆 *TOP 4 DA TABELA*'] : [])
  ];
  let total = 0;
  let otherPositionsHeaderAdded = false;
  for (const group of standings) {
    const table = Array.isArray(group?.table) ? group.table : [];
    if (!table.length) continue;
    const groupCode = typeof group.group === 'string' && /^GROUP_[A-Z0-9]+$/.test(group.group)
      ? group.group.replace(/^GROUP_/, 'Grupo ') : null;
    const groupLabel = groupCode || (group.group && !['Matchday', 'League phase'].includes(group.group)
      ? group.group : null);
    if (standings.length > 1 || groupLabel) {
      lines.push('', '📋 *' + (groupLabel || (group.type === 'TOTAL' ? 'Classificação geral' : group.type || 'Classificação')) + '*');
    }
    for (const row of table) {
      if (total >= 48) {
        lines.push('', '… classificação abreviada para caber na mensagem.');
        return formatarCartaoFutebol(titulo, lines);
      }
      const team = row.team || {};
      const name = String(team.shortName || team.name || 'Clube').slice(0, 24);
      const pos = numberOr(row.position) || '–';
      if (isChampionsLeaguePhase && Number(pos) === 9) {
        lines.push('━━━━━━━━━━━━━━━━━━', '🎟️ *9º–24º — ZONA DE PLAY-OFFS*', '━━━━━━━━━━━━━━━━━━');
      } else if (isChampionsLeaguePhase && Number(pos) === 25) {
        lines.push('━━━━━━━━━━━━━━━━━━', '⛔ *25º–36º — ELIMINADOS*', '━━━━━━━━━━━━━━━━━━');
      } else if (isLeagueTable && Number(pos) === 5 && !otherPositionsHeaderAdded) {
        lines.push('━━━━━━━━━━━━━━━━━━', '📋 *DEMAIS POSIÇÕES*', '━━━━━━━━━━━━━━━━━━');
        otherPositionsHeaderAdded = true;
      }
      const gd = numberOr(row.goalDifference);
      lines.push(String(pos) + '. ' + name + ' — *' + numberOr(row.points) + ' pts* | ' +
        numberOr(row.playedGames) + 'J | ' + numberOr(row.won) + 'V | ' + numberOr(row.draw) +
        'E | ' + numberOr(row.lost) + 'D | ' + numberOr(row.goalsFor) + 'GP | ' +
        numberOr(row.goalsAgainst) + 'GC | SG ' + (gd > 0 ? '+' : '') + gd);
      total++;
    }
  }
  if (!total) return null;
  lines.push(
    '',
    '📊 *LEGENDA:* Pts = pontos • J = jogos • V = vitórias • E = empates • D = derrotas • GP = gols pró • GC = gols contra • SG = saldo de gols',
    '━━━━━━━━━━━━━━━━━━',
    '🔄 _Consultado em ' + new Date().toLocaleString('pt-BR', { timeZone: TIME_ZONE }) + '_'
  );
  return formatarCartaoFutebol(titulo, lines);
}

function formatMatches(data, filtros = {}) {
  const matches = Array.isArray(data?.matches) ? data.matches : [];
  const periodo = filtros.dateFrom && filtros.dateTo
    ? '📆 Período: ' + filtros.dateFrom + ' a ' + filtros.dateTo
    : null;
  const filtroCompeticao = filtros.code ? '🏆 Filtro: ' + filtros.code : null;
  const rodape = [periodo, filtroCompeticao].filter(Boolean);
  if (!matches.length) {
    return formatarCartaoFutebol('⚠️ JOGOS NÃO ENCONTRADOS', [
      'Não encontrei jogos nesse filtro e período. Tente outra data ou competição.',
      ...rodape,
    ]);
  }
  const competitionName = matches.find((match) => match.competition?.name)?.competition?.name;
  const titulo = '⚽ JOGOS — ' + (competitionName || filtros.code || 'FUTEBOL').toUpperCase();
  const lines = [];
  const orderedMatches = matches.slice().sort((a, b) => {
    const dateA = Date.parse(a?.utcDate || '') || 0;
    const dateB = Date.parse(b?.utcDate || '') || 0;
    return dateA - dateB;
  });
  for (const match of orderedMatches.slice(0, 35)) {
    const home = match.homeTeam?.shortName || match.homeTeam?.name || 'A definir';
    const away = match.awayTeam?.shortName || match.awayTeam?.name || 'A definir';
    const status = String(match.status || '').toUpperCase();
    const scoreData = match.score || {};
    // Prefer the current score during live play, but skip incomplete score
    // objects (for example { home: null, away: null }) instead of hiding a valid fallback.
    const scoreCandidates = ['IN_PLAY', 'PAUSED', 'LIVE', 'EXTRA_TIME', 'PENALTY_SHOOTOUT'].includes(status)
      ? [scoreData.regularTime, scoreData.fullTime, scoreData.halfTime]
      : [scoreData.fullTime, scoreData.regularTime, scoreData.halfTime];
    const current = scoreCandidates.find((candidate) => candidate &&
      candidate.home !== null && candidate.home !== undefined &&
      candidate.away !== null && candidate.away !== undefined) || {};
    const score = current.home !== undefined && current.away !== undefined
      ? '*' + current.home + ' × ' + current.away + '*'
      : 'vs';
    const label = status === 'FINISHED' ? '✅ Encerrado'
      : ['AFTER_EXTRA_TIME'].includes(status) ? '✅ Encerrado após prorrogação'
      : ['AFTER_PENALTIES'].includes(status) ? '✅ Encerrado nos pênaltis'
      : status === 'AWARDED' ? '✅ Resultado atribuído'
      : ['IN_PLAY', 'PAUSED', 'LIVE'].includes(status) ? '🔴 Ao vivo'
      : status === 'EXTRA_TIME' ? '🔴 Prorrogação'
      : status === 'PENALTY_SHOOTOUT' ? '🔴 Disputa de pênaltis'
      : status === 'POSTPONED' ? '⚠️ Adiado'
      : status === 'SUSPENDED' ? '⚠️ Suspenso'
      : ['CANCELED', 'CANCELLED'].includes(status) ? '❌ Cancelado'
      : status === 'TIMED' ? '🕒 Horário confirmado'
      : status === 'SCHEDULED' ? '📅 Agendado'
      : status ? 'ℹ️ ' + status.replace(/_/g, ' ').toLowerCase() : '🕒 Status indisponível';
    const details = [];
    if (Number.isFinite(Number(match.matchday)) && Number(match.matchday) > 0) details.push('Rodada ' + Number(match.matchday));
    const groupCode = typeof match.group === 'string' && /^GROUP_[A-Z0-9]+$/.test(match.group)
      ? match.group.replace(/^GROUP_/, 'Grupo ') : null;
    if (groupCode) details.push(groupCode);
    const phase = ({
      LEAGUE_STAGE: 'Fase de liga', GROUP_STAGE: 'Fase de grupos',
      LAST_16: 'Oitavas de final', QUARTER_FINALS: 'Quartas de final',
      SEMI_FINALS: 'Semifinal', FINAL: 'Final', THIRD_PLACE: 'Disputa do 3º lugar',
      PLAYOFFS: 'Play-off', REGULAR_SEASON: ''
    })[String(match.stage || '').toUpperCase()];
    if (phase && !details.includes(phase)) details.push(phase);
    lines.push('', '📅 ' + displayDate(match.utcDate) + ' — ' + label +
      (details.length ? ' · ' + details.join(' · ') : ''), home + ' ' + score + ' ' + away);
  }
  if (matches.length > 35) lines.push('', '… e mais ' + (matches.length - 35) + ' partidas.');
  lines.push(...rodape);
  return formatarCartaoFutebol(titulo, lines);
}

const FOOTBALL_LEAGUE_ALIASES = Object.freeze({
  champions: 'CL', ucl: 'CL', premier: 'PL', premierleague: 'PL',
  laliga: 'PD', espanhola: 'PD', bundesliga: 'BL1', alema: 'BL1',
  seriea: 'SA', italiana: 'SA', ligue1: 'FL1', francesa: 'FL1',
  portuguesa: 'PPL', ligaportuguesa: 'PPL', eredivisie: 'DED',
  mundial: 'WC', copadomundo: 'WC'
});

function normalizeAlias(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function resolveFootballAlias(rawCommand, prefixes = ['!', '.', '/', ',']) {
  const word = String(rawCommand || '').trim().toLowerCase();
  const prefix = prefixes.find((item) => item && word.startsWith(item));
  if (!prefix) return null;
  const alias = normalizeAlias(word.slice(prefix.length));
  const wantsMatches = alias.endsWith('jg');
  const base = wantsMatches ? alias.slice(0, -2) : alias;

  // The Brazilian table uses the same handler/data source as !brasileirao;
  // its fixtures use the same rounds endpoint as !rodada.
  if (base === 'brasileirao') {
    return {
      code: 'A',
      action: wantsMatches ? 'brazilian-matches' : 'brazilian-standings'
    };
  }

  const code = FOOTBALL_LEAGUE_ALIASES[base];
  return code ? { code, action: wantsMatches ? 'matches' : 'standings' } : null;
}

function formatarCartaoFutebol(titulo, linhas = []) {
  const corpo = (Array.isArray(linhas) ? linhas : [linhas])
    .filter((linha) => !/^━{3,}$/u.test(String(linha ?? '').trim()));
  return formatarCartaoTicoOrnamentado(titulo, corpo);
}

async function send(sock, msg, jid, text) {
  await sock.sendMessage(jid, { text }, { quoted: msg });
}

async function sendCard(sock, msg, jid, titulo, linhas = []) {
  return send(sock, msg, jid, formatarCartaoFutebol(titulo, linhas));
}

async function sendWarning(sock, msg, jid, titulo, mensagem) {
  return sendCard(sock, msg, jid, titulo, [mensagem]);
}

function helpText(prefix = '!') {
  return [
    '⚽ *MENU FUTEBOL*',
    '',
    '🇧🇷 *BRASILEIRÃO*',
    '  ▸ ' + prefix + 'brasileirao [A/B/C/D]',
    '  ▸ ' + prefix + 'brasileiraojg',
    '  ▸ ' + prefix + 'rodada A',
    '  ▸ ' + prefix + 'rodada B',
    '  ▸ ' + prefix + 'rodada C',
    '  ▸ ' + prefix + 'rodada D <grupo>',
    '',
    '🌍 *COMPETIÇÕES*',
    '  ▸ ' + prefix + 'campeonato',
    '  ▸ ' + prefix + 'campeonato <código>',
    '  ▸ ' + prefix + 'classificacao PL',
    '  ▸ ' + prefix + 'champions',
    '  ▸ ' + prefix + 'premier',
    '  ▸ ' + prefix + 'championsjg',
    '  ▸ ' + prefix + 'premierjg',
    '  ▸ ' + prefix + 'laliga',
    '  ▸ ' + prefix + 'laligajg',
    '  ▸ ' + prefix + 'bundesliga',
    '  ▸ ' + prefix + 'bundesligajg',
    '  ▸ ' + prefix + 'seriea',
    '  ▸ ' + prefix + 'serieajg',
    '  ▸ ' + prefix + 'ligue1',
    '  ▸ ' + prefix + 'ligue1jg',
    '  ▸ ' + prefix + 'portuguesa',
    '  ▸ ' + prefix + 'portuguesajg',
    '  ▸ ' + prefix + 'eredivisie',
    '  ▸ ' + prefix + 'eredivisiejg',
    '  ▸ ' + prefix + 'mundial',
    '  ▸ ' + prefix + 'mundialjg',
    '  ▸ ' + prefix + 'clubes <código>',
    '  ▸ ' + prefix + 'artilheiros <código> [n]',
    '',
    '📅 *PARTIDAS*',
    '  ▸ ' + prefix + 'jogos',
    '  ▸ ' + prefix + 'jogos <código>',
    '  ▸ ' + prefix + 'jogos <código> <data-inicial> <data-final>',
    '',
    '⚙️ *MENU*',
    '  ▸ ' + prefix + 'futebol',
    '  ▸ ' + prefix + 'menufutebol',
  ].join('\n');
}

async function handleFutebol(sock, msg, jid, prefix = '!') {
  return enviarMenuComandos(sock, msg, jid, helpText(prefix || '!'));
}

async function handleCompetition(sock, msg, jid, args = []) {
  const code = String(args[0] || '').trim().toUpperCase();
  try {
    if (!code) {
      const data = await requestApi('/api/futebol/competitions');
      const items = Array.isArray(data) ? data : [];
      const list = items.map((item) => '• *' + item.code + '* — ' + item.name).join('\n');
      return sendCard(sock, msg, jid, '🌍 COMPETIÇÕES DISPONÍVEIS', [
        list || 'Nenhuma competição no catálogo.',
        '',
        'Use *!campeonato PL* para ver detalhes.',
      ]);
    }
    const data = await requestApi('/api/futebol/competitions/' + encodeURIComponent(code));
    const season = data.currentSeason || {};
    const lines = [
      data.area?.name ? '📍 Região: ' + data.area.name : null,
      data.type ? '🏆 Tipo: ' + data.type : null,
      season.startDate ? '📅 Temporada: ' + season.startDate + ' a ' + (season.endDate || '?') : null,
      season.currentMatchday ? '🔢 Rodada atual: ' + season.currentMatchday : null,
      data.lastUpdated ? '🔄 Atualizado: ' + displayDate(data.lastUpdated) : null,
      'Tabela: *!classificacao ' + code + '*',
      'Jogos: *!jogos ' + code + '*'
    ].filter(Boolean);
    return sendCard(sock, msg, jid, '🏆 ' + String(data.name || code).toUpperCase(), lines);
  } catch (error) {
    return sendWarning(sock, msg, jid, '❌ FALHA AO CONSULTAR COMPETIÇÃO',
      'Não consegui consultar a competição. Confirme o código com *!campeonato* e verifique a cobertura da chave.\n_' + error.message + '_');
  }
}

function parseGameArgs(args = []) {
  const tokens = args.map((arg) => String(arg).trim()).filter(Boolean);
  let code;
  if (tokens[0] && /^[a-z0-9]{2,5}$/i.test(tokens[0]) &&
      !/^\d{4}-\d{2}-\d{2}$/.test(tokens[0]) &&
      !['hoje', 'amanha', 'amanhã'].includes(tokens[0].toLowerCase())) {
    code = tokens.shift().toUpperCase();
  }
  function convert(value, fallback) {
    const token = String(value || '').toLowerCase();
    if (!token) return fallback;
    if (token === 'hoje') return localDate(0);
    if (token === 'amanha' || token === 'amanhã') return localDate(1);
    return value;
  }
  const dateFrom = convert(tokens[0], localDate(0));
  const dateTo = convert(tokens[1], dateFrom);
  return { code, dateFrom, dateTo };
}

async function handleMatches(sock, msg, jid, args = []) {
  const filters = parseGameArgs(args);
  if (!validDate(filters.dateFrom) || !validDate(filters.dateTo) || filters.dateFrom > filters.dateTo) {
    return sendWarning(sock, msg, jid, '⚠️ PERÍODO INVÁLIDO',
      'Use *!jogos PL 2026-10-28 2026-10-29* (formato AAAA-MM-DD).');
  }
  const params = new URLSearchParams({
    dateFrom: filters.dateFrom, dateTo: filters.dateTo, limit: '35'
  });
  if (filters.code) params.set('competitions', filters.code);
  try {
    const data = await requestApi('/api/futebol/matches?' + params.toString());
    return send(sock, msg, jid, formatMatches(data, filters));
  } catch (error) {
    return sendWarning(sock, msg, jid, '❌ FALHA AO BUSCAR JOGOS',
      'Não consegui buscar as partidas.\n_' + error.message + '_');
  }
}


function formatBrazilianRound(data, division) {
  const rounds = Array.isArray(data?.rounds) ? data.rounds : [];
  if (!rounds.length) return null;
  const titulo = '⚽ BRASILEIRÃO SÉRIE ' + division + ' — RODADA ATUAL';
  const lines = [];
  let total = 0;
  for (const round of rounds) {
    const matches = Array.isArray(round?.matches) ? round.matches : [];
    if (!matches.length) continue;
    lines.push('', '📍 *' + (round.groupName || round.label || ('Rodada ' + (round.number || '?'))) + '*');
    for (const match of matches) {
      if (total >= 24) {
        lines.push('', '… lista abreviada para caber na mensagem.');
        return formatarCartaoFutebol(titulo, lines);
      }
      const home = match.homeTeam?.shortName || match.homeTeam?.name || 'A definir';
      const away = match.awayTeam?.shortName || match.awayTeam?.name || 'A definir';
      const scoreHome = match.score?.home;
      const scoreAway = match.score?.away;
      const hasScore = scoreHome !== null && scoreHome !== undefined &&
        scoreAway !== null && scoreAway !== undefined;
      const score = hasScore ? '*' + scoreHome + ' × ' + scoreAway + '*' : 'vs';
      const when = match.date
        ? (match.date.split('-').reverse().join('/') + (match.time ? ' às ' + match.time : ''))
        : (match.dateTime ? displayDate(match.dateTime) : 'Data a definir');
      const status = String(match.status || '').toLowerCase();
      const state = match.started || ['live', 'in_play', 'paused'].includes(status)
        ? '🔴' : (status === 'finished' ? '✅' : '🕒');
      lines.push('', state + ' ' + when, home + ' ' + score + ' ' + away);
      if (match.venue) lines.push('🏟️ ' + match.venue);
      total++;
    }
  }
  if (!total) return null;
  lines.push('', '🔄 _Consultado em ' +
    new Date().toLocaleString('pt-BR', { timeZone: TIME_ZONE }) + '_');
  return formatarCartaoFutebol(titulo, lines);
}

async function handleBrazilianRound(sock, msg, jid, args = []) {
  const division = String(args[0] || 'A').replace(/^s[eé]rie\s*/i, '').toUpperCase();
  const group = String(args[1] || '').trim();
  if (!['A', 'B', 'C', 'D'].includes(division)) {
    return sendWarning(sock, msg, jid, '⚠️ SÉRIE INVÁLIDA',
      'Use *!rodada A*, *!rodada B*, *!rodada C* ou *!rodada D A1*.');
  }
  if (division === 'D' && !group) {
    return sendWarning(sock, msg, jid, '⚽ RODADA DA SÉRIE D',
      'A Série D é dividida em grupos. Use *!rodada D A1* (ou outro grupo).');
  }
  if (division !== 'D' && group) {
    return sendWarning(sock, msg, jid, 'ℹ️ FILTRO POR GRUPO',
      'Para filtrar por grupo, use a Série D: *!rodada D A1*.');
  }
  try {
    const suffix = group ? '?group=' + encodeURIComponent(group) : '';
    const data = await requestApi('/api/brasileirao/' + division + '/rounds' + suffix);
    const text = formatBrazilianRound(data, division);
    if (!text) throw apiError('Não há jogos de rodada disponíveis nesta consulta.', 'ROUND_UNAVAILABLE');
    return send(sock, msg, jid, text);
  } catch (error) {
    if (division === 'D' && group && error.code === 'GROUP_NOT_FOUND') {
      return sendWarning(sock, msg, jid, 'ℹ️ CALENDÁRIO DA SÉRIE D INDISPONÍVEL',
        'A fonte atual da API não disponibiliza o calendário de partidas da Série D por grupo. ' +
        'A classificação do grupo continua disponível em *!brasileirao D ' + group + '*.');
    }
    return sendWarning(sock, msg, jid, '❌ FALHA AO CARREGAR RODADA',
      'Não consegui carregar a rodada da Série ' + division +
      '. Confira se a API está online e se o grupo foi informado corretamente.\n_' + error.message + '_');
  }
}

async function handleClassification(sock, msg, jid, args = []) {
  const code = String(args[0] || '').trim().toUpperCase();
  if (!code) return sendWarning(sock, msg, jid, '⚠️ COMPETIÇÃO NÃO INFORMADA',
    'Informe a competição. Exemplo: *!classificacao PL*. Use *!campeonato* para ver os códigos.');
  try {
    const data = await requestApi('/api/futebol/competitions/' + encodeURIComponent(code) + '/standings');
    const text = formatInternationalStandings(data, code);
    if (!text) throw apiError('Não há classificação disponível para essa competição neste momento.', 'STANDINGS_UNAVAILABLE');
    return send(sock, msg, jid, text);
  } catch (error) {
    return sendWarning(sock, msg, jid, '❌ FALHA AO CARREGAR CLASSIFICAÇÃO',
      'Não consegui carregar a classificação de *' + code + '*. O provedor pode não oferecer tabelas para essa competição.\n_' + error.message + '_');
  }
}

async function handleTeams(sock, msg, jid, args = []) {
  const code = String(args[0] || '').trim().toUpperCase();
  if (!code) return sendWarning(sock, msg, jid, '⚠️ COMPETIÇÃO NÃO INFORMADA',
    'Informe a competição. Exemplo: *!clubes PL*. Use *!campeonato* para ver os códigos.');
  try {
    const data = await requestApi('/api/futebol/competitions/' + encodeURIComponent(code) + '/teams');
    const teams = Array.isArray(data?.teams) ? data.teams : [];
    if (!teams.length) return sendWarning(sock, msg, jid, '⚠️ CLUBES NÃO ENCONTRADOS',
      'Não encontrei clubes para essa competição.');
    const list = teams.slice(0, 40).map((team, index) =>
      (index + 1) + '. *' + (team.shortName || team.name || 'Clube') + '*' +
      (team.area?.name ? ' — ' + team.area.name : '')
    ).join('\n');
    return sendCard(sock, msg, jid, '👥 CLUBES — ' + String(data.competition?.name || code).toUpperCase(), [
      list,
      ...(teams.length > 40 ? ['… ' + (teams.length - 40) + ' clubes omitidos.'] : []),
    ]);
  } catch (error) {
    return sendWarning(sock, msg, jid, '❌ FALHA AO CARREGAR CLUBES',
      'Não consegui carregar os clubes dessa competição.\n_' + error.message + '_');
  }
}

async function handleScorers(sock, msg, jid, args = []) {
  const code = String(args[0] || '').trim().toUpperCase();
  const n = Number(args[1] || 10);
  const limit = Number.isInteger(n) && n >= 1 && n <= 20 ? n : 10;
  if (!code) return sendWarning(sock, msg, jid, '⚠️ COMPETIÇÃO NÃO INFORMADA',
    'Informe a competição. Exemplo: *!artilheiros PL 10*.');
  try {
    const data = await requestApi('/api/futebol/competitions/' + encodeURIComponent(code) + '/scorers?limit=' + limit);
    const scorers = Array.isArray(data?.scorers) ? data.scorers : [];
    if (!scorers.length) return sendWarning(sock, msg, jid, '⚠️ ARTILHEIROS INDISPONÍVEIS',
      'Não há dados de artilheiros disponíveis para essa competição.');
    const list = scorers.slice(0, limit).map((item, index) => {
      const player = item.player || {};
      const team = item.team?.shortName || item.team?.name || 'Time não informado';
      const assists = item.assists === null || item.assists === undefined ? '' : ' • ' + item.assists + ' assist.';
      return (index + 1) + '. *' + (player.name || 'Jogador') + '* — *' + (item.goals ?? 0) + ' gols*\n   ⚽ ' + team + assists;
    }).join('\n');
    return sendCard(sock, msg, jid, '🥇 ARTILHEIROS — ' + String(data.competition?.name || code).toUpperCase(), [list]);
  } catch (error) {
    return sendWarning(sock, msg, jid, '❌ FALHA AO CARREGAR ARTILHEIROS',
      'Não consegui carregar os artilheiros. A consulta depende da cobertura do provedor.\n_' + error.message + '_');
  }
}

module.exports = {
  getApiBaseUrl, requestApi, directFootballDataPath, validDate, parseGameArgs,
  formatInternationalStandings, formatMatches, formatarCartaoFutebol, helpText, resolveFootballAlias,
  handleFutebol, handleCompetition, handleClassification, handleMatches,
  handleTeams, handleScorers, formatBrazilianRound, handleBrazilianRound
};
