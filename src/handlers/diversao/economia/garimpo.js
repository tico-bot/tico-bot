'use strict';

const path = require('path');
const Usuario       = require(path.join(__dirname, '..', '..', '..', 'models', 'Usuario'));
const CarteiraGrupo = require(path.join(__dirname, '..', '..', '..', 'models', 'CarteiraGrupo'));
const { alterarGold, formatarSaldo } = require(path.join(__dirname, '..', '..', '..', 'utils', 'carteira'));
const { getSenderJid, normalizarJidUsuario } = require(path.join(__dirname, '..', '..', '..', 'utils', 'identity'));
const crypto = require('crypto');
const stringWidth = require('string-width');
const { logError } = require(path.join(__dirname, '..', '..', '..', 'utils', 'logging'));
const { formatarCartaoTico } = require('../../../utils/mensagens');
const { enviarMensagemSemCartao } = require('../tico-ui');
const republicaEconomia = require('../../republica/economia');
const {
  adjustWalletLocal,
  formatWalletAmount,
  getWalletBalance,
  localMinorUnitsToBrlCents,
} = require(path.join(__dirname, '..', '..', '..', 'utils', 'carteira', 'wallet'));

// Fallback seguro caso missoes não exporte prepareDailyMissionState/incrementMission
let prepareDailyMissionState = async () => {};
let incrementMission = async () => {};
try {
  const missoesMod = require(path.join(__dirname, '..', 'missoes'));
  if (missoesMod.prepareDailyMissionState) prepareDailyMissionState = missoesMod.prepareDailyMissionState;
  if (missoesMod.incrementMission) incrementMission = missoesMod.incrementMission;
} catch (error) {
  logError('handleGarimpar', error, 'Módulo de missões indisponível; progresso de missão ficará desativado');
}

const {
  sortearMinerio,
  sortearEvento,
  getRaridadeKey,
  getRaridadeLabel,
  narrativaAleatoria,
  falaAleatoria,
  mensagemEvento,
  calcularResultadoGarimpo,
  formatarCatalogoMinerios,
} = require(path.join(__dirname, '..', '..', '..', 'utils', 'garimpo'));

const GARIMPO_COOLDOWN_MS = 15 * 60 * 1000; // 15 minutos

