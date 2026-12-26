'use strict';

const mongoose = require('mongoose');
const FazendaGrupo = require('../../../models/FazendaGrupo');
const FazendaColheita = require('../../../models/FazendaColheita');
const CarteiraGrupo = require('../../../models/CarteiraGrupo');
const { getCarteira } = require('../../../utils/carteira');
const { formatarCartaoTico } = require('../../../utils/mensagens');
const { formatarNumeroBR } = require('../../../utils/numberFormat');
const { logError } = require('../../../utils/logging');
const {
  criarServicoPlantio,
  _helpers: plantioHelpers,
} = require('./fazenda');
const resolverContextoFazenda = plantioHelpers.resolverContextoFazenda;
const formatarPratas = plantioHelpers.formatarPratas;
const formatarData = plantioHelpers.formatarDataMaturacao;
const {
  liquidarRenda,
  aplicarMultiplicadorRecompensa,
} = require('../../republica/economia');

class ColheitaConcorrenteError extends Error {
  constructor() {
    super('A plantação foi alterada por outra colheita concorrente.');
    this.name = 'ColheitaConcorrenteError';
    this.code = 'TICO_FAZENDA_COLHEITA_CONCORRENTE';
  }
}

function montarClaim(fazenda, canteiros, instanteColheita) {
  const filtro = {
    _id: fazenda._id,
    idGrupo: fazenda.idGrupo,
    $and: canteiros.map(canteiro => ({
      canteiros: {
        $elemMatch: {
          numero: canteiro.numero,
          estado: 'plantado',
          plantioId: canteiro.plantioId,
          maturacaoEm: { $lte: instanteColheita },
        },
      },
    })),
  };
  const atualizacao = {};

  for (const canteiro of canteiros) {
    const indice = canteiro.numero - 1;
    atualizacao[`canteiros.${indice}.estado`] = 'colhendo';
    atualizacao[`canteiros.${indice}.colheitaRequestId`] = canteiro.requestId;
  }

  return { filtro, atualizacao };
}

function montarLimpeza(fazenda, colheitas) {
  const filtro = {
    _id: fazenda._id,
    idGrupo: fazenda.idGrupo,
    $and: colheitas.map(colheita => ({
      canteiros: {
        $elemMatch: {
          numero: colheita.canteiro ?? colheita.numero,
          estado: 'colhendo',
          plantioId: colheita.plantioId,
          colheitaRequestId: colheita.requestId,
        },
      },
    })),
  };
  const atualizacao = {};

  for (const colheita of colheitas) {
    const numero = Number(colheita.canteiro ?? colheita.numero);
    const indice = numero - 1;
    const prefixo = `canteiros.${indice}.`;
    const valores = {
      estado: 'vazio',
      plantioId: null,
      culturaKey: null,
      plantadaEm: null,
      maturacaoEm: null,
      custoSementes: 0,
      recompensaBruta: 0,
      xpRecompensa: 0,
      colheitaRequestId: null,
    };
    for (const [campo, valor] of Object.entries(valores)) {
      atualizacao[prefixo + campo] = valor;
    }
  }

  return { filtro, atualizacao };
}

