'use strict';

const mongoose = require('mongoose');
const crypto = require('node:crypto');
const FazendaGrupo = require('../../../models/FazendaGrupo');
const { CULTURAS_FAZENDA, NUM_CANTEIROS } = require('../../../config/fazenda');
const { resolveMessageIdentity, resolveIdentityAliases, normalizarJidUsuario } = require('../../../utils/identity');
const { normalizarJid, isGroupJid } = require('../../../utils/jid');
const { normalizarNomeComando, resolverChaveCatalogo } = require('../../../utils/commandItem');
const { formatarCartaoTico } = require('../../../utils/mensagens');
const { formatarNumeroBR } = require('../../../utils/numberFormat');
const { TZ } = require('../../../utils/tempo');
const { logError } = require('../../../utils/logging');

class PlantioConcorrenteError extends Error {
  constructor() {
    super('Os canteiros foram alterados por outra operação.');
    this.name = 'PlantioConcorrenteError';
    this.code = 'TICO_FAZENDA_PLANTIO_CONCORRENTE';
  }
}

class IdentidadeFazendaConflitanteError extends Error {
  constructor() {
    super('A identidade está associada a mais de uma fazenda com plantações incompatíveis.');
    this.name = 'IdentidadeFazendaConflitanteError';
    this.code = 'TICO_FAZENDA_IDENTIDADE_CONFLITANTE';
  }
}

function analisarPedidoPlantio(argumentos = '') {
  const tokens = String(argumentos ?? '').trim().split(/\s+/u).filter(Boolean);
  if (!tokens.length) {
    return { valido: false, motivo: 'Informe uma cultura. Exemplo: !plantar milho 3.' };
  }

  let quantidade = 1;
  if (/^\d+$/u.test(tokens.at(-1))) {
    quantidade = Number(tokens.pop());
  }
  if (!Number.isSafeInteger(quantidade) || quantidade < 1 || quantidade > NUM_CANTEIROS) {
    return { valido: false, motivo: 'A quantidade deve ser um número inteiro entre 1 e 3.' };
  }

  const nomeInformado = tokens.join(' ').trim();
  if (!nomeInformado) {
    return { valido: false, motivo: 'Informe a cultura que deseja plantar.' };
  }

  const culturaKey = resolverChaveCatalogo(nomeInformado, CULTURAS_FAZENDA);
  if (!culturaKey) {
    return {
      valido: false,
      motivo: 'Não encontrei essa cultura. Consulte o catálogo com !fazenda.',
    };
  }

  return {
    valido: true,
    culturaKey,
    cultura: CULTURAS_FAZENDA[culturaKey],
    quantidade,
    nomeNormalizado: normalizarNomeComando(nomeInformado),
  };
}

async function resolverContextoFazenda(msg, jid, dependencias = {}) {
  const normalizarConversa = dependencias.normalizarJid || normalizarJid;
  const ehGrupo = dependencias.isGroupJid || isGroupJid;
  const resolverMensagem = dependencias.resolveMessageIdentity || resolveMessageIdentity;
  const resolverAliases = dependencias.resolveIdentityAliases || resolveIdentityAliases;
  const normalizarUsuario = dependencias.normalizarJidUsuario || normalizarJidUsuario;

  const groupId = normalizarConversa(jid || msg?.key?.remoteJid);
  const remoteJid = normalizarConversa(msg?.key?.remoteJid);
  if (!groupId || !ehGrupo(groupId) || remoteJid !== groupId) {
    throw Object.assign(new Error('A Fazenda só pode ser utilizada dentro de grupos.'), {
      code: 'TICO_FAZENDA_APENAS_GRUPO',
    });
  }

  const identidade = await resolverMensagem(msg);
  if (!identidade?.senderJid) {
    throw Object.assign(new Error('Não foi possível identificar o remetente.'), {
      code: 'TICO_FAZENDA_IDENTIDADE_INVALIDA',
    });
  }

  const vinculoVerificado = Array.isArray(identidade.verifiedIdentityMappings)
    ? identidade.verifiedIdentityMappings.find(mapping =>
      (mapping?.lid === identidade.senderJid || mapping?.pn === identidade.senderJid) &&
      normalizarUsuario(mapping?.pn) && normalizarUsuario(mapping?.lid)
    )
    : null;

  // Quando PN/LID está confirmado pela metadata, o PN é a chave estável.
  // Campos alternativos isolados da mensagem nunca são usados como prova.
  const userId = normalizarUsuario(
    vinculoVerificado?.pn || identidade.canonicalUserId || identidade.senderJid
  );
  if (!userId) {
    throw Object.assign(new Error('A identidade do remetente não é válida.'), {
      code: 'TICO_FAZENDA_IDENTIDADE_INVALIDA',
    });
  }

  const aliasesResolvidos = await resolverAliases([userId], {
    verifiedOnly: true,
    includeBrazilianVariants: true,
  });
  const aliasesIdentidade = [...new Set([
    userId,
    ...(Array.isArray(aliasesResolvidos) ? aliasesResolvidos : []),
  ].map(normalizarUsuario).filter(Boolean))];

  return { userId, groupId, aliasesIdentidade };
}

