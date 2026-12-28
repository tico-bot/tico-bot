'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { juntarContinuacoesVisuais } = require('../helpers/texto-formatado');
const stringWidth = require('string-width');
const {
  validDate,
  parseGameArgs,
  formatInternationalStandings,
  formatBrazilianRound,
  formatMatches,
  helpText,
  getApiBaseUrl,
  directFootballDataPath,
  resolveFootballAlias
} = require('../../src/handlers/futebol-api');

function assertCabecalhoFutebol(texto, titulo) {
  const linhas = texto.split(/\r?\n/u);
  const linhaTitulo = `┋✦ ${titulo} ✦`;
  const ornamento = '⋆｡𖦹°⭒✦⭒°𖦹｡⋆';
  const molduraBase = `┏┉${ornamento}┉┓`;
  const extensao = Math.ceil(Math.max(0, stringWidth(linhaTitulo) - stringWidth(molduraBase)) / 2);
  const margem = '┉'.repeat(1 + extensao);

  assert.equal(linhas[0], `┏${margem}${ornamento}${margem}┓`);
  assert.equal(linhas[1], linhaTitulo);
  assert.equal(linhas[2], `┗${margem}${ornamento}${margem}┛`);
  assert.equal(stringWidth(linhas[0]), stringWidth(linhas[2]));
  assert.equal(stringWidth(linhas[0]), stringWidth(linhas.at(-1)));
  assert.doesNotMatch(juntarContinuacoesVisuais(texto), /╔════════|RESPOSTA/u);
}

test('validDate accepts valid ISO dates and rejects invalid calendar dates', () => {
  assert.equal(validDate('2026-10-28'), true);
  assert.equal(validDate('2026-02-30'), false);
  assert.equal(validDate('28/10/2026'), false);
});

test('parseGameArgs supports competition codes and explicit date ranges', () => {
  assert.deepEqual(parseGameArgs(['PL', '2026-10-28', '2026-10-29']), {
    code: 'PL', dateFrom: '2026-10-28', dateTo: '2026-10-29'
  });
  assert.deepEqual(parseGameArgs(['2026-10-28']), {
    code: undefined, dateFrom: '2026-10-28', dateTo: '2026-10-28'
  });
});

test('international standings format club stats as a readable WhatsApp table', () => {
  const text = formatInternationalStandings({
    competition: { name: 'Premier League' },
    season: { startDate: '2026-08-01' },
    standings: [{
      type: 'TOTAL',
      group: 'Matchday',
      table: [{
        position: 1, team: { name: 'Arsenal', shortName: 'Arsenal' },
        points: 24, playedGames: 10, won: 8, draw: 0, lost: 2, goalDifference: 15
      }]
    }]
  }, 'PL');
  assertCabecalhoFutebol(text, '🌍 PREMIER LEAGUE 2026');
  assert.match(juntarContinuacoesVisuais(text), /PREMIER LEAGUE/);
  assert.match(juntarContinuacoesVisuais(text), /Arsenal/);
  assert.match(juntarContinuacoesVisuais(text), /24 pts/);
  assert.doesNotMatch(juntarContinuacoesVisuais(text), /Matchday/);
  assert.match(juntarContinuacoesVisuais(text), /8V \| 0E \| 2D/);
});

test('league standings label the top four correctly, show season range and goal totals', () => {
  const row = (position, name, points, won, draw, lost, goalsFor, goalsAgainst) => ({
    position,
    team: { name, shortName: name },
    points,
    playedGames: won + draw + lost,
    won,
    draw,
    lost,
    goalsFor,
    goalsAgainst,
    goalDifference: goalsFor - goalsAgainst
  });
  const text = formatInternationalStandings({
    competition: { name: 'Premier League' },
    season: { startDate: '2026-08-01', endDate: '2027-05-31' },
    standings: [{
      type: 'TOTAL',
      table: [
        row(1, 'Man City', 21, 7, 0, 1, 20, 9),
        row(2, 'Arsenal', 21, 7, 0, 1, 13, 5),
        row(3, 'Brighton', 16, 5, 1, 2, 23, 7),
        row(4, 'Liverpool', 15, 4, 3, 1, 11, 8),
        row(5, 'Chelsea', 13, 4, 1, 3, 17, 15)
      ]
    }]
  }, 'PL');

  assert.match(juntarContinuacoesVisuais(text), /PREMIER LEAGUE 2026\/27/);
  assertCabecalhoFutebol(text, '🌍 PREMIER LEAGUE 2026/27');
  assert.ok(juntarContinuacoesVisuais(text).indexOf('TOP 4 DA TABELA') < juntarContinuacoesVisuais(text).indexOf('1. Man City'));
  assert.ok(juntarContinuacoesVisuais(text).indexOf('4. Liverpool') < juntarContinuacoesVisuais(text).indexOf('DEMAIS POSIÇÕES'));
  assert.ok(juntarContinuacoesVisuais(text).indexOf('DEMAIS POSIÇÕES') < juntarContinuacoesVisuais(text).indexOf('5. Chelsea'));
  assert.match(juntarContinuacoesVisuais(text), /20GP \| 9GC \| SG \+11/);
  assert.match(juntarContinuacoesVisuais(text), /GP = gols pró \• GC = gols contra/);
});

