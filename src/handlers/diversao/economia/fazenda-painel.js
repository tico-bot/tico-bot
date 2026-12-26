'use strict';

const FazendaGrupo = require('../../../models/FazendaGrupo');
const { CULTURAS_FAZENDA, NUM_CANTEIROS } = require('../../../config/fazenda');
const { formatarCartaoTico } = require('../../../utils/mensagens');
const { formatarDuracao, formatarDataHora } = require('../../../utils/tempo');
const { logError } = require('../../../utils/logging');
const { _helpers: plantioHelpers } = require('./fazenda');

const resolverContextoFazenda = plantioHelpers.resolverContextoFazenda;
const ESTADOS_VALIDOS = new Set(['vazio', 'plantado', 'colhendo']);
const BARRA_TOTAL = 10;

class IdentidadeFazendaAmbiguaError extends Error {
  constructor() {
    super('Mais de uma Fazenda corresponde aos identificadores confirmados.');
    this.name = 'IdentidadeFazendaAmbiguaError';
    this.code = 'TICO_FAZENDA_IDENTIDADE_AMBIGUA';
  }
}

function converterDocumento(documento) {
  if (!documento) return null;
  return typeof documento.toObject === 'function' ? documento.toObject() : documento;
}

function normalizarCanteiros(fazenda, criarCanteirosVazios = FazendaGrupo.criarCanteirosVazios) {
  const vazios = criarCanteirosVazios();
  const existentes = Array.isArray(fazenda?.canteiros) ? fazenda.canteiros : [];
  const porNumero = new Map();

  for (const item of existentes) {
    const canteiro = converterDocumento(item);
    const numero = Number(canteiro?.numero);
    if (Number.isInteger(numero) && numero >= 1 && numero <= NUM_CANTEIROS) {
      porNumero.set(numero, canteiro);
    }
  }

  return vazios.map((vazio, indice) => {
    const encontrado = porNumero.get(indice + 1);
    if (!encontrado) return { ...vazio };
    const estado = ESTADOS_VALIDOS.has(encontrado.estado) ? encontrado.estado : 'invalido';
    return { ...vazio, ...encontrado, numero: indice + 1, estado };
  });
}

function calcularProgresso(canteiro, instante = new Date()) {
  const inicio = new Date(canteiro?.plantadaEm).getTime();
  const fim = new Date(canteiro?.maturacaoEm).getTime();
  const agora = new Date(instante).getTime();

  if (![inicio, fim, agora].every(Number.isFinite) || fim <= inicio) {
    return { valido: false, percentual: 0, restanteMs: null, pronta: false, barra: '░'.repeat(BARRA_TOTAL) };
  }

  const duracao = fim - inicio;
  const decorrido = Math.min(duracao, Math.max(0, agora - inicio));
  const percentual = Math.floor((decorrido / duracao) * 100);
  const preenchidos = Math.min(BARRA_TOTAL, Math.max(0, Math.floor((decorrido / duracao) * BARRA_TOTAL)));

  return {
    valido: true,
    percentual,
    restanteMs: Math.max(0, fim - agora),
    pronta: agora >= fim,
    barra: '▰'.repeat(preenchidos) + '▱'.repeat(BARRA_TOTAL - preenchidos),
  };
}

function obterNomeCultura(culturaKey) {
  const chave = String(culturaKey || '').trim().toLocaleLowerCase('pt-BR');
  return CULTURAS_FAZENDA[chave]?.nome || (chave
    ? '🌱 ' + chave.charAt(0).toLocaleUpperCase('pt-BR') + chave.slice(1)
    : '🌱 Cultura não identificada');
}

function formatarCanteiro(canteiro, instante = new Date(), prefixo = '!') {
  const cabecalho = '🪴 *CANTEIRO ' + canteiro.numero + '*';
  if (canteiro.estado === 'vazio') {
    return [cabecalho + ' — LIVRE', '   Plante uma cultura com *' + prefixo + 'plantar <cultura>*.'];
  }

  if (canteiro.estado === 'colhendo') {
    return [
      cabecalho + ' — COLHEITA EM PROCESSAMENTO',
      '   A operação está a ser concluída. Consulte novamente em instantes.',
    ];
  }

  if (canteiro.estado !== 'plantado') {
    return [cabecalho + ' — ESTADO INDISPONÍVEL', '   Os dados deste canteiro precisam de verificação.'];
  }

  const cultura = obterNomeCultura(canteiro.culturaKey);
  const progresso = calcularProgresso(canteiro, instante);
  if (!progresso.valido) {
    return [
      cabecalho + ' — ' + cultura,
      '   ⚠️ Não foi possível calcular o horário desta plantação.',
    ];
  }

  const dataMaturacao = formatarDataHora(canteiro.maturacaoEm, {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });

  if (progresso.pronta) {
    return [
      cabecalho + ' — ' + cultura,
      '   ✅ *Pronta para colher* · ' + progresso.barra + ' 100%',
      '   📅 Maturou em: *' + dataMaturacao + '*',
      '   Use *' + prefixo + 'colher* para recolher a cultura.',
    ];
  }

  const restante = formatarDuracao(Math.ceil(progresso.restanteMs / 1000) * 1000);
  return [
    cabecalho + ' — ' + cultura,
    '   🌱 Progresso: ' + progresso.barra + ' *' + progresso.percentual + '%*',
    '   ⏳ Tempo restante: *' + restante + '*',
    '   📅 Maturação prevista: *' + dataMaturacao + '*',
  ];
}