function converterCanteiro(canteiro) {
  if (!canteiro) return null;
  return typeof canteiro.toObject === 'function' ? canteiro.toObject() : { ...canteiro };
}

function mesclarCanteirosFazendas(fazendas) {
  const mesclados = FazendaGrupo.criarCanteirosVazios();

  for (const fazenda of fazendas) {
    for (const valor of Array.isArray(fazenda.canteiros) ? fazenda.canteiros : []) {
      const canteiro = converterCanteiro(valor);
      const numero = Number(canteiro?.numero);
      if (!Number.isInteger(numero) || numero < 1 || numero > NUM_CANTEIROS) continue;
      if (!canteiro || canteiro.estado === 'vazio') continue;

      const indice = numero - 1;
      const atual = mesclados[indice];
      if (atual.estado !== 'vazio') {
        if (atual.plantioId && atual.plantioId === canteiro.plantioId) continue;
        throw new IdentidadeFazendaConflitanteError();
      }
      mesclados[indice] = canteiro;
    }
  }

  return mesclados;
}

function criarFiltroReserva(fazenda, numerosCanteiros, culturaKey, quantidade) {
  return {
    _id: fazenda._id,
    idGrupo: fazenda.idGrupo,
    $and: [
      ...numerosCanteiros.map(numero => ({
        canteiros: { $elemMatch: { numero, estado: 'vazio' } },
      })),
      { [`sementes.${culturaKey}`]: { $gte: quantidade } },
    ],
  };
}

function criarAtualizacaoPlantio(numerosCanteiros, cultura, dataPlantio, gerarId = crypto.randomUUID) {
  const atualizacao = {};
  const plantios = [];

  for (const numero of numerosCanteiros) {
    const plantioId = gerarId();
    const plantadaEm = new Date(dataPlantio);
    const maturacaoEm = new Date(plantadaEm.getTime() + cultura.tempoMs);
    const indice = numero - 1;
    const dados = {
      estado: 'plantado',
      plantioId,
      culturaKey: cultura.key,
      plantadaEm,
      maturacaoEm,
      custoSementes: cultura.custoSementes,
      recompensaBruta: cultura.recompensaBruta,
      xpRecompensa: cultura.xp,
      colheitaRequestId: null,
    };

    for (const [campo, valor] of Object.entries(dados)) {
      atualizacao[`canteiros.${indice}.${campo}`] = valor;
    }
    plantios.push({ numero, plantioId, plantadaEm, maturacaoEm });
  }

  return { atualizacao, plantios };
}

function fazendaEmObjeto(fazenda) {
  return fazenda?.toObject ? fazenda.toObject() : fazenda;
}

function normalizarEstoqueSementes(valor) {
  let estoque = valor;
  if (estoque instanceof Map) estoque = Object.fromEntries(estoque.entries());
  if (estoque && typeof estoque.toObject === 'function') estoque = estoque.toObject();
  if (!estoque || typeof estoque !== 'object' || Array.isArray(estoque)) return {};

  return Object.fromEntries(Object.entries(estoque).flatMap(([chave, quantidade]) => {
    const total = Number(quantidade);
    return Number.isSafeInteger(total) && total > 0 ? [[String(chave).toLowerCase(), total]] : [];
  }));
}