function criarServicoColheita(dependencias = {}) {
  const Model = dependencias.FazendaGrupo || FazendaGrupo;
  const Ledger = dependencias.FazendaColheita || FazendaColheita;
  const Carteira = dependencias.CarteiraGrupo || CarteiraGrupo;
  const mongo = dependencias.mongoose || mongoose;
  const consultarCarteira = dependencias.getCarteira || getCarteira;
  const liquidar = dependencias.liquidarRenda || liquidarRenda;
  const multiplicador = dependencias.aplicarMultiplicadorRecompensa || aplicarMultiplicadorRecompensa;
  const incrementarXp = dependencias.incrementarXp || Carteira.incrementXp.bind(Carteira);
  const agora = dependencias.agora || (() => new Date());
  const plantioService = dependencias.plantioService || criarServicoPlantio(dependencias);

  async function executarTentativa(contexto, instanteColheita) {
    const session = await mongo.startSession();
    let resultado;

    try {
      await session.withTransaction(async () => {
        const fazenda = await plantioService.obterOuCriarFazenda(contexto, session);
        if (!fazenda) throw new Error('Não foi possível obter a Fazenda.');

        const canteiros = (fazenda.canteiros || [])
          .map(canteiro => typeof canteiro?.toObject === 'function' ? canteiro.toObject() : { ...canteiro })
          .filter(canteiro =>
            canteiro.estado === 'plantado' &&
            canteiro.plantioId &&
            canteiro.maturacaoEm &&
            new Date(canteiro.maturacaoEm).getTime() <= instanteColheita.getTime()
          )
          .sort((a, b) => a.numero - b.numero)
          .map(canteiro => ({
            ...canteiro,
            requestId: `fazenda-colheita:${canteiro.plantioId}`,
          }));

        if (!canteiros.length) {
          const pendentes = (fazenda.canteiros || [])
            .map(canteiro => typeof canteiro?.toObject === 'function' ? canteiro.toObject() : { ...canteiro })
            .filter(canteiro => canteiro.estado === 'plantado' && canteiro.maturacaoEm)
            .map(canteiro => ({
              numero: canteiro.numero,
              culturaKey: canteiro.culturaKey,
              maturacaoEm: new Date(canteiro.maturacaoEm),
            }))
            .sort((a, b) => a.maturacaoEm - b.maturacaoEm);
          resultado = { colheitas: [], pendentes };
          return;
        }

        const { filtro, atualizacao } = montarClaim(fazenda, canteiros, instanteColheita);
        const fazendaReservada = await Model.findOneAndUpdate(
          filtro,
          { $set: atualizacao },
          { session, returnDocument: 'after' }
        );
        if (!fazendaReservada) throw new ColheitaConcorrenteError();

        const registros = [];
        const resumoColheitas = [];

        for (const canteiro of canteiros) {
          const brutoBase = Math.max(0, Math.floor(Number(canteiro.recompensaBruta) || 0));
          const xp = Math.max(0, Math.floor(Number(canteiro.xpRecompensa) || 0));
          const brutoComBonus = await multiplicador(contexto.groupId, brutoBase);
          const bruto = Math.max(0, Math.floor(Number(brutoComBonus) || 0));
          const culturaKey = String(canteiro.culturaKey || '').toLowerCase();
          if (!culturaKey || bruto <= 0) {
            throw new Error(`Snapshot de colheita inválido no canteiro ${canteiro.numero}.`);
          }

          const liquidacao = await liquidar(
            contexto.userId,
            contexto.groupId,
            bruto,
            bruto,
            `Colheita da Fazenda — ${culturaKey}`,
            {
              session,
              requestId: canteiro.requestId,
            }
          );

          const resultadoXp = xp > 0
            ? await incrementarXp(contexto.userId, contexto.groupId, xp, { session })
            : null;

          registros.push({
            idWhatsApp: contexto.userId,
            idGrupo: contexto.groupId,
            plantioId: canteiro.plantioId,
            requestId: canteiro.requestId,
            canteiro: canteiro.numero,
            culturaKey,
            plantadaEm: canteiro.plantadaEm,
            colhidaEm: instanteColheita,
            recompensaBase: brutoBase,
            multiplicador: brutoBase > 0 ? bruto / brutoBase : 1,
            recompensaBruta: bruto,
            imposto: Math.max(0, Math.floor(Number(liquidacao?.imposto) || 0)),
            irpf: Math.max(0, Math.floor(Number(liquidacao?.irpf) || 0)),
            adicional: Math.max(0, Math.floor(Number(liquidacao?.adicional) || 0)),
            liquido: Math.max(0, Math.floor(
              Number.isFinite(Number(liquidacao?.liquido)) ? Number(liquidacao.liquido) : bruto
            )),
            xp,
          });

          resumoColheitas.push({
            canteiro: canteiro.numero,
            plantioId: canteiro.plantioId,
            culturaKey,
            recompensaBase: brutoBase,
            multiplicador: brutoBase > 0 ? bruto / brutoBase : 1,
            recompensaBruta: bruto,
            imposto: registros.at(-1).imposto,
            liquido: registros.at(-1).liquido,
            xp,
            levelUp: Boolean(resultadoXp?.levelUp),
          });
        }

        // O registo único por plantio participa da mesma transação do crédito,
        // do imposto, do XP e da limpeza dos canteiros.
        await Ledger.create(registros, { session });

        const limpeza = montarLimpeza(fazenda, canteiros);
        const fazendaLimpa = await Model.findOneAndUpdate(
          limpeza.filtro,
          { $set: limpeza.atualizacao },
          { session, returnDocument: 'after' }
        );
        if (!fazendaLimpa) throw new ColheitaConcorrenteError();

        resultado = {
          colheitas: resumoColheitas,
          pendentes: (fazenda.canteiros || [])
            .map(canteiro => typeof canteiro?.toObject === 'function' ? canteiro.toObject() : { ...canteiro })
            .filter(canteiro =>
              canteiro.estado === 'plantado' &&
              !canteiros.some(colheita => colheita.numero === canteiro.numero)
            )
            .map(canteiro => ({
              numero: canteiro.numero,
              culturaKey: canteiro.culturaKey,
              maturacaoEm: new Date(canteiro.maturacaoEm),
            })),
        };
      });

      return resultado;
    } finally {
      await session.endSession();
    }
  }

  async function colher(msg, jid) {
    const contexto = await resolverContextoFazenda(msg, jid, dependencias);
    await consultarCarteira(contexto.userId, contexto.groupId);
    const instanteColheita = new Date(agora());

    for (let tentativa = 0; tentativa < 3; tentativa += 1) {
      try {
        return await executarTentativa(contexto, instanteColheita);
      } catch (error) {
        const conflito =
          error instanceof ColheitaConcorrenteError ||
          error?.code === 11000 ||
          error?.code === 112 ||
          error?.codeName === 'WriteConflict';
        if (!conflito || tentativa === 2) throw error;
      }
    }

    throw new Error('Não foi possível concluir a colheita.');
  }

  return { colher };
}

