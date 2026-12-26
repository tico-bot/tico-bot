'use strict';

const stringWidth = require('string-width');
const { NUM_CANTEIROS, LISTA_CULTURAS_FAZENDA } = require('../../../config/fazenda');
const {
  formatarCartaoTico,
  formatarCartaoTicoOrnamentado,
  compactarMolduraCabecalhoOrnamentadaCartaoTico,
} = require('../../../utils/mensagens');
const { formatarDuracao } = require('../../../utils/tempo');
const { logError } = require('../../../utils/logging');
const { criarServicoPainel, _helpers: painelHelpers } = require('./fazenda-painel');

const { normalizarCanteiros, calcularProgresso, obterNomeCultura } = painelHelpers;
const normalizarEstoqueSementes = require('./fazenda')._helpers.normalizarEstoqueSementes;

function formatarEstadoCanteiro(canteiro, instante) {
  if (canteiro.estado === 'colhendo') return '🔄 Processando';
  if (canteiro.estado !== 'plantado') return '⚠️ A verificar';

  const progresso = calcularProgresso(canteiro, instante);
  if (!progresso.valido) return '⚠️ A verificar';
  if (progresso.pronta) return '✅ Pronta';

  const restante = formatarDuracao(Math.ceil(progresso.restanteMs / 1000) * 1000);
  return progresso.percentual + '% · ' + restante;
}

function formatarMensagemInventario(linhas) {
  const mensagem = compactarMolduraCabecalhoOrnamentadaCartaoTico(
    formatarCartaoTicoOrnamentado('📦 INVENTÁRIO', linhas)
  )
    .replace(/^┋• (.+ × [*][0-9]+[*])$/gmu, '┋$1')
    .replace(/^┋• ([├└] Canteiro [0-9]+ · .+)$/gmu, '┋  $1');

  const linhasFormatadas = mensagem.split(String.fromCharCode(10));
  linhasFormatadas[linhasFormatadas.length - 1] =
    '┋' + '━'.repeat(Math.max(1, stringWidth(linhasFormatadas[0]) - 1));

  return linhasFormatadas.join(String.fromCharCode(10));
}

function montarInventario(fazenda, instante = new Date(), prefixo = '!') {
  const canteiros = normalizarCanteiros(fazenda);
  const ocupados = canteiros.filter(canteiro => canteiro.estado !== 'vazio');
  const grupos = new Map();
  const estoque = normalizarEstoqueSementes(fazenda?.sementes);
  const sementesOrdenadas = LISTA_CULTURAS_FAZENDA
    .map(cultura => ({ cultura, quantidade: estoque[cultura.key] || 0 }))
    .filter(item => item.quantidade > 0);
  const totalSementes = sementesOrdenadas.reduce((total, item) => total + item.quantidade, 0);

  for (const canteiro of ocupados) {
    const chave = String(canteiro.culturaKey || 'desconhecida').trim().toLocaleLowerCase('pt-BR');
    if (!grupos.has(chave)) {
      grupos.set(chave, {
        nome: obterNomeCultura(chave),
        canteiros: [],
      });
    }

    grupos.get(chave).canteiros.push({
      numero: canteiro.numero,
      status: formatarEstadoCanteiro(canteiro, instante),
    });
  }

  const livres = NUM_CANTEIROS - ocupados.length;
  const linhas = [
    '🌱 Sementes: *' + totalSementes + '*',
    '🌾 Culturas plantadas: *' + ocupados.length + '*',
    '🪴 Canteiros livres: *' + livres + '/' + NUM_CANTEIROS + '*',
    '',
  ];

  if (sementesOrdenadas.length) {
    linhas.push('📦 Sementes em estoque');
    for (const item of sementesOrdenadas) {
      linhas.push(item.cultura.nome + ' × *' + item.quantidade + '*');
    }
    linhas.push('');
  }

  if (!grupos.size && !sementesOrdenadas.length) {
    linhas.push(
      '🎒 Inventário vazio.',
      'Comprar: *' + prefixo + 'lojasementes*',
      'Comece: escolha uma semente na loja.'
    );
    return linhas;
  }

  const gruposOrdenados = [...grupos.values()].sort((a, b) =>
    Math.min(...a.canteiros.map(item => item.numero)) - Math.min(...b.canteiros.map(item => item.numero))
  );

  if (gruposOrdenados.length) linhas.push('🌾 Culturas nos canteiros');
  for (const grupo of gruposOrdenados) {
    linhas.push(grupo.nome + ' × *' + grupo.canteiros.length + '*');
    const canteirosOrdenados = grupo.canteiros.sort((a, b) => a.numero - b.numero);
    canteirosOrdenados.forEach((canteiro, indice) => {
      const conector = indice === canteirosOrdenados.length - 1 ? '└' : '├';
      linhas.push(conector + ' Canteiro ' + canteiro.numero + ' · ' + canteiro.status);
    });
    linhas.push('');
  }

  linhas.push('🛒 Comprar sementes: *' + prefixo + 'lojasementes*');
  if (ocupados.length) linhas.push('🌾 Colher: *' + prefixo + 'colher*');
  if (sementesOrdenadas.length) {
    const primeiraSemente = sementesOrdenadas[0];
    linhas.push('🌱 Plantar: *' + prefixo + 'plantar ' + primeiraSemente.cultura.key + '*');
  }

  return linhas;
}

function criarServicoInventario(dependencias = {}) {
  const servicoPainel = criarServicoPainel(dependencias);

  async function consultar(msg, jid, prefixo = '!') {
    const resultado = await servicoPainel.consultar(msg, jid);
    return {
      ...resultado,
      linhas: montarInventario(resultado.fazenda, resultado.instante, prefixo),
    };
  }

  return { consultar };
}

function criarHandlerInvFazenda(dependencias = {}) {
  const servico = dependencias.servico || criarServicoInventario(dependencias);

  return async function handleInvFazenda(sock, msg, jid, prefixo = '!') {
    try {
      const resultado = await servico.consultar(msg, jid, prefixo);
      await sock.sendMessage(jid, {
        text: formatarMensagemInventario(resultado.linhas),
      }, { quoted: msg });
    } catch (error) {
      let corpo = 'Não foi possível consultar seu inventário da Fazenda neste momento.';
      if (error?.code === 'TICO_FAZENDA_APENAS_GRUPO') {
        corpo = 'O inventário da Fazenda só pode ser consultado dentro de grupos.';
      } else if (error?.code === 'TICO_FAZENDA_IDENTIDADE_INVALIDA') {
        corpo = 'Não consegui confirmar sua identidade para consultar o inventário.';
      } else if (
        error?.code === 'TICO_FAZENDA_IDENTIDADE_AMBIGUA' ||
        error?.code === 'TICO_FAZENDA_IDENTIDADE_CONFLITANTE'
      ) {
        corpo = 'Encontrei mais de uma Fazenda associada à sua identidade. A consulta foi bloqueada para não mostrar dados de outra pessoa. A administração precisa verificar os registos.';
      } else {
        logError('handleInvFazenda', error, 'Falha ao consultar inventário da Fazenda');
      }

      await sock.sendMessage(jid, {
        text: formatarCartaoTico('⚠️ INVENTÁRIO INDISPONÍVEL', [corpo]),
      }, { quoted: msg });
    }
  };
}

const handleInvFazenda = criarHandlerInvFazenda();

module.exports = {
  handleInvFazenda,
  criarServicoInventario,
  criarHandlerInvFazenda,
  _helpers: {
    formatarEstadoCanteiro,
    montarInventario,
    formatarMensagemInventario,
  },
};