function obterQuantidadeSementes(fazenda, culturaKey) {
  return normalizarEstoqueSementes(fazenda?.sementes)[String(culturaKey || '').toLowerCase()] || 0;
}

function mesclarEstoquesSementes(fazendas) {
  const estoque = {};
  for (const fazenda of fazendas || []) {
    for (const [culturaKey, quantidade] of Object.entries(normalizarEstoqueSementes(fazenda?.sementes))) {
      estoque[culturaKey] = (estoque[culturaKey] || 0) + quantidade;
    }
  }
  return estoque;
}

function criarServicoPlantio(dependencias = {}) {
  const Model = dependencias.FazendaGrupo || FazendaGrupo;
  const mongo = dependencias.mongoose || mongoose;
  const agora = dependencias.agora || (() => new Date());
  const gerarId = dependencias.gerarId || crypto.randomUUID;

  async function obterOuCriarFazenda(contexto, session) {
    const filtroAlias = {
      idGrupo: contexto.groupId,
      $or: [
        { idWhatsApp: { $in: contexto.aliasesIdentidade } },
        { aliasesIdentidade: { $in: contexto.aliasesIdentidade } },
      ],
    };

    let consulta = Model.find(filtroAlias);
    if (typeof consulta.session === 'function') consulta = consulta.session(session);
    const existentes = await (typeof consulta.lean === 'function' ? consulta.lean() : consulta);

    if (existentes.length > 1) {
      const principal = existentes.find(fazenda => fazenda.idWhatsApp === contexto.userId) ||
        [...existentes].sort((a, b) =>
          new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime()
        )[0];
      const canteiros = mesclarCanteirosFazendas(existentes);
      const aliases = [...new Set([
        ...contexto.aliasesIdentidade,
        ...existentes.flatMap(fazenda => fazenda.aliasesIdentidade || []),
        ...existentes.map(fazenda => fazenda.idWhatsApp).filter(Boolean),
      ])];

      await Model.deleteMany(
        { _id: { $in: existentes.filter(f => String(f._id) !== String(principal._id)).map(f => f._id) } },
        { session }
      );
      return Model.findOneAndUpdate(
        { _id: principal._id },
        { $set: { aliasesIdentidade: aliases, canteiros, sementes: mesclarEstoquesSementes(existentes) } },
        { session, returnDocument: 'after' }
      );
    }

    if (existentes.length === 1) {
      return Model.findOneAndUpdate(
        { _id: existentes[0]._id },
        { $addToSet: { aliasesIdentidade: { $each: contexto.aliasesIdentidade } } },
        { session, returnDocument: 'after' }
      );
    }

    return Model.findOneAndUpdate(
      { idWhatsApp: contexto.userId, idGrupo: contexto.groupId },
      {
        $setOnInsert: {
          idWhatsApp: contexto.userId,
          idGrupo: contexto.groupId,
          aliasesIdentidade: contexto.aliasesIdentidade,
          canteiros: Model.criarCanteirosVazios(),
          sementes: {},
        },
      },
      {
        upsert: true,
        returnDocument: 'after',
        setDefaultsOnInsert: true,
        session,
      }
    );
  }

  async function executarTentativa(contexto, pedido) {
    const session = await mongo.startSession();
    let resultado;

    try {
      await session.withTransaction(async () => {
        const fazenda = await obterOuCriarFazenda(contexto, session);
        if (!fazenda) throw new Error('Não foi possível obter a Fazenda.');

        const canteirosLivres = (fazenda.canteiros || [])
          .map(converterCanteiro)
          .filter(canteiro => canteiro?.estado === 'vazio')
          .sort((a, b) => a.numero - b.numero)
          .slice(0, pedido.quantidade);

        if (!canteirosLivres.length) {
          throw Object.assign(new Error('Não há canteiros livres. Colha uma cultura madura ou aguarde um canteiro ficar disponível.'), {
            code: 'TICO_FAZENDA_SEM_CANTEIROS',
          });
        }

        const numerosCanteiros = canteirosLivres.map(canteiro => canteiro.numero);
        const sementesDisponiveis = obterQuantidadeSementes(fazenda, pedido.culturaKey);
        if (sementesDisponiveis < numerosCanteiros.length) {
          throw Object.assign(new Error('Não há sementes suficientes no inventário para esse plantio.'), {
            code: 'TICO_FAZENDA_SEMENTES_INSUFICIENTES',
            disponiveis: sementesDisponiveis,
            necessarias: numerosCanteiros.length,
          });
        }

        const dataPlantio = new Date(agora());
        const { atualizacao, plantios } = criarAtualizacaoPlantio(
          numerosCanteiros,
          pedido.cultura,
          dataPlantio,
          gerarId
        );

        // A condição de todos os canteiros vazios é verificada no próprio update.
        // Duas mensagens simultâneas não conseguem ocupar o mesmo canteiro.
        const fazendaAtualizada = await Model.findOneAndUpdate(
          criarFiltroReserva(fazenda, numerosCanteiros, pedido.culturaKey, numerosCanteiros.length),
          {
            $set: atualizacao,
            $inc: { [`sementes.${pedido.culturaKey}`]: -numerosCanteiros.length },
          },
          { session, returnDocument: 'after' }
        );
        if (!fazendaAtualizada) throw new PlantioConcorrenteError();

        resultado = {
          fazenda: fazendaEmObjeto(fazendaAtualizada),
          cultura: pedido.cultura,
          plantios,
          sementesConsumidas: numerosCanteiros.length,
          userId: contexto.userId,
          groupId: contexto.groupId,
        };
      });

      return resultado;
    } finally {
      await session.endSession();
    }
  }

  async function plantar(msg, jid, argumentos) {
    const pedido = analisarPedidoPlantio(argumentos);
    if (!pedido.valido) {
      throw Object.assign(new Error(pedido.motivo), { code: 'TICO_FAZENDA_PEDIDO_INVALIDO' });
    }

    const contexto = await resolverContextoFazenda(msg, jid, dependencias);
    let ultimoErro;

    for (let tentativa = 0; tentativa < 3; tentativa += 1) {
      try {
        return await executarTentativa(contexto, pedido);
      } catch (error) {
        ultimoErro = error;
        const podeTentarNovamente =
          error instanceof PlantioConcorrenteError ||
          error?.code === 11000 ||
          error?.code === 112 ||
          error?.codeName === 'WriteConflict';

        if (!podeTentarNovamente || tentativa === 2) throw error;
      }
    }

    throw ultimoErro || new Error('Não foi possível concluir o plantio.');
  }

  return { plantar, obterOuCriarFazenda };
}

