'use strict';

const mongoose = require('mongoose');
const FazendaGrupo = require('../../../models/FazendaGrupo');
const { LISTA_CULTURAS_FAZENDA } = require('../../../config/fazenda');
const { getCarteira, alterarGold } = require('../../../utils/carteira');
const { normalizarJid, isGroupJid } = require('../../../utils/jid');
const { formatarNumeroBR } = require('../../../utils/numberFormat');
const { formatarDuracao } = require('../../../utils/tempo');
const { logError } = require('../../../utils/logging');
const { formatarCartaoTico } = require('../../../utils/mensagens');
const { sendNativeFlowList } = require('../../utilidade/play-interactive');
const { criarServicoPlantio, _helpers: plantioHelpers } = require('./fazenda');

const formatarPratas = plantioHelpers.formatarPratas;
const TAMANHO_PAGINA = 9;

function obterPaginaCulturas(pagina = 1) {
  const paginaSegura = Number(pagina) === 2 ? 2 : 1;
  const inicio = (paginaSegura - 1) * TAMANHO_PAGINA;
  return LISTA_CULTURAS_FAZENDA.slice(inicio, inicio + TAMANHO_PAGINA);
}

function montarOpcoesCatalogo(pagina, prefixo) {
  const culturas = obterPaginaCulturas(pagina);
  const rows = culturas.map(cultura => ({
    title: cultura.nome,
    description: formatarDuracao(cultura.tempoMs) + ' · ' + formatarPratas(cultura.custoSementes),
    id: 'tico:fazenda:cultura:' + cultura.key + ':' + pagina,
  }));

  if (pagina === 1) {
    rows.push({
      title: '➡️ Próxima página',
      description: 'Culturas 10 a 16',
      id: 'tico:fazenda:page:2',
    });
  } else {
    rows.push({
      title: '⬅️ Página anterior',
      description: 'Voltar às primeiras culturas',
      id: 'tico:fazenda:page:1',
    });
  }

  return {
    title: '🌱 LOJA DE SEMENTES',
    subtitle: 'Página ' + pagina + ' de 2 · ' + LISTA_CULTURAS_FAZENDA.length + ' culturas',
    bodyText: [
      'Escolha uma cultura para ver os detalhes e comprar sementes.',
      'A compra debita Pratas e adiciona sementes ao inventário.',
      'O plantio consome sementes do estoque, sem nova cobrança.',
      'A recompensa indicada é bruta, antes de bônus e impostos.',
      '',
      'Para plantar, use ' + prefixo + 'plantar <cultura> [quantidade].',
    ].join('\n'),
    footer: 'Tico Bot · Loja de Sementes',
    buttonTitle: 'Escolher cultura',
    sections: [{ title: 'Culturas disponíveis', rows }],
  };
}

function montarOpcoesDetalhes(cultura, pagina, prefixo) {
  const linhas = [
    '🌾 Cultura: ' + cultura.nome,
    '⏳ Tempo de cultivo: ' + formatarDuracao(cultura.tempoMs),
    '🌱 Custo das sementes: ' + formatarPratas(cultura.custoSementes),
    '💰 Recompensa bruta: ' + formatarPratas(cultura.recompensaBruta),
    '⭐ Experiência: +' + formatarNumeroBR(cultura.xp) + ' XP',
    '',
    'A recompensa é bruta, antes de bônus e impostos.',
    'Escolha uma quantidade abaixo para comprar.',
    'As sementes compradas ficam no seu inventário.',
    '',
    'Para plantar depois: ' + prefixo + 'plantar ' + cultura.key + ' [quantidade]',
    'Consulte o estoque com ' + prefixo + 'invfazenda.',
  ];

  return {
    title: '🌱 DETALHES DA CULTURA',
    subtitle: cultura.nome,
    bodyText: linhas.join('\n'),
    footer: 'Tico Bot · Loja de Sementes',
    buttonTitle: 'Comprar sementes',
    sections: [{
      title: 'Escolha a quantidade',
      rows: [1, 2, 3].map(quantidade => ({
        title: 'Comprar ' + quantidade + (quantidade === 1 ? ' semente' : ' sementes'),
        description: 'Total: ' + formatarPratas(cultura.custoSementes * quantidade),
        id: 'tico:fazenda:comprar:' + cultura.key + ':' + quantidade + ':' + pagina,
      })),
    }, {
      title: 'Navegação',
      rows: [{
        title: '↩️ Voltar ao catálogo',
        description: 'Retornar à página ' + pagina,
        id: 'tico:fazenda:page:' + pagina,
      }],
    }],
  };
}

