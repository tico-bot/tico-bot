'use strict';

function partesData(timestamp, timeZone) {
  const partes = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(timestamp));
  const valores = Object.fromEntries(partes.map(parte => [parte.type, parte.value]));
  return {
    ano: Number(valores.year),
    mes: Number(valores.month),
    dia: Number(valores.day),
  };
}

function diasNoMes(ano, mes) {
  return new Date(Date.UTC(ano, mes, 0)).getUTCDate();
}

function dataOrdinal({ ano, mes, dia }) {
  return Date.UTC(ano, mes - 1, dia) / 86_400_000;
}

function compararDatas(a, b) {
  return dataOrdinal(a) - dataOrdinal(b);
}

function avancarMes(ano, mes) {
  return mes === 12 ? { ano: ano + 1, mes: 1 } : { ano, mes: mes + 1 };
}

function dataAniversarioMensal(inicio, ano, mes) {
  return { ano, mes, dia: Math.min(inicio.dia, diasNoMes(ano, mes)) };
}

function dataAniversarioAnual(inicio, ano) {
  return { ano, mes: inicio.mes, dia: Math.min(inicio.dia, diasNoMes(ano, inicio.mes)) };
}

function formatarMarcoNamoro(totalMeses) {
  const anos = Math.floor(totalMeses / 12);
  const meses = totalMeses % 12;
  if (anos > 0 && meses > 0) {
    return `${anos} ${anos === 1 ? 'ano' : 'anos'} e ${meses} ${meses === 1 ? 'mês' : 'meses'} de namoro`;
  }
  if (anos > 0) return `${anos} ${anos === 1 ? 'ano' : 'anos'} de namoro`;
  return `${totalMeses} ${totalMeses === 1 ? 'mês' : 'meses'} de namoro`;
}

function formatarData(data, locale = 'pt-BR') {
  return new Intl.DateTimeFormat(locale, {
    timeZone: 'UTC',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  }).format(new Date(Date.UTC(data.ano, data.mes - 1, data.dia, 12)));
}

function calcularAniversarioMensal(inicioMs, agoraMs, timeZone) {
  if (!Number.isFinite(Number(inicioMs))) return null;
  const inicio = partesData(Number(inicioMs), timeZone);
  const hoje = partesData(agoraMs, timeZone);
  const diferencaMeses = (hoje.ano - inicio.ano) * 12 + hoje.mes - inicio.mes;
  const dataNoMesAtual = dataAniversarioMensal(inicio, hoje.ano, hoje.mes);
  const hojeEhAniversario = diferencaMeses >= 1 && compararDatas(dataNoMesAtual, hoje) === 0;

  if (hojeEhAniversario) {
    const descricao = formatarMarcoNamoro(diferencaMeses);
    return {
      tipo: 'namoro',
      hoje: true,
      data: dataNoMesAtual,
      quantidadeMeses: diferencaMeses,
      descricao,
    };
  }

  let proximo = dataNoMesAtual;
  let mesesAteProximo = diferencaMeses;
  if (mesesAteProximo < 1 || compararDatas(proximo, hoje) <= 0) {
    const mesSeguinte = avancarMes(hoje.ano, hoje.mes);
    proximo = dataAniversarioMensal(inicio, mesSeguinte.ano, mesSeguinte.mes);
    mesesAteProximo = (mesSeguinte.ano - inicio.ano) * 12 + mesSeguinte.mes - inicio.mes;
  }

  const descricao = formatarMarcoNamoro(mesesAteProximo);

  return {
    tipo: 'namoro',
    hoje: false,
    data: proximo,
    quantidadeMeses: mesesAteProximo,
    descricao,
  };
}

function calcularAniversarioAnual(inicioMs, agoraMs, timeZone) {
  if (!Number.isFinite(Number(inicioMs))) return null;
  const inicio = partesData(Number(inicioMs), timeZone);
  const hoje = partesData(agoraMs, timeZone);
  const dataNoAnoAtual = dataAniversarioAnual(inicio, hoje.ano);
  const anosCompletos = hoje.ano - inicio.ano;
  const hojeEhAniversario = anosCompletos >= 1 && compararDatas(dataNoAnoAtual, hoje) === 0;

  if (hojeEhAniversario) {
    return {
      tipo: 'casamento',
      hoje: true,
      data: dataNoAnoAtual,
      quantidadeAnos: anosCompletos,
      descricao: `${anosCompletos} ${anosCompletos === 1 ? 'ano' : 'anos'} de casamento`,
    };
  }

  let proximo = dataNoAnoAtual;
  let anosAteProximo = hoje.ano - inicio.ano;
  if (anosAteProximo < 1 || compararDatas(proximo, hoje) <= 0) {
    proximo = dataAniversarioAnual(inicio, hoje.ano + 1);
    anosAteProximo = hoje.ano + 1 - inicio.ano;
  }

  return {
    tipo: 'casamento',
    hoje: false,
    data: proximo,
    quantidadeAnos: anosAteProximo,
    descricao: `${anosAteProximo} ${anosAteProximo === 1 ? 'ano' : 'anos'} de casamento`,
  };
}

function calcularAniversariosCasal({ namoroDesde = null, casamentoDesde = null, agora = Date.now(), timeZone = 'America/Cuiaba' } = {}) {
  const eventos = [];
  if (namoroDesde !== null && namoroDesde !== undefined) {
    const eventoNamoro = calcularAniversarioMensal(namoroDesde, agora, timeZone);
    if (eventoNamoro) eventos.push(eventoNamoro);
  }
  if (casamentoDesde !== null && casamentoDesde !== undefined) {
    const eventoCasamento = calcularAniversarioAnual(casamentoDesde, agora, timeZone);
    if (eventoCasamento) eventos.push(eventoCasamento);
  }

  const comemoracoesHoje = eventos.filter(evento => evento.hoje);
  const proximas = eventos
    .filter(evento => !evento.hoje)
    .sort((a, b) => compararDatas(a.data, b.data));
  const hoje = partesData(agora, timeZone);
  const proximaComemoracao = proximas[0] || null;

  return {
    comemoracoesHoje,
    proximaComemoracao: proximaComemoracao ? {
      ...proximaComemoracao,
      diasRestantes: Math.max(0, dataOrdinal(proximaComemoracao.data) - dataOrdinal(hoje)),
      dataFormatada: formatarData(proximaComemoracao.data),
    } : null,
  };
}

module.exports = {
  partesData,
  formatarData,
  calcularAniversarioMensal,
  calcularAniversarioAnual,
  calcularAniversariosCasal,
};