function montarLinhasPainel(fazenda, instante = new Date(), prefixo = '!') {
  const canteiros = normalizarCanteiros(fazenda);
  const ocupados = canteiros.filter(canteiro => canteiro.estado !== 'vazio');
  const progressoCanteiros = canteiros
    .filter(canteiro => canteiro.estado === 'plantado')
    .map(canteiro => ({ canteiro, progresso: calcularProgresso(canteiro, instante) }));
  const prontos = progressoCanteiros.filter(item => item.progresso.valido && item.progresso.pronta);
  const emMaturacao = progressoCanteiros.filter(item => item.progresso.valido && !item.progresso.pronta);
  const verificar = progressoCanteiros.filter(item => !item.progresso.valido);
  const livres = canteiros.filter(canteiro => canteiro.estado === 'vazio');

  const linhas = [
    '🪴 Ocupação: *' + ocupados.length + '/' + NUM_CANTEIROS + ' canteiros*',
    '✅ Prontas: *' + prontos.length + '* · 🌱 Em maturação: *' + emMaturacao.length +
      '* · ⚠️ A verificar: *' + verificar.length + '* · Livres: *' + livres.length + '*',
    '',
  ];

  for (const canteiro of canteiros) {
    linhas.push(...formatarCanteiro(canteiro, instante, prefixo), '');
  }

  const proximas = progressoCanteiros
    .filter(item => item.progresso.valido)
    .map(item => item.canteiro)
    .sort((a, b) => new Date(a.maturacaoEm) - new Date(b.maturacaoEm));
  if (proximas.length) {
    const proxima = proximas[0];
    const progresso = calcularProgresso(proxima, instante);
    linhas.push(
      progresso.pronta
        ? '🌾 Há culturas prontas para colher. Use *' + prefixo + 'colher*.'
        : '⏰ Próxima maturação: *Canteiro ' + proxima.numero + '* · ' +
          formatarDataHora(proxima.maturacaoEm, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) + '.',
      ''
    );
  } else if (!ocupados.length) {
    linhas.push(
      '🌾 A sua Fazenda ainda está vazia. Consulte *' + prefixo + 'lojasementes* para escolher uma cultura.',
      ''
    );
  }

  linhas.push(
    'Após comprar, plantar: *' + prefixo + 'plantar milho 2*',
    'Colher culturas maduras: *' + prefixo + 'colher*',
    'Comprar sementes: *' + prefixo + 'lojasementes*',
    'Consulte novamente este painel com *' + prefixo + 'fazenda*.'
  );

  return linhas;
}

function criarFiltroConsulta(contexto) {
  return {
    idGrupo: contexto.groupId,
    $or: [
      { idWhatsApp: { $in: contexto.aliasesIdentidade } },
      { aliasesIdentidade: { $in: contexto.aliasesIdentidade } },
    ],
  };
}

function criarServicoPainel(dependencias = {}) {
  const Model = dependencias.FazendaGrupo || FazendaGrupo;
  const resolverContexto = dependencias.resolverContextoFazenda || resolverContextoFazenda;
  const agora = dependencias.agora || (() => new Date());

  async function consultar(msg, jid) {
    const contexto = await resolverContexto(msg, jid, dependencias);
    const filtro = criarFiltroConsulta(contexto);
    const consulta = Model.find(filtro);
    const resultado = await (typeof consulta.lean === 'function' ? consulta.lean() : consulta);
    const fazendas = Array.isArray(resultado) ? resultado : [];

    if (fazendas.length > 1) throw new IdentidadeFazendaAmbiguaError();

    const fazenda = fazendas[0] || { canteiros: Model.criarCanteirosVazios() };
    const instante = new Date(agora());
    return {
      contexto,
      fazenda: converterDocumento(fazenda),
      instante,
      linhas: montarLinhasPainel(fazenda, instante),
    };
  }

  return { consultar };
}

const servicoPainel = criarServicoPainel();

async function handleFazenda(sock, msg, jid, prefixo = '!') {
  try {
    const resultado = await servicoPainel.consultar(msg, jid);
    const linhas = montarLinhasPainel(resultado.fazenda, resultado.instante, prefixo);
    await sock.sendMessage(jid, {
      text: formatarCartaoTico('🌾 FAZENDA DO TICO', linhas),
    }, { quoted: msg });
  } catch (error) {
    let corpo = 'Não foi possível consultar sua Fazenda neste momento.';
    if (error?.code === 'TICO_FAZENDA_APENAS_GRUPO') {
      corpo = 'A Fazenda só pode ser consultada dentro de grupos.';
    } else if (error?.code === 'TICO_FAZENDA_IDENTIDADE_INVALIDA') {
      corpo = 'Não consegui confirmar sua identidade para consultar a Fazenda.';
    } else if (error?.code === 'TICO_FAZENDA_IDENTIDADE_AMBIGUA' ||
      error?.code === 'TICO_FAZENDA_IDENTIDADE_CONFLITANTE') {
      corpo = 'Encontrei mais de uma Fazenda associada à sua identidade. A consulta foi bloqueada para não mostrar dados de outra plantação. A administração precisa verificar os registos.';
    } else {
      logError('handleFazenda', error, 'Falha ao consultar painel da Fazenda');
    }

    await sock.sendMessage(jid, {
      text: formatarCartaoTico('⚠️ FAZENDA INDISPONÍVEL', [corpo]),
    }, { quoted: msg });
  }
}

module.exports = {
  handleFazenda,
  criarServicoPainel,
  _helpers: {
    converterDocumento,
    normalizarCanteiros,
    calcularProgresso,
    obterNomeCultura,
    formatarCanteiro,
    montarLinhasPainel,
    criarFiltroConsulta,
    IdentidadeFazendaAmbiguaError,
  },
};