const servicoColheita = criarServicoColheita();

async function handleColher(sock, msg, jid, prefixo = '!') {
  try {
    const resultado = await servicoColheita.colher(msg, jid);
    if (!resultado.colheitas.length) {
      const proxima = resultado.pendentes[0];
      const linhas = proxima
        ? [
          '⏳ Ainda não há culturas maduras para colher.',
          '',
          `🌱 Próxima maturação: *Canteiro ${proxima.numero}*`,
          `📅 Previsão: *${formatarData(proxima.maturacaoEm)}*`,
        ]
        : ['🪴 Não há culturas plantadas para colher.'];
      linhas.push('', `Consulte seus canteiros com *${prefixo}fazenda*.`);
      await sock.sendMessage(jid, {
        text: formatarCartaoTico('🌾 COLHEITA', linhas),
      }, { quoted: msg });
      return;
    }

    const totalBruto = resultado.colheitas.reduce((soma, item) => soma + item.recompensaBruta, 0);
    const totalImposto = resultado.colheitas.reduce((soma, item) => soma + item.imposto, 0);
    const totalLiquido = resultado.colheitas.reduce((soma, item) => soma + item.liquido, 0);
    const totalXp = resultado.colheitas.reduce((soma, item) => soma + item.xp, 0);
    const linhas = [
      ...resultado.colheitas.map(item =>
        `🪴 Canteiro ${item.canteiro}: *${item.culturaKey}* — ${formatarPratas(item.liquido)} líquidos · +${formatarNumeroBR(item.xp)} XP`
      ),
      '',
      `📦 Rendimento bruto: *${formatarPratas(totalBruto)}*`,
      `🏛️ Impostos: *-${formatarPratas(totalImposto)}*`,
      `💰 Recebido: *${formatarPratas(totalLiquido)}*`,
      `⭐ XP recebido: *+${formatarNumeroBR(totalXp)}*`,
    ];
    if (resultado.colheitas.some(item => item.levelUp)) {
      linhas.push('🎉 Você subiu de nível!');
    }
    if (resultado.pendentes.length) {
      linhas.push('', `⏳ ${resultado.pendentes.length} canteiro(s) ainda estão em maturação.`);
    }
    linhas.push('', `Use *${prefixo}fazenda* para consultar os canteiros.`);

    await sock.sendMessage(jid, {
      text: formatarCartaoTico('🌾 COLHEITA CONCLUÍDA', linhas),
    }, { quoted: msg });
  } catch (error) {
    const mensagemErro = String(error?.message || '');
    const resultadoIncerto = Boolean(
      error?.hasErrorLabel?.('UnknownTransactionCommitResult') ||
      /UnknownTransactionCommitResult|unknown transaction commit result|ECONNRESET|ETIMEDOUT|socket hang up/i.test(mensagemErro)
    );
    let titulo = '⚠️ COLHEITA NÃO CONCLUÍDA';
    let corpo = 'Não foi possível concluir a colheita. Nenhum pagamento parcial foi confirmado.';
    if (resultadoIncerto) {
      titulo = '⚠️ RESULTADO DA COLHEITA INCERTO';
      corpo = 'Não consegui confirmar a resposta final do banco de dados. Não repita a colheita agora. Consulte o saldo com !prata e os canteiros com !fazenda.';
    } else if (error?.code === 'TICO_FAZENDA_APENAS_GRUPO') {
      corpo = 'A Fazenda só funciona dentro de grupos.';
    } else if (error?.code === 'TICO_FAZENDA_IDENTIDADE_INVALIDA') {
      corpo = 'Não consegui confirmar sua identidade para aceder à Fazenda.';
    } else if (error?.code === 'TICO_FAZENDA_COLHEITA_CONCORRENTE' || error?.code === 11000) {
      corpo = 'Outra operação já está a processar esta colheita. Consulte novamente seus canteiros.';
    } else if (/replica set|standalone|Transaction numbers|does not support transactions|transactions are not supported/i.test(mensagemErro)) {
      corpo = 'O banco de dados não oferece transações neste momento. Por segurança, a colheita foi cancelada sem pagamentos parciais.';
    } else {
      logError('handleColher', error, 'Falha ao realizar colheita da Fazenda');
    }

    await sock.sendMessage(jid, {
      text: formatarCartaoTico(titulo, [corpo, '', `Consulte o estado com *${prefixo}fazenda*.`]),
    }, { quoted: msg });
  }
}

module.exports = {
  handleColher,
  criarServicoColheita,
  _helpers: {
    formatarPratas,
    montarClaim,
    montarLimpeza,
    ColheitaConcorrenteError,
  },
};
