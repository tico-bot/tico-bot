'use strict';

const { buscarTabelaCBF } = require('../brasileirao-cbf');
const { formatarClassificacaoBrasileirao } = require('../brasileirao-format');
const { formatarCartaoTicoOrnamentado } = require('../../../utils/mensagens');
const { formatarDataHora } = require('../../../utils/tempo');
const { enviarMensagemSemCartao } = require('../tico-ui');

// !brasileirao / !brasileirão → classificação atual do Brasileirão Série A
async function handleBrasileirao(sock, msg, jid, args = []) {
  const divisao = String(args[0] || 'A').trim().toUpperCase().replace(/^SÉRIE\s*/, '').replace(/^SERIE\s*/, '');
  const competicoes = {
    A: { nome: 'Série A', busca: /brasileirão\s*série\s*a/i },
    B: { nome: 'Série B', busca: /brasileirão\s*série\s*b/i },
    C: { nome: 'Série C', busca: /brasileirão\s*série\s*c/i },
    D: { nome: 'Série D', busca: /brasileirão\s*série\s*d/i },
  };
  const selecionada = competicoes[divisao];
  if (!selecionada) {
    await sock.sendMessage(jid, {
      text: '⚽ Escolha uma divisão válida: *!brasileirao A*, *!brasileirao B*, *!brasileirao C* ou *!brasileirao D*.',
    }, { quoted: msg });
    return;
  }

  await sock.sendMessage(jid, {
    text: `⏳ Buscando a tabela atualizada do Brasileirão ${selecionada.nome}...`,
  }, { quoted: msg });

  try {
    const configuredApiUrl = String(process.env.FUTEBOL_API_URL || process.env.BRASILEIRAO_API_URL || '').trim().replace(/\/+$/, '');
    const baseUrl = configuredApiUrl && !/^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(configuredApiUrl)
      ? configuredApiUrl
      : 'https://brasileirao-api-dczc.onrender.com';
    const headers = { Accept: 'application/json' };
    const apiKey = process.env.FUTEBOL_API_KEY || process.env.BRASILEIRAO_API_KEY;
    if (apiKey) headers['X-API-Key'] = apiKey;

    const grupoSolicitado = String(args[1] || '').trim();
    if (grupoSolicitado && divisao !== 'D') {
      await sock.sendMessage(jid, {
        text: 'ℹ️ O filtro por grupo está disponível para a Série D. Use *!brasileirao D A1*, por exemplo.',
      }, { quoted: msg });
      return;
    }
    const grupoQuery = grupoSolicitado ? '?group=' + encodeURIComponent(grupoSolicitado) : '';
    const tabelaRes = await fetch(`${baseUrl}/api/brasileirao/${divisao}/standings${grupoQuery}`, { headers });
    if (!tabelaRes.ok) throw new Error(`API do Brasileirão: HTTP ${tabelaRes.status}`);
    const tabelaData = await tabelaRes.json();
    if (tabelaData?.success !== true) throw new Error(tabelaData?.error?.message || 'Resposta inválida da API');

    const dados = tabelaData.data;
    let temporada = dados?.competition?.season || new Date().getFullYear();
    let etapaCBF = '';
    let urlFonteCBF = '';
    let tabelas = Array.isArray(dados?.tables) ? dados.tables : [];
    let tabela = tabelas.flatMap(grupo =>
      (Array.isArray(grupo?.entries) ? grupo.entries : []).map(row => ({
        ...row,
        grupo: grupo.name && grupo.name !== 'Classificacao geral' ? grupo.name : undefined,
      }))
    );

    // A API de terceiros deixa Série C/D vazias durante o mata-mata. Nessa situação,
    // usa a classificação publicada pela CBF em vez de responder com uma tabela inexistente.
    if (!tabela.length && ['C', 'D'].includes(divisao)) {
      const oficial = await buscarTabelaCBF(divisao, temporada);
      if (oficial?.tabelas?.length) {
        temporada = oficial.temporada;
        etapaCBF = oficial.etapa;
        urlFonteCBF = oficial.url;
        tabelas = oficial.tabelas;
        tabela = tabelas.flatMap(grupo => grupo.entries.map(row => ({ ...row, grupo: grupo.name })));
      }
    }
    if (grupoSolicitado) {
      const groupKey = value => String(value || '')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/^(grupo|group)\s*/i, '').replace(/[^a-z0-9]/gi, '').toUpperCase();
      const gruposDisponiveis = tabelas.map(grupo => grupo.name).filter(Boolean).join(', ');
      tabelas = tabelas.filter(grupo => groupKey(grupo.name) === groupKey(grupoSolicitado));
      tabela = tabelas.flatMap(grupo => (Array.isArray(grupo.entries) ? grupo.entries : [])
        .map(row => ({ ...row, grupo: grupo.name })));
      if (!tabela.length) {
        throw new Error('Grupo ' + grupoSolicitado + ' não encontrado na classificação da CBF' +
          (gruposDisponiveis ? ' (disponíveis: ' + gruposDisponiveis + ')' : ''));
      }
    }
    if (!tabela.length) {
      throw new Error(`Nenhuma classificação disponível para a Série ${divisao} na API nem na CBF`);
    }
    const texto = formatarClassificacaoBrasileirao({
      divisao,
      nomeDivisao: selecionada.nome,
      temporada,
      etapaCBF,
      tabela,
      urlFonteCBF,
      consultadoEm: new Date(),
    });
    await enviarMensagemSemCartao(sock, jid, { text: texto }, { quoted: msg });
  } catch (err) {
    console.error(`[brasileirao-${divisao.toLowerCase()}] Erro ao buscar tabela:`, err.message);
    await sock.sendMessage(jid, {
      text: `❌ Não consegui carregar a classificação do Brasileirão ${selecionada.nome} agora. A fonte de dados pode estar indisponível; tente novamente mais tarde.`,
    }, { quoted: msg });
  }
}