const servicoPlantio = criarServicoPlantio();

function formatarPratas(valor) {
  const numero = Math.max(0, Math.floor(Number(valor) || 0));
  return `${formatarNumeroBR(numero)} ${numero === 1 ? 'Prata' : 'Pratas'}`;
}

function formatarDuracao(ms) {
  const totalMinutos = Math.max(0, Math.ceil(ms / 60000));
  const horas = Math.floor(totalMinutos / 60);
  const minutos = totalMinutos % 60;
  if (horas && minutos) return `${horas}h ${minutos}min`;
  if (horas) return `${horas}h`;
  return `${minutos}min`;
}

function formatarDataMaturacao(data) {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: TZ,
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(new Date(data));
}

async function handlePlantar(sock, msg, jid, argumentos, prefixo = '!') {
  try {
    const resultado = await servicoPlantio.plantar(msg, jid, argumentos);
    const nomesCanteiros = resultado.plantios
      .map(plantio => `Canteiro ${plantio.numero}`)
      .join(', ');
    const maturacao = resultado.plantios[0]?.maturacaoEm;
    const linhas = [
      `🌱 Cultura: *${resultado.cultura.nome}*`,
      `🪴 Plantio realizado em: *${nomesCanteiros}*`,
      `🌾 Quantidade: *${resultado.plantios.length}*`,
      `🌱 Sementes utilizadas: *-${formatarNumeroBR(resultado.sementesConsumidas)}*`,
      `⏳ Tempo de maturação: *${formatarDuracao(resultado.cultura.tempoMs)}*`,
      `📅 Previsão de colheita: *${formatarDataMaturacao(maturacao)}*`,
      '',
      `Use *${prefixo}fazenda* para consultar o estado dos seus canteiros.`,
    ];
    await sock.sendMessage(jid, {
      text: formatarCartaoTico('🌱 PLANTIO CONCLUÍDO', linhas),
    }, { quoted: msg });
  } catch (error) {
    const mensagens = {
      TICO_FAZENDA_PEDIDO_INVALIDO: '⚠️ Pedido de plantio inválido.',
      TICO_FAZENDA_APENAS_GRUPO: '⚠️ A Fazenda só funciona dentro de grupos.',
      TICO_FAZENDA_IDENTIDADE_INVALIDA: '⚠️ Não consegui confirmar sua identidade para acessar a Fazenda.',
      TICO_FAZENDA_SEM_CANTEIROS: '🪴 Não há canteiros livres no momento.',
      TICO_FAZENDA_SEMENTES_INSUFICIENTES: `🎒 Você não possui sementes suficientes dessa cultura. Compre mais em ${prefixo}lojasementes antes de plantar.`,
      TICO_FAZENDA_IDENTIDADE_CONFLITANTE: '⚠️ Encontrei fazendas associadas à sua identidade com plantações incompatíveis. O plantio foi bloqueado para proteger seus canteiros.',
      TICO_FAZENDA_PLANTIO_CONCORRENTE: '⏳ Os canteiros foram ocupados por outra operação. Tente novamente.',
    };
    let titulo = '⚠️ PLANTIO NÃO CONCLUÍDO';
    let corpo = mensagens[error?.code] || 'Ocorreu um erro ao realizar o plantio. Nenhuma semente foi consumida e nenhum canteiro foi alterado.';
    const mensagemErro = String(error?.message || '');
    const resultadoIncerto = Boolean(
      error?.hasErrorLabel?.('UnknownTransactionCommitResult') ||
      /UnknownTransactionCommitResult|unknown transaction commit result|ECONNRESET|ETIMEDOUT|socket hang up/i.test(mensagemErro)
    );
    if (resultadoIncerto) {
      titulo = '⚠️ RESULTADO DO PLANTIO INCERTO';
      corpo = `Não consegui confirmar a resposta final do banco de dados. Não repita o plantio agora. Confira seu estoque com ${prefixo}invfazenda e os canteiros com ${prefixo}fazenda antes de tentar novamente.`;
    } else if (error instanceof RangeError || /saldo insuficiente/i.test(mensagemErro)) {
      corpo = `Não foi possível confirmar o consumo das sementes. Confira ${prefixo}invfazenda antes de tentar novamente.`;
    } else if (/replica set|standalone|Transaction numbers|does not support transactions|transactions are not supported/i.test(String(error?.message || ''))) {
      corpo = 'O banco de dados não oferece transações neste momento. Por segurança, o plantio foi cancelado sem consumir sementes nem ocupar canteiros.';
    } else if (!mensagens[error?.code]) {
      logError('handlePlantar', error, 'Falha ao realizar plantio da Fazenda');
    }

    await sock.sendMessage(jid, {
      text: formatarCartaoTico(titulo, [corpo, '', `Consulte o painel com *${prefixo}fazenda* e o estoque com *${prefixo}invfazenda*.`]),
    }, { quoted: msg });
  }
}

module.exports = {
  handlePlantar,
  criarServicoPlantio,
  _helpers: {
    analisarPedidoPlantio,
    resolverContextoFazenda,
    mesclarCanteirosFazendas,
    criarFiltroReserva,
    criarAtualizacaoPlantio,
    normalizarEstoqueSementes,
    obterQuantidadeSementes,
    mesclarEstoquesSementes,
    formatarDuracao,
    formatarPratas,
    formatarDataMaturacao,
    PlantioConcorrenteError,
    IdentidadeFazendaConflitanteError,
  },
};