test('Champions League league phase marks direct qualification, play-offs and elimination zones', () => {
  const row = (position, name) => ({
    position,
    team: { name, shortName: name },
    points: 9,
    playedGames: 3,
    won: 3,
    draw: 0,
    lost: 0,
    goalsFor: 8,
    goalsAgainst: 2,
    goalDifference: 6
  });
  const text = formatInternationalStandings({
    competition: { name: 'UEFA Champions League' },
    season: { startDate: '2026-09-08', endDate: '2027-01-27' },
    standings: [{
      type: 'TOTAL',
      stage: 'LEAGUE_STAGE',
      group: 'League phase',
      table: [
        row(1, 'Paris'), row(8, 'Barcelona'), row(9, 'Como'),
        row(24, 'PSV'), row(25, 'Fenerbahçe'), row(36, 'Club Brugge')
      ]
    }]
  }, 'CL');

  assert.match(juntarContinuacoesVisuais(text), /UEFA CHAMPIONS LEAGUE 2026\/27/);
  assertCabecalhoFutebol(text, '🌍 UEFA CHAMPIONS LEAGUE 2026/27');
  assert.ok(juntarContinuacoesVisuais(text).indexOf('VAGA DIRETA AOS OITAVOS') < juntarContinuacoesVisuais(text).indexOf('1. Paris'));
  assert.ok(juntarContinuacoesVisuais(text).indexOf('8. Barcelona') < juntarContinuacoesVisuais(text).indexOf('ZONA DE PLAY-OFFS'));
  assert.ok(juntarContinuacoesVisuais(text).indexOf('ZONA DE PLAY-OFFS') < juntarContinuacoesVisuais(text).indexOf('9. Como'));
  assert.ok(juntarContinuacoesVisuais(text).indexOf('24. PSV') < juntarContinuacoesVisuais(text).indexOf('25º–36º — ELIMINADOS'));
  assert.ok(juntarContinuacoesVisuais(text).indexOf('ELIMINADOS') < juntarContinuacoesVisuais(text).indexOf('25. Fenerbahçe'));
  assert.match(juntarContinuacoesVisuais(text), /36. Club Brugge/);
});

test('standings formatter excludes HOME and AWAY splits when the overall TOTAL table exists', () => {
  const teamRow = (position, name, points) => ({
    position, team: { name, shortName: name }, points,
    playedGames: 8, won: 2, draw: 2, lost: 4,
    goalsFor: 10, goalsAgainst: 12, goalDifference: -2
  });
  const text = formatInternationalStandings({
    competition: { name: 'Premier League' },
    season: { startDate: '2026-08-01', endDate: '2027-05-31' },
    standings: [
      { type: 'TOTAL', table: [teamRow(1, 'Overall Leader', 21)] },
      { type: 'HOME', table: [teamRow(1, 'Home-only Leader', 15)] },
      { type: 'AWAY', table: [teamRow(1, 'Away-only Leader', 12)] }
    ]
  }, 'PL');

  assert.match(juntarContinuacoesVisuais(text), /Overall Leader/);
  assert.doesNotMatch(juntarContinuacoesVisuais(text), /Home-only Leader|Away-only Leader|\*HOME\*|\*AWAY\*/);
});