async function handleWorldCup(sock, msg, jid, args = []) {
  const querGrupos = args[0] && ['grupos', 'grupo', 'fase-de-grupos', 'classificacao', 'classificação'].includes(args[0].toLowerCase());
  if (querGrupos) return handleWorldCupGroups(sock, msg, jid);

  return handleWorldCupKnockout(sock, msg, jid);
}

function formatarCartaoCopa(titulo, linhas = []) {
  const corpo = (Array.isArray(linhas) ? linhas : [linhas])
    .filter(linha => !/^━{3,}$/u.test(String(linha ?? '').trim()));
  return formatarCartaoTicoOrnamentado(titulo, corpo);
}

async function handleWorldCupGroups(sock, msg, jid) {
  await sock.sendMessage(jid, {
    text: '⏳ Buscando dados da Copa 2026...',
  }, { quoted: msg });

  try {
    const res = await fetch('https://api.football-data.org/v4/competitions/WC/standings', {
      headers: {
        'X-Auth-Token': process.env.FOOTBALL_API_KEY,
        'Accept': 'application/json',
      },
    });

    const data = await res.json();

    if (!data?.standings) throw new Error('Sem dados');

    const linhas = ['🇺🇸🇨🇦🇲🇽 EUA • Canadá • México'];

    for (const grupo of data.standings) {
      const letra = String(grupo.group || '').replace('GROUP_', '');
      linhas.push('', '🔷 *GRUPO ' + letra + '*');

      for (const row of grupo.table || []) {
        const saldo = row.goalsFor - row.goalsAgainst;
        const saldoStr = saldo >= 0 ? '+' + saldo : String(saldo);
        const medal = ['🥇', '🥈', '🥉', '4️⃣'][row.position - 1] ?? String(row.position) + '.';

        linhas.push(
          medal + ' *' + row.team.name + '*',
          '   ' + row.playedGames + 'J • ' + row.won + 'V ' + row.draw + 'E ' +
            row.lost + 'D • ' + row.goalsFor + ':' + row.goalsAgainst +
            ' (' + saldoStr + ') • *' + row.points + 'pts*'
        );
      }
    }

    linhas.push('', '🔄 _' + formatarDataHora(new Date()) + '_');
    await sock.sendMessage(jid, {
      text: formatarCartaoCopa('⚽ COPA DO MUNDO 2026', linhas),
    }, { quoted: msg });

  } catch (err) {
    console.error('[worldcup-groups] Erro ao buscar dados:', err.message);
    await sock.sendMessage(jid, {
      text: formatarCartaoCopa('❌ FALHA AO CONSULTAR A COPA', [
        'Não foi possível buscar os dados da Copa agora. Tente novamente em instantes!',
      ]),
    }, { quoted: msg });
  }
}

const STAGE_PRIORITY = {
  LAST_32: 0, ROUND_OF_32: 0,
  LAST_16: 1, ROUND_OF_16: 1,
  QUARTER_FINALS: 2,
  SEMI_FINALS: 3,
  THIRD_PLACE: 4,
  FINAL: 5,
};