function formatarTempo(ms) {
  const totalSec = Math.ceil(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return m > 0 ? `${m}min ${s}s` : `${s}s`;
}

function formatarCartaoGarimpoCompacto(titulo, linhas) {
  const saida = formatarCartaoTico(titulo, linhas, { margemLargura: 0 }).split(/\r?\n/u);
  const tituloNormalizado = String(titulo || '').trim();

  if (tituloNormalizado === '⛏️ GARIMPO CONCLUÍDO ⛏️') {
    saida[0] = '┏┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┉┉┓';
    saida[2] = '┗┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉┉┉┛';
  } else {
    const ornamento = '⋆｡𖦹°⭒✦⭒°𖦹｡⋆';
    const linhaTitulo = `┋✦ ${tituloNormalizado} ✦`;
    const molduraBase = `┏┉${ornamento}┉┓`;
    const extensao = Math.ceil(Math.max(0, stringWidth(linhaTitulo) - stringWidth(molduraBase)) / 2);
    const margem = '┉'.repeat(1 + extensao);
    saida[0] = `┏${margem}${ornamento}${margem}┓`;
    saida[2] = `┗${margem}${ornamento}${margem}┛`;
  }
  // Mantém a barra lateral em todas as linhas do corpo, sem marcadores de lista.
  for (let indice = 3; indice < saida.length - 1; indice += 1) {
    const linha = saida[indice];
    if (!linha.trim()) {
      saida[indice] = '┋';
      continue;
    }
    if (linha.startsWith('┋✧ ') && linha.endsWith(' ✧')) {
      saida[indice] = `┋ **${linha.slice(3, -2)}**`;
      continue;
    }
    if (linha.startsWith('┋• ')) {
      saida[indice] = `┋ ${linha.slice(3)}`;
      continue;
    }
    if (!linha.startsWith('┋')) saida[indice] = `┋ ${linha}`;
  }

  saida[saida.length - 1] = `┋${'━'.repeat(Math.max(1, stringWidth(saida[0]) - 1))}`;

  return saida.join('\n');
}

function msgCooldown(restante, prefix = '!', tituloPersonalizado = null) {
  const linhas = [
    '⏳ GARIMPO EM COOLDOWN',
    'Você já garimpou recentemente!',
    `⏰ Próximo garimpo em: *${formatarTempo(restante)}*`,
    `_Quando o tempo acabar, use ${prefix}garimpar ou ${prefix}minerar._`,
  ];

  if (tituloPersonalizado) {
    return formatarCartaoGarimpoCompacto(tituloPersonalizado, linhas);
  }

  return formatarCartaoTico('⏳ GARIMPO EM COOLDOWN ⏳', [
    '⛏️ Você já garimpou recentemente!',
    `⏰ Próximo garimpo em: *${formatarTempo(restante)}*`,
    `_Quando o tempo acabar, use ${prefix}garimpar ou ${prefix}minerar._`,
  ]);
}

function criarMensagemStatusGarimpo(titulo, secao, mensagem) {
  return formatarCartaoGarimpoCompacto(titulo, [secao, mensagem]);
}

function criarMensagemResultadoGarimpo({
  titulo = '⛏️ GARIMPO CONCLUÍDO ⛏️',
  narrativa,
  fala,
  minerio,
  raridadeTxt,
  evento,
  eventoTxt,
  goldFinal,
  brutoFormatado,
  impostoFormatado,
  liquidoFormatado,
  xpFinal,
  saldoFormatado,
}) {
  const linhas = [];

  // 1. Descoberta: narrativa, personagem e características do minério.
  linhas.push('🪨 DESCOBERTA');
  if (narrativa) linhas.push(`_${narrativa}_`);
  if (fala) linhas.push(`💬 *${fala.personagem}:* “${fala.texto}”`);
  linhas.push(
    `⛏️ Minério: *${minerio?.nome || 'Não identificado'}*`,
    `⭐ Raridade: ${raridadeTxt || 'Comum'}`,
  );

  // 2. Evento: só aparece quando o sorteio ativa uma ocorrência especial.
  if (evento) {
    linhas.push(
      '',
      '⚡ EVENTO ESPECIAL',
      eventoTxt || 'Acontecimento especial',
    );
  }

  // 3. Recompensa: deixa bruto, imposto e valor recebido no mesmo bloco.
  linhas.push('', '💰 RECOMPENSA');
  if (goldFinal > 0) {
    linhas.push(`Bruto encontrado: *${brutoFormatado}*`);
    if (impostoFormatado) linhas.push(`🧾 IRPF-Tico: *-${impostoFormatado}*`);
    linhas.push(`Líquido recebido: *+${liquidoFormatado}*`);
  } else {
    linhas.push('Encontrado: *nada — evento destruiu tudo!*');
  }

  // 4. Progresso e carteira ficam separados para facilitar a leitura rápida.
  linhas.push(
    '',
    '📈 PROGRESSO',
    `⚡ XP ganho: *+${xpFinal} XP*`,
    '',
    '💳 CARTEIRA',
    `Novo saldo: *${saldoFormatado}*`,
    '⏰ Próximo garimpo: *15 minutos*',
  );

  return formatarCartaoGarimpoCompacto(titulo, linhas);
}

const garimpoCache = new Map();

async function handleMinerios(sock, msg, jid, getPrefix) {
  const prefix = typeof getPrefix === 'function' ? getPrefix(jid) : '!';
  const catalogo = formatarCatalogoMinerios(prefix);
  const linhas = catalogo.split(/\r?\n/u).slice(1);
  const texto = formatarCartaoTico('⛏️ CATÁLOGO DE MINÉRIOS ⛏️', linhas);
  await enviarMensagemSemCartao(sock, jid, { text: texto }, { quoted: msg });
}

async function handleGarimpar(sock, msg, jid, getPrefix, opcoes = {}) {
  const prefix = typeof getPrefix === 'function' ? getPrefix(jid) : '!';
  const tituloPersonalizado = Boolean(opcoes?.tituloResultado);
  const tituloResultado = opcoes?.tituloResultado || '⛏️ GARIMPO CONCLUÍDO ⛏️';
  const userIdRaw = getSenderJid(msg);
  const userId    = normalizarJidUsuario(userIdRaw);
  const agora     = Date.now();

  // Falha fechada: sem saber se a conta é vinculada, não garimpa (evita pagar no saldo errado).
  let walletGarimpo;
  try {
    walletGarimpo = await getWalletBalance(userId);
  } catch (e) {
    logError('handleGarimpar', e, 'Falha ao consultar carteira');
    await sock.sendMessage(jid, {
      text: tituloPersonalizado
        ? criarMensagemStatusGarimpo(tituloResultado, '⚠️ CARTEIRA INDISPONÍVEL', 'Tente novamente em instantes.')
        : '⚠️ Carteira temporariamente indisponível. Tente novamente em instantes.',
    }, { quoted: msg });
    return;
  }
  const contaVinculada = walletGarimpo.linked === true;

  if (!global._garimpoInFlight) global._garimpoInFlight = new Set();
  if (global._garimpoInFlight.has(userId)) {
    await sock.sendMessage(jid, {
      text: tituloPersonalizado
        ? criarMensagemStatusGarimpo(tituloResultado, '⏳ PROCESSANDO GARIMPO', 'Já estou processando seu garimpo. Aguarde um instante!')
        : '⏳ Já estou processando seu garimpo, aguarde um instante...',
    }, { quoted: msg });
    return;
  }
  global._garimpoInFlight.add(userId);

  let docAtual;
  let creditoFeito = false;

  try {
    const tsCache = garimpoCache.get(userId) ?? 0;
    if (tsCache > 0) {
      const passado = agora - tsCache;
      if (passado < GARIMPO_COOLDOWN_MS) {
        await sock.sendMessage(jid, {
          text: msgCooldown(GARIMPO_COOLDOWN_MS - passado, prefix, tituloPersonalizado ? tituloResultado : null),
        }, { quoted: msg });
        return;
      }
    }

    docAtual = await Usuario.findOne(
      { idWhatsApp: userId },
      { ultimoGarimpo: 1 }
    ).lean();

    if (docAtual?.ultimoGarimpo) {
      const tsUltimo  = new Date(docAtual.ultimoGarimpo).getTime();
      const passadoDB = agora - tsUltimo;
      if (passadoDB < GARIMPO_COOLDOWN_MS) {
        garimpoCache.set(userId, tsUltimo);
        await sock.sendMessage(jid, {
          text: msgCooldown(GARIMPO_COOLDOWN_MS - passadoDB, prefix, tituloPersonalizado ? tituloResultado : null),
        }, { quoted: msg });
        return;
      }
    }

    garimpoCache.set(userId, agora);

    await Usuario.findOneAndUpdate(
      { idWhatsApp: userId },
      { $set: { ultimoGarimpo: new Date(agora) } },
      { upsert: true }
    );

    try {
      const minerio     = sortearMinerio();
      const evento      = sortearEvento();
      const raridadeKey = getRaridadeKey(minerio);
      const raridadeTxt = getRaridadeLabel(minerio);
      const narrativa   = narrativaAleatoria(raridadeKey);
      const fala        = falaAleatoria(raridadeKey);
      const eventoTxt   = mensagemEvento(evento);
      const { goldFinal, xpFinal } = calcularResultadoGarimpo(minerio, evento);

      let carteira;
      let goldPago = goldFinal;
      let impostoGarimpo = 0;
      if (contaVinculada) {
        // Conta vinculada: o ouro vai para o saldo do app (1 unidade de Prata equivale à unidade interna da carteira vinculada,
        // mesma regra do !pix). Missões ainda não suportam conta vinculada, então ficam de fora.
        const saldo = await adjustWalletLocal(
          userId,
          goldFinal,
          `Garimpo - ${minerio.nome}`,
          { requestId: crypto.randomUUID() },
        );
        if (saldo?.linked !== true) throw new Error('A conta não está mais vinculada.');
        creditoFeito = true;
        carteira = {
          gold: saldo.balanceCents,
          balanceCents: saldo.balanceCents,
          walletLinked: true,
          walletCurrencyCode: saldo.currencyCode,
          walletCountryCode: saldo.countryCode,
          walletRate: saldo.rate,
          walletRateDate: saldo.rateDate,
        };
        // O dinheiro já foi pago: erro no XP não pode devolver o cooldown.
        await Promise.all([
          Usuario.findOneAndUpdate(
            { idWhatsApp: userId },
            { $inc: { xp: xpFinal } },
            { upsert: true }
          ),
          CarteiraGrupo.findOneAndUpdate(
            { idWhatsApp: userId, idGrupo: jid },
            { $inc: { xp: xpFinal } },
            { upsert: true }
          ),
        ]).catch((xpErr) => console.error('⚠️ Erro ao gravar XP do garimpo:', xpErr.message));
      } else {
        await prepareDailyMissionState(userId);
        const goldAjustado = await republicaEconomia.aplicarMultiplicadorRecompensa(jid, goldFinal);
        const liquidacaoGarimpoPromise = republicaEconomia.liquidarRenda(
          userId, jid, goldAjustado, goldAjustado, `Garimpo - ${minerio.nome}`
        );

        [carteira] = await Promise.all([
          liquidacaoGarimpoPromise.then(resultado => {
            goldPago = resultado.liquido;
            impostoGarimpo = resultado.imposto;
            return resultado.carteira;
          }),
          Usuario.findOneAndUpdate(
            { idWhatsApp: userId },
            { $inc: { xp: xpFinal } },
            { upsert: true }
          ),
          incrementMission(userId, 'gold500', goldAjustado),
          CarteiraGrupo.findOneAndUpdate(
            { idWhatsApp: userId, idGrupo: jid },
            { $inc: { xp: xpFinal } },
            { upsert: true }
          ),
        ]);
      }

      const ganhoExibido = carteira?.walletLinked
        ? localMinorUnitsToBrlCents(goldFinal, carteira)
        : goldPago;
      const textoResultado = criarMensagemResultadoGarimpo({
        titulo: tituloResultado,
        narrativa,
        fala,
        minerio,
        raridadeTxt,
        evento,
        eventoTxt,
        goldFinal,
        brutoFormatado: formatWalletAmount(ganhoExibido + impostoGarimpo, carteira),
        impostoFormatado: impostoGarimpo > 0 ? formatWalletAmount(impostoGarimpo, carteira) : '',
        liquidoFormatado: formatWalletAmount(ganhoExibido, carteira),
        xpFinal,
        saldoFormatado: formatWalletAmount(carteira?.gold ?? 0, carteira),
      });

      await enviarMensagemSemCartao(sock, jid, { text: textoResultado }, { quoted: msg });

    } catch (e) {
      // Conta vinculada com timeout/rede: o servidor pode ter pago sem responder. Mantém o cooldown.
      const resultadoIncerto = contaVinculada && /timeout|network|ECONN|socket/i.test(String(e.message));
      if (!creditoFeito && !resultadoIncerto) {
        try {
          await Usuario.findOneAndUpdate(
            { idWhatsApp: userId },
            { $set: { ultimoGarimpo: docAtual?.ultimoGarimpo ?? null } }
          );
        } catch (rollbackError) {
          logError('handleGarimpar', rollbackError, 'Falha ao restaurar o cooldown após erro');
        }

        garimpoCache.delete(userId);
      }

      logError('handleGarimpar', e, resultadoIncerto ? 'Resultado do crédito incerto' : 'Falha ao processar garimpo');
      await sock.sendMessage(jid, {
        text: tituloPersonalizado
          ? criarMensagemStatusGarimpo(
            tituloResultado,
            resultadoIncerto ? '⚠️ RESULTADO INCERTO' : '⚠️ GARIMPO NÃO CONCLUÍDO',
            resultadoIncerto
              ? 'Não consegui confirmar o resultado. Confira seu saldo com *!prata* antes de tentar novamente.'
              : 'Ocorreu um erro ao minerar. Tente novamente em instantes.',
          )
          : resultadoIncerto
            ? '⚠️ Não consegui confirmar o garimpo agora. Confira seu saldo com *!prata* antes de tentar de novo.'
            : '⚠️ Erro ao garimpar! Tente novamente.',
      }, { quoted: msg });
    }
  } finally {
    global._garimpoInFlight.delete(userId);
  }
}

module.exports = {
  handleGarimpar,
  handleMinerios,
  _helpers: {
    msgCooldown,
    criarMensagemStatusGarimpo,
    criarMensagemResultadoGarimpo,
  },
};