test('match formatter handles scheduled matches and empty schedules', () => {
  const empty = formatMatches({ matches: [] });
  assertCabecalhoFutebol(empty, '⚠️ JOGOS NÃO ENCONTRADOS');
  assert.match(empty, /Não encontrei jogos/);
  const text = formatMatches({
    matches: [{
      utcDate: '2026-10-28T19:00:00Z',
      status: 'FINISHED',
      homeTeam: { name: 'Arsenal', shortName: 'Arsenal' },
      awayTeam: { name: 'Chelsea', shortName: 'Chelsea' },
      score: { fullTime: { home: 2, away: 1 } },
      matchday: 9,
      stage: 'REGULAR_SEASON',
      competition: { name: 'Premier League' }
    }]
  });
  assert.match(juntarContinuacoesVisuais(text), /Arsenal/);
  assert.match(juntarContinuacoesVisuais(text), /2 × 1/);
  assertCabecalhoFutebol(text, '⚽ JOGOS — PREMIER LEAGUE');
  assert.match(juntarContinuacoesVisuais(text), /PREMIER LEAGUE/);
  assert.match(juntarContinuacoesVisuais(text), /Rodada 9/);
});

test('match formatter sorts kick-off times and handles live, postponed and awarded fixtures', () => {
  const text = formatMatches({
    matches: [
      {
        utcDate: '2026-10-29T20:00:00Z', status: 'AWARDED', matchday: 10,
        homeTeam: { shortName: 'Roma' }, awayTeam: { shortName: 'Milan' },
        score: { fullTime: { home: 3, away: 0 } },
        competition: { name: 'Serie A' }, stage: 'REGULAR_SEASON'
      },
      {
        utcDate: '2026-10-28T19:00:00Z', status: 'IN_PLAY', matchday: 9,
        homeTeam: { shortName: 'Inter' }, awayTeam: { shortName: 'Juventus' },
        score: {
          regularTime: { home: 2, away: 1 },
          fullTime: { home: 1, away: 0 },
          halfTime: { home: 1, away: 0 }
        },
        competition: { name: 'Serie A' }, stage: 'REGULAR_SEASON'
      },
      {
        utcDate: '2026-10-30T18:00:00Z', status: 'POSTPONED',
        homeTeam: { shortName: 'Napoli' }, awayTeam: { shortName: 'Lazio' },
        score: { fullTime: { home: null, away: null } },
        competition: { name: 'Serie A' }
      }
    ]
  });

  assert.ok(juntarContinuacoesVisuais(text).indexOf('Inter') < juntarContinuacoesVisuais(text).indexOf('Roma'));
  assert.ok(juntarContinuacoesVisuais(text).indexOf('Roma') < juntarContinuacoesVisuais(text).indexOf('Napoli'));
  assert.match(juntarContinuacoesVisuais(text), /2 × 1/);
  assert.match(juntarContinuacoesVisuais(text), /Ao vivo · Rodada 9/);
  assert.match(juntarContinuacoesVisuais(text), /Resultado atribuído/);
  assert.match(juntarContinuacoesVisuais(text), /Adiado/);
  assert.match(juntarContinuacoesVisuais(text), /Napoli vs Lazio/);
});

test('Brazilian round formatter presents matches and score safely', () => {
  const text = formatBrazilianRound({
    rounds: [{
      number: 33, label: '33ª rodada',
      matches: [{
        date: '2026-10-28', time: '19:30', status: 'scheduled',
        homeTeam: { name: 'Fluminense', shortName: 'FLU' },
        awayTeam: { name: 'Internacional', shortName: 'INT' },
        score: { home: null, away: null }, venue: 'Maracanã'
      }]
    }]
  }, 'A');
  assertCabecalhoFutebol(text, '⚽ BRASILEIRÃO SÉRIE A — RODADA ATUAL');
  assert.match(juntarContinuacoesVisuais(text), /SÉRIE A/);
  assert.match(juntarContinuacoesVisuais(text), /FLU vs INT/);
  assert.match(juntarContinuacoesVisuais(text), /28\/10\/2026 às 19:30/);
  assert.match(juntarContinuacoesVisuais(text), /Maracanã/);
});

test('football help includes commands for tables, fixtures and scorers', () => {
  const text = helpText('.');
  assert.match(juntarContinuacoesVisuais(text), /\.brasileirao/);
  assert.match(juntarContinuacoesVisuais(text), /\.brasileiraojg/);
  assert.match(juntarContinuacoesVisuais(text), /\.classificacao PL/);
  assert.match(juntarContinuacoesVisuais(text), /\.jogos/);
  assert.match(juntarContinuacoesVisuais(text), /\.artilheiros/);
});