function criarServicoCompraSementes(dependencias = {}) {
  const Model = dependencias.FazendaGrupo || FazendaGrupo;
  const mongo = dependencias.mongoose || mongoose;
  const consultarCarteira = dependencias.getCarteira || getCarteira;
  const alterarSaldo = dependencias.alterarGold || alterarGold;
  const resolverContexto = dependencias.resolverContextoFazenda || plantioHelpers.resolverContextoFazenda;
  const { obterOuCriarFazenda } = criarServicoPlantio(dependencias);

  async function comprar(msg, jid, culturaKey, quantidade = 1) {
    const cultura = LISTA_CULTURAS_FAZENDA.find(item => item.key === String(culturaKey || '').toLowerCase());
    const qtd = Number(quantidade);
    if (!cultura || !Number.isSafeInteger(qtd) || qtd < 1 || qtd > 99) {
      throw Object.assign(new Error('Informe uma cultura válida e uma quantidade entre 1 e 99.'), {
        code: 'TICO_FAZENDA_COMPRA_INVALIDA',
      });
    }

    const contexto = await resolverContexto(msg, jid, dependencias);
    await consultarCarteira(contexto.userId, contexto.groupId);
    const custoTotal = cultura.custoSementes * qtd;
    let ultimoErro;

    for (let tentativa = 0; tentativa < 3; tentativa += 1) {
      const session = await mongo.startSession();
      try {
        let resultado;
        await session.withTransaction(async () => {
          const fazenda = await obterOuCriarFazenda(contexto, session);
          if (!fazenda) throw new Error('Não foi possível obter a Fazenda para registrar a compra.');

          await alterarSaldo(
            contexto.userId,
            contexto.groupId,
            -custoTotal,
            `Compra de sementes da Fazenda — ${cultura.key} ×${qtd}`,
            { session }
          );

          const atualizada = await Model.findOneAndUpdate(
            { _id: fazenda._id, idGrupo: contexto.groupId },
            { $inc: { [`sementes.${cultura.key}`]: qtd } },
            { session, returnDocument: 'after' }
          );
          if (!atualizada) throw new Error('Não foi possível actualizar o estoque de sementes.');

          resultado = {
            cultura,
            quantidade: qtd,
            custoTotal,
            estoque: plantioHelpers.obterQuantidadeSementes(atualizada, cultura.key),
          };
        });
        return resultado;
      } catch (error) {
        ultimoErro = error;
        const podeTentarNovamente = error?.code === 11000 || error?.code === 112 || error?.codeName === 'WriteConflict';
        if (!podeTentarNovamente || tentativa === 2) throw error;
      } finally {
        await session.endSession();
      }
    }

    throw ultimoErro || new Error('Não foi possível concluir a compra das sementes.');
  }

  return { comprar };
}

const servicoCompraSementes = criarServicoCompraSementes();

async function enviarCatalogo(sock, chatId, prefixo, pagina, aviso = '') {
  const opcoes = montarOpcoesCatalogo(pagina, prefixo);
  if (aviso) opcoes.bodyText = aviso + '\n\n' + opcoes.bodyText;
  const enviado = await sendNativeFlowList(sock, chatId, opcoes);
  if (!enviado) throw new Error('O socket não conseguiu enviar o catálogo Native Flow.');
  return true;
}

async function enviarDetalhes(sock, chatId, cultura, pagina, prefixo) {
  const enviado = await sendNativeFlowList(
    sock,
    chatId,
    montarOpcoesDetalhes(cultura, pagina, prefixo)
  );
  if (!enviado) throw new Error('O socket não conseguiu enviar os detalhes Native Flow.');
  return true;
}

/**
 * Loja interativa: consulta culturas e conclui a compra de sementes com débito transacional.
 * O plantio posterior apenas consome o estoque já adquirido.
 */