const STAGE_LABELS = {
  LAST_32: '🔥 *DEZESSEIS-AVOS DE FINAL*',
  ROUND_OF_32: '🔥 *DEZESSEIS-AVOS DE FINAL*',
  LAST_16: '🔥 *OITAVAS DE FINAL*',
  ROUND_OF_16: '🔥 *OITAVAS DE FINAL*',
  QUARTER_FINALS: '⚡ *QUARTAS DE FINAL*',
  SEMI_FINALS: '🔥 *SEMIFINAIS*',
  THIRD_PLACE: '🥉 *DISPUTA DE 3º LUGAR*',
  FINAL: '🏆 *FINAL*',
};

function labelFor(stage) {
  return STAGE_LABELS[stage] || `🔥 *${stage.replace(/_/g, ' ')}*`;
}

function formatMatchLine(match) {
  const home = match.homeTeam?.name || 'A definir';
  const away = match.awayTeam?.name || 'A definir';
  const status = match.status;

  if (status === 'FINISHED') {
    const ft = match.score.fullTime;
    const golsCasa = ft.home ?? ft.homeTeam ?? 0;
    const golsFora = ft.away ?? ft.awayTeam ?? 0;
    let linha = `${home} *${golsCasa}-${golsFora}* ${away}`;

    if (match.score.duration === 'PENALTY_SHOOTOUT' && match.score.penalties) {
      const p = match.score.penalties;
      const penCasa = p.home ?? p.homeTeam;
      const penFora = p.away ?? p.awayTeam;
      linha += ` _(pên. ${penCasa}-${penFora})_`;
    } else if (match.score.duration === 'EXTRA_TIME') {
      linha += ` _(prorrogação)_`;
    }

    if (match.score.winner === 'HOME_TEAM' || match.score.winner === 'AWAY_TEAM') linha += ' ✅';
    return linha;
  }

  if (status === 'IN_PLAY' || status === 'PAUSED') {
    const ft = match.score.fullTime || {};
    return `🔴 *AO VIVO* — ${home} ${ft.home ?? 0}-${ft.away ?? 0} ${away}`;
  }

  const data = formatarDataHora(match.utcDate, {
    day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
  });
  return `${home} 🆚 ${away}  _(🗓️ ${data})_`;
}

async function handleWorldCupKnockout(sock, msg, jid) {
  await sock.sendMessage(jid, {
    text: '⏳ Buscando a fase eliminatória da Copa 2026...',
  }, { quoted: msg });

  try {
    const res = await fetch('https://api.football-data.org/v4/competitions/WC/matches', {
      headers: {
        'X-Auth-Token': process.env.FOOTBALL_API_KEY,
        'Accept': 'application/json',
      },
    });

    const data = await res.json();
    if (!data?.matches) throw new Error('Sem dados');

    const jogosMataMata = data.matches.filter(m => m.stage && m.stage !== 'GROUP_STAGE');

    if (jogosMataMata.length === 0) {
      await sock.sendMessage(jid, {
        text: formatarCartaoCopa('⚽ MATA-MATA AINDA NÃO INICIADO', [
          'A Copa ainda está na fase de grupos. Use *!worldcup grupos* para ver a classificação.',
        ]),
      }, { quoted: msg });
      return;
    }

    const porFase = {};
    for (const m of jogosMataMata) {
      (porFase[m.stage] ??= []).push(m);
    }

    const stagesEncontrados = Object.keys(porFase).sort(
      (a, b) => (STAGE_PRIORITY[a] ?? 99) - (STAGE_PRIORITY[b] ?? 99)
    );

    const linhas = [];
    for (const stage of stagesEncontrados) {
      linhas.push('', labelFor(stage));
      for (const jogo of porFase[stage]) {
        linhas.push(formatMatchLine(jogo));
      }
    }

    linhas.push('', '🔄 _' + formatarDataHora(new Date()) + '_');
    await sock.sendMessage(jid, {
      text: formatarCartaoCopa('⚽ COPA DO MUNDO 2026 — MATA-MATA', linhas),
    }, { quoted: msg });

  } catch (err) {
    console.error('[worldcup-knockout] Erro ao buscar dados:', err.message);
    await sock.sendMessage(jid, {
      text: formatarCartaoCopa('❌ FALHA AO CONSULTAR MATA-MATA', [
        'Não foi possível buscar os dados do mata-mata agora. Tente novamente em instantes!',
      ]),
    }, { quoted: msg });
  }
}

module.exports = { handleBrasileirao, handleWorldCup, handleWorldCupGroups, handleWorldCupKnockout };