test('league aliases recognise configured prefixes and distinguish standings from fixtures', () => {
  assert.deepEqual(resolveFootballAlias('/champions', ['!', '.', '/', ',']), { code: 'CL', action: 'standings' });
  assert.deepEqual(resolveFootballAlias('!premier', ['!', '.', '/', ',']), { code: 'PL', action: 'standings' });
  assert.deepEqual(resolveFootballAlias('.championsjg', ['!', '.', '/', ',']), { code: 'CL', action: 'matches' });
  assert.deepEqual(resolveFootballAlias('/bundesligajg', ['!', '.', '/', ',']), { code: 'BL1', action: 'matches' });
  assert.deepEqual(resolveFootballAlias('/laligajg', ['!', '.', '/', ',']), { code: 'PD', action: 'matches' });
  assert.deepEqual(resolveFootballAlias('/serieajg', ['!', '.', '/', ',']), { code: 'SA', action: 'matches' });
  assert.deepEqual(resolveFootballAlias('/ligue1jg', ['!', '.', '/', ',']), { code: 'FL1', action: 'matches' });
  assert.deepEqual(resolveFootballAlias('/portuguesajg', ['!', '.', '/', ',']), { code: 'PPL', action: 'matches' });
  assert.deepEqual(resolveFootballAlias('/eredivisiejg', ['!', '.', '/', ',']), { code: 'DED', action: 'matches' });
  assert.deepEqual(resolveFootballAlias('/brasileirao', ['!', '.', '/', ',']), { code: 'A', action: 'brazilian-standings' });
  assert.deepEqual(resolveFootballAlias('/brasileirão', ['!', '.', '/', ',']), { code: 'A', action: 'brazilian-standings' });
  assert.deepEqual(resolveFootballAlias('/brasileiraojg', ['!', '.', '/', ',']), { code: 'A', action: 'brazilian-matches' });
  assert.deepEqual(resolveFootballAlias('/brasileirãojg', ['!', '.', '/', ',']), { code: 'A', action: 'brazilian-matches' });
  assert.equal(resolveFootballAlias('/naoliga', ['!', '.', '/', ',']), null);
});

test('direct fallback maps competition and matches URLs to football-data.org v4', () => {
  assert.equal(directFootballDataPath('/api/futebol/competitions/CL/standings'), '/v4/competitions/CL/standings');
  assert.equal(directFootballDataPath('/api/futebol/competitions/PL/scorers?limit=5'), '/v4/competitions/PL/scorers?limit=5');
  assert.equal(directFootballDataPath('/api/futebol/matches?dateFrom=2026-10-28&dateTo=2026-10-29&competitions=PL'), '/v4/matches?dateFrom=2026-10-28&dateTo=2026-10-29&competitions=PL');
  assert.equal(directFootballDataPath('/api/brasileirao/A/standings'), null);
});

test('API URL can be configured for local and hosted environments', () => {
  const before = process.env.FUTEBOL_API_URL;
  process.env.FUTEBOL_API_URL = 'https://example.test/';
  assert.equal(getApiBaseUrl(), 'https://example.test');
  process.env.FUTEBOL_API_URL = 'http://127.0.0.1:3100';
  assert.equal(getApiBaseUrl(), 'https://brasileirao-api-dczc.onrender.com');
  if (before === undefined) delete process.env.FUTEBOL_API_URL;
  else process.env.FUTEBOL_API_URL = before;
});


test('network failure uses configured provider fallback for international competitions', async () => {
  const { spawnSync } = require('node:child_process');
  const script = String.raw`
    const assert = require('node:assert/strict');
    const football = require('./src/handlers/futebol-api');
    process.env.FOOTBALL_DATA_API_KEY = 'unit-test-key';
    process.env.FUTEBOL_API_URL = 'https://unreachable.invalid';
    let calls = 0;
    global.fetch = async (url, options) => {
      calls++;
      if (String(url).startsWith('https://unreachable.invalid/')) throw new TypeError('fetch failed');
      assert.equal(String(url), 'https://api.football-data.org/v4/competitions/PL/standings');
      assert.equal(options.headers['X-Auth-Token'], 'unit-test-key');
      return { ok: true, status: 200, json: async () => ({ competition: { name: 'Premier League' }, standings: [{ table: [{ position: 1, team: { name: 'Arsenal' }, points: 3 }] }] }) };
    };
    football.requestApi('/api/futebol/competitions/PL/standings').then(data => {
      assert.equal(data.competition.name, 'Premier League');
      assert.equal(calls, 2);
      process.exit(0);
    }).catch(error => { console.error(error); process.exit(1); });
  `;
  const result = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', cwd: require('node:path').resolve(__dirname, '../..'), timeout: 10000 });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});