async function handleLojaSementes(sock, msg, jid, prefixo = '!', argumentos = '') {
  const chatId = normalizarJid(jid || msg?.key?.remoteJid);
  const remoteJid = normalizarJid(msg?.key?.remoteJid);
  const prefixoSeguro = String(prefixo || '!').trim() || '!';
  const tokens = String(argumentos || '').trim().split(/\s+/u).filter(Boolean);
  const acao = String(tokens[0] || '').toLowerCase();
  const paginaSolicitada = Number(tokens[acao === 'cultura' ? 2 : 1]);
  const pagina = paginaSolicitada === 2 ? 2 : 1;

  try {
    if (!chatId || !isGroupJid(chatId) || remoteJid !== chatId) {
      throw Object.assign(new Error('A Loja de Sementes só pode ser consultada dentro de grupos.'), {
        code: 'TICO_FAZENDA_APENAS_GRUPO',
      });
    }

    if (acao === 'comprar') {
      const resultado = await servicoCompraSementes.comprar(msg, chatId, tokens[1], tokens[2] || 1);
      const linhas = [
        '🌱 Cultura: *' + resultado.cultura.nome + '*',
        '📦 Sementes adicionadas: *+' + formatarNumeroBR(resultado.quantidade) + '*',
        '🎒 Estoque actual: *' + formatarNumeroBR(resultado.estoque) + '*',
        '💰 Valor pago: *' + formatarPratas(resultado.custoTotal) + '*',
        '',
        'Consulte seu inventário com *' + prefixoSeguro + 'invfazenda*.',
        'Para plantar: *' + prefixoSeguro + 'plantar ' + resultado.cultura.key + ' [quantidade]*.',
      ];
      await sock.sendMessage(chatId, {
        text: formatarCartaoTico('✅ COMPRA CONCLUÍDA', linhas),
      }, { quoted: msg });
      return;
    }

    if (acao === 'cultura') {
      const culturaKey = String(tokens[1] || '').toLowerCase();
      const cultura = LISTA_CULTURAS_FAZENDA.find(item => item.key === culturaKey);
      if (cultura) {
        await enviarDetalhes(sock, chatId, cultura, pagina, prefixoSeguro);
        return;
      }
      await enviarCatalogo(
        sock,
        chatId,
        prefixoSeguro,
        1,
        '⚠️ Não encontrei essa cultura. Escolha uma das opções disponíveis.'
      );
      return;
    }

    await enviarCatalogo(sock, chatId, prefixoSeguro, pagina);
  } catch (error) {
    let mensagem = 'Não foi possível abrir a Loja de Sementes com a navegação interativa. Atualize o WhatsApp e tente novamente.';
    let titulo = '⚠️ LOJA INDISPONÍVEL';
    const mensagemErro = String(error?.message || '');
    const resultadoIncerto = Boolean(
      error?.hasErrorLabel?.('UnknownTransactionCommitResult') ||
      /UnknownTransactionCommitResult|unknown transaction commit result|ECONNRESET|ETIMEDOUT|socket hang up/i.test(mensagemErro)
    );
    if (resultadoIncerto && acao === 'comprar') {
      titulo = '⚠️ RESULTADO DA COMPRA INCERTO';
      mensagem = `Não consegui confirmar a resposta final do banco de dados. Não repita a compra agora. Confira o estoque com ${prefixoSeguro}invfazenda antes de tentar novamente.`;
    } else if (error?.code === 'TICO_FAZENDA_APENAS_GRUPO') {
      mensagem = 'A Loja de Sementes só pode ser usada dentro de grupos.';
    } else if (error?.code === 'TICO_FAZENDA_COMPRA_INVALIDA') {
      mensagem = error.message;
    } else if (error?.code === 'TICO_FAZENDA_IDENTIDADE_INVALIDA') {
      mensagem = 'Não consegui confirmar sua identidade para registrar a compra.';
    } else if (error?.code === 'TICO_FAZENDA_IDENTIDADE_CONFLITANTE') {
      mensagem = 'Encontrei fazendas associadas à sua identidade com estoques incompatíveis. A compra foi bloqueada por segurança.';
    } else if (!resultadoIncerto && (error instanceof RangeError || /saldo insuficiente/i.test(mensagemErro))) {
      titulo = '💰 PRATAS INSUFICIENTES';
      mensagem = 'Você não possui Pratas suficientes para comprar essa quantidade de sementes. Nenhuma semente foi adicionada.';
    } else if (!resultadoIncerto && error?.code !== 'TICO_FAZENDA_IDENTIDADE_INVALIDA' &&
      error?.code !== 'TICO_FAZENDA_IDENTIDADE_CONFLITANTE') {
      logError('handleLojaSementes', error, 'Falha ao executar compra ou enviar catálogo Native Flow de sementes');
    }

    if (chatId) {
      await sock.sendMessage(chatId, {
        text: formatarCartaoTico(titulo, [mensagem]),
      }, { quoted: msg }).catch(() => {});
    }
  }
}

module.exports = {
  handleLojaSementes,
  criarServicoCompraSementes,
  _helpers: {
    obterPaginaCulturas,
    montarOpcoesCatalogo,
    montarOpcoesDetalhes,
    TAMANHO_PAGINA,
  },
};
