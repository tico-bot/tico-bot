'use strict';

const { formatarDataHora } = require('../../utils/tempo');

const { formatarCartaoTicoOrnamentado } = require('../../utils/mensagens');

function numeroSeguro(...valores) {
  for (const valor of valores) {
    if (valor !== undefined && valor !== null && valor !== '' && Number.isFinite(Number(valor))) {
      return Number(valor);
    }
  }
  return 0;
}

function obterNomeClube(row = {}) {
  const time = row.time ?? row.clube ?? row.equipe ?? row.team ?? {};
  const nome = typeof time === 'string'
    ? time
    : (time.nome ?? time.name ?? time.nome_popular ?? 'Clube');
  return String(nome).trim().slice(0, 28) || 'Clube';
}

function obterPosicao(row = {}) {
  const valor = row.posicao ?? row.position ?? row.colocacao;
  const texto = valor === undefined || valor === null || valor === '' ? '–' : String(valor);
  const numeroDireto = Number(valor);
  const numeroOrdinal = Number.parseInt(texto.match(/\d+/u)?.[0] || '', 10);
  return {
    numero: Number.isFinite(numeroDireto) ? numeroDireto : (Number.isFinite(numeroOrdinal) ? numeroOrdinal : null),
    texto,
  };
}

function formatarTemporada(valor) {
  if (valor && typeof valor === 'object') {
    const inicio = String(valor.startDate || '').slice(0, 4);
    const fim = String(valor.endDate || '').slice(0, 4);
    if (inicio && fim && inicio !== fim) return inicio + '/' + fim.slice(-2);
    return String(valor.year ?? valor.name ?? inicio ?? '').trim();
  }
  return String(valor ?? '').trim();
}

function formatarClassificacaoBrasileirao({
  divisao = 'A',
  nomeDivisao,
  temporada,
  etapaCBF = '',
  tabela = [],
  urlFonteCBF = '',
  consultadoEm = new Date(),
} = {}) {
  const serie = String(nomeDivisao || 'Série ' + divisao).toUpperCase();
  const linhas = [
    etapaCBF ? '*CLASSIFICAÇÃO — ' + String(etapaCBF).toUpperCase() + '*'
      : '*CLASSIFICAÇÃO ATUAL*',
  ];

  let grupoAnterior = null;
  let zonaG4Adicionada = false;
  let demaisPosicoesAdicionadas = false;
  let zonaZ4Adicionada = false;

  for (const row of Array.isArray(tabela) ? tabela : []) {
    const grupo = String(row?.grupo || '').trim();
    if (grupo && grupo !== grupoAnterior) {
      linhas.push('', '*' + grupo.toLocaleUpperCase('pt-BR') + '*');
      grupoAnterior = grupo;
    }

    const { numero: posicao, texto: posicaoTexto } = obterPosicao(row);
    if (divisao === 'A' && posicao === 1 && !zonaG4Adicionada) {
      linhas.push('', '*🏆 G4 — VAGAS NA LIBERTADORES*');
      zonaG4Adicionada = true;
    }
    if (divisao === 'A' && posicao === 5 && !demaisPosicoesAdicionadas) {
      linhas.push('', '*DEMAIS POSIÇÕES*');
      demaisPosicoesAdicionadas = true;
    }
    if (divisao === 'A' && posicao === 17 && !zonaZ4Adicionada) {
      linhas.push('', '*⚠️ Z4 — ZONA DE REBAIXAMENTO*');
      zonaZ4Adicionada = true;
    }

    const nome = obterNomeClube(row);
    const pontos = numeroSeguro(row?.pontos, row?.points, row?.pts);
    const jogos = numeroSeguro(row?.jogos, row?.partidas, row?.matches, row?.playedGames);
    const vitorias = numeroSeguro(row?.vitorias, row?.wins, row?.won);
    const empates = numeroSeguro(row?.empates, row?.draws, row?.draw);
    const derrotas = numeroSeguro(row?.derrotas, row?.losses, row?.lost);
    const saldo = numeroSeguro(
      row?.saldo,
      row?.saldo_gols,
      row?.goalDifference,
      numeroSeguro(row?.gols_pro, row?.goalsFor) - numeroSeguro(row?.gols_contra, row?.goalsAgainst),
    );
    const medalha = posicao === 1 ? '🥇' : posicao === 2 ? '🥈' : posicao === 3 ? '🥉' : '🔹';
    const saldoTexto = (saldo > 0 ? '+' : '') + saldo;

    linhas.push(
      medalha + ' ' + posicaoTexto + ' — ' + nome + ' · *' + pontos + ' pts*',
      '• ' + jogos + ' jogos · ' + vitorias + ' vitórias · ' + empates + ' empates · ' + derrotas + ' derrotas · saldo ' + saldoTexto,
    );
  }

  linhas.push(
    '',
    '*LEGENDA*',
    'Pts = pontos · J = jogos · V = vitórias · E = empates · D = derrotas · SG = saldo de gols',
  );

  if (urlFonteCBF) {
    linhas.push('', '*FONTE OFICIAL*', '🔗 CBF: ' + urlFonteCBF);
  }

  const dataConsulta = consultadoEm instanceof Date ? consultadoEm : new Date(consultadoEm);
  if (!Number.isNaN(dataConsulta.getTime())) {
    linhas.push('', '🔄 Consultado em ' + formatarDataHora(dataConsulta));
  }

  const temporadaFormatada = formatarTemporada(temporada);
  const temporadaTexto = temporadaFormatada ? ' · ' + temporadaFormatada : '';
  return formatarCartaoTicoOrnamentado('🇧🇷 BRASILEIRÃO ' + serie + temporadaTexto, linhas);
}

module.exports = { formatarClassificacaoBrasileirao };
