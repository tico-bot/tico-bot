'use strict';

const CarteiraGrupo = require('../../models/groups/CarteiraGrupo');
const ExtraState = require('../../models/games/ExtraState');
const { resolveDisplayName, normalizarJidUsuario, resolveIdentityMappings } = require('../../utils/identity/identity');
const { TZ, agoraLocal, criarDataNoFuso, adicionarDiasDataLocal } = require('../../utils/config/tempo');
const { enviarMensagemTico } = require('./tico-ui');
const { getGroupPrefix } = require('../../utils/config/prefixos');
const groupConfig = require('../../services/tico-router/group-config-cache');
const groupAccessPolicy = require('../../services/tico-group-access-policy');

const PREMIOS_PRATA = [10000, 5000, 3500];
const PARTICIPATION_TARGET = 3;
const PARTICIPATION_REWARD = 500;
const HORA_INICIAL = 13;
const HORA_FINAL = 23;
const MINUTOS_INICIO_PREMIACAO = HORA_INICIAL * 60;
const MINUTOS_FIM_PREMIACAO = HORA_FINAL * 60;
const QUANTIDADE_HORARIOS_PREMIACAO = MINUTOS_FIM_PREMIACAO - MINUTOS_INICIO_PREMIACAO + 1;
const CHAVE_HORARIOS_GRUPOS = 'quiz_premiacao_horarios_grupos';

const MEDALS = ['🥇', '🥈', '🥉'];
const timersPorGrupo = new Map();
let intervaloSincronizacao = null;
let sincronizacaoEmAndamento = false;

async function grupoPodeReceberAvisosPremiacao(groupJid) {
  try {
    if ((await groupConfig.getCachedGrupoConfig(groupJid))?.botAtivo === false) return false;
    // Only groups with an active paid plan receive prize communications.
    return (await groupAccessPolicy.getGroupAccessStatus(groupJid)) === 'full';
  } catch (error) {
    console.warn('[QuizRanking] Could not verify group plan; prize notice skipped:', error?.message || error);
    return false;
  }
}

async function resolverGruposAtivos(gruposAtivos, filtro = {}) {
  const informados = gruposAtivos instanceof Set
    ? [...gruposAtivos]
    : Array.isArray(gruposAtivos) ? gruposAtivos : [];
  if (informados.length > 0) return informados;
  return CarteiraGrupo.distinct('idGrupo', { idGrupo: { $regex: /@g\.us$/ }, ...filtro });
}

function selecionarMinutoHorarioDisponivel(minutosOcupados = []) {
  const ocupados = [...new Set(minutosOcupados)]
    .filter(minuto => Number.isInteger(minuto) &&
      minuto >= MINUTOS_INICIO_PREMIACAO &&
      minuto <= MINUTOS_FIM_PREMIACAO)
    .sort((a, b) => a - b);

  if (ocupados.length >= QUANTIDADE_HORARIOS_PREMIACAO) return null;

  const limites = [MINUTOS_INICIO_PREMIACAO - 1, ...ocupados, MINUTOS_FIM_PREMIACAO + 1];
  let melhorMinuto = null;
  let maiorEspaco = 0;

  for (let i = 0; i < limites.length - 1; i++) {
    const inicio = limites[i];
    const fim = limites[i + 1];
    const vagas = fim - inicio - 1;
    if (vagas <= maiorEspaco) continue;

    maiorEspaco = vagas;
    melhorMinuto = Math.floor((inicio + fim) / 2);
  }

  return melhorMinuto;
}

function criarHorarioGrupo(indice, minutoDoDia) {
  const hora = Math.floor(minutoDoDia / 60);
  const minuto = minutoDoDia % 60;
  return { indice, hora, minuto, minutoDoDia, texto: formatarHorario(hora, minuto) };
}

const horariosPadraoPorIndice = [];

function obterHorarioGrupo(indiceGrupo = 0) {
  const indice = Number.isFinite(Number(indiceGrupo))
    ? Math.max(0, Math.floor(Number(indiceGrupo)))
    : 0;

  while (horariosPadraoPorIndice.length <= indice &&
    horariosPadraoPorIndice.length < QUANTIDADE_HORARIOS_PREMIACAO) {
    const proximo = selecionarMinutoHorarioDisponivel(horariosPadraoPorIndice);
    if (proximo === null) break;
    horariosPadraoPorIndice.push(proximo);
  }

  const minutoDoDia = horariosPadraoPorIndice[indice] ??
    (MINUTOS_INICIO_PREMIACAO + (indice % QUANTIDADE_HORARIOS_PREMIACAO));
  return criarHorarioGrupo(indice, minutoDoDia);
}

/** Reserva horários permanentes e distintos no MongoDB para não os trocar após reinícios. */
async function resolverHorariosGrupos(gruposAtivos) {
  const grupos = [...new Set((await resolverGruposAtivos(gruposAtivos)).filter(Boolean))];
  const documento = await ExtraState.findById(CHAVE_HORARIOS_GRUPOS).lean();
  const estado = documento && documento.value && typeof documento.value === 'object'
    ? documento.value
    : {};

  const registros = [];
  const gruposRegistrados = new Set();
  for (const item of Array.isArray(estado.atribuicoes) ? estado.atribuicoes : []) {
    if (!item || !item.grupo || !Number.isInteger(item.indice) || item.indice < 0 ||
      gruposRegistrados.has(item.grupo)) continue;
    gruposRegistrados.add(item.grupo);
    registros.push({
      grupo: item.grupo,
      indice: item.indice,
      minutoDoDia: item.minutoDoDia,
    });
  }

  const atribuicoes = new Map(registros.map(item => [item.grupo, item.indice]));
  const maiorIndice = registros.reduce((maior, item) => Math.max(maior, item.indice), -1);
  let proximoIndice = Math.max(
    Number.isInteger(estado.proximoIndice) ? estado.proximoIndice : 0,
    maiorIndice + 1
  );
  let alterado = estado.versao !== 2;
  const minutosOcupados = [];

  // Migra os horários antigos para a nova janela e mantém os que já estiverem válidos.
  for (const item of registros.sort((a, b) => a.indice - b.indice)) {
    const horarioValido = Number.isInteger(item.minutoDoDia) &&
      item.minutoDoDia >= MINUTOS_INICIO_PREMIACAO &&
      item.minutoDoDia <= MINUTOS_FIM_PREMIACAO &&
      !minutosOcupados.includes(item.minutoDoDia);

    if (!horarioValido) {
      item.minutoDoDia = selecionarMinutoHorarioDisponivel(minutosOcupados);
      if (item.minutoDoDia === null) {
        item.minutoDoDia = MINUTOS_INICIO_PREMIACAO +
          (item.indice % QUANTIDADE_HORARIOS_PREMIACAO);
        console.warn('[QuizRanking] A janela de 13h a 23h não tem mais horários exclusivos disponíveis.');
      }
      alterado = true;
    }

    minutosOcupados.push(item.minutoDoDia);
  }

  for (const grupo of grupos.filter(grupo => !atribuicoes.has(grupo)).sort()) {
    const indice = proximoIndice++;
    let minutoDoDia = selecionarMinutoHorarioDisponivel(minutosOcupados);
    if (minutoDoDia === null) {
      minutoDoDia = MINUTOS_INICIO_PREMIACAO + (indice % QUANTIDADE_HORARIOS_PREMIACAO);
      console.warn('[QuizRanking] Mais de ' + QUANTIDADE_HORARIOS_PREMIACAO +
        ' grupos activos; pelo menos dois terão de partilhar um horário de premiação.');
    }

    registros.push({ grupo, indice, minutoDoDia });
    atribuicoes.set(grupo, indice);
    minutosOcupados.push(minutoDoDia);
    alterado = true;
  }

  if (alterado) {
    await ExtraState.updateOne(
      { _id: CHAVE_HORARIOS_GRUPOS },
      { $set: { value: {
        versao: 2,
        proximoIndice,
        atribuicoes: registros
          .sort((a, b) => a.indice - b.indice)
          .map(item => ({
            grupo: item.grupo,
            indice: item.indice,
            minutoDoDia: item.minutoDoDia,
          })),
      } } },
      { upsert: true }
    );
  }

  const horarios = new Map(
    registros.map(item => [item.grupo, criarHorarioGrupo(item.indice, item.minutoDoDia)])
  );

  return {
    grupos: grupos.sort((a, b) => atribuicoes.get(a) - atribuicoes.get(b)),
    atribuicoes,
    horarios,
  };
}

function formatarPremiosPrata() {
  return PREMIOS_PRATA.map((valor, i) =>
    `${MEDALS[i]} +${valor.toLocaleString('pt-BR')} Prata`
  ).join('\n');
}

function converterHorarioLocalParaDate(dataLocal, hora, minuto) {
  const [ano, mes, dia] = dataLocal.split('-').map(Number);
  return criarDataNoFuso(ano, mes, dia, hora, minuto);
}

function adicionarDiaLocal(dataLocal) {
  return adicionarDiasDataLocal(dataLocal, 1);
}

function formatarHorario(hora, minuto) {
  return String(hora).padStart(2, '0') + 'h' + String(minuto).padStart(2, '0');
}

function calcularProximaPremiacao(agora = new Date(), indiceGrupo = 0, horarioReservado = null) {
  const horario = Number.isInteger(horarioReservado?.minutoDoDia)
    ? criarHorarioGrupo(indiceGrupo, horarioReservado.minutoDoDia)
    : obterHorarioGrupo(indiceGrupo);
  let data = agoraLocal(agora).iso;
  let instante = converterHorarioLocalParaDate(data, horario.hora, horario.minuto);
  if (instante <= agora) {
    data = adicionarDiaLocal(data);
    instante = converterHorarioLocalParaDate(data, horario.hora, horario.minuto);
  }
  return {
    data,
    instante,
    horario,
    msRestantes: Math.max(0, instante.getTime() - agora.getTime()),
  };
}

function chaveEvento(groupJid, data) {
  return `quiz_premiacao_diaria:${data}:${encodeURIComponent(groupJid)}`;
}

async function consultarRankingQuiz(groupJid, limit) {
  const cursor = CarteiraGrupo.find({ idGrupo: groupJid, quizPoints: { $gt: 0 } })
    .select('idWhatsApp quizPoints createdAt')
    .sort({ quizPoints: -1, createdAt: 1, idWhatsApp: 1 })
    .lean().cursor({ batchSize: 32 });
  const classificados = [];
  const vistos = new Set();
  try {
    for (;;) {
      const batch = [];
      for (let i = 0; i < 32; i++) {
        const row = await cursor.next();
        if (!row) break;
        batch.push(row);
      }
      if (!batch.length) break;
      const mappings = await resolveIdentityMappings(batch.map(row => row.idWhatsApp), { verifiedOnly: true });
      const pns = new Map(mappings.map(({ lid, pn }) => [lid, pn]));
      for (const row of batch) {
        const id = normalizarJidUsuario(row.idWhatsApp);
        if (!id) continue;
        const identity = pns.get(id) || id;
        if (vistos.has(identity)) continue;
        vistos.add(identity);
        classificados.push(row);
        if (classificados.length === limit) return classificados;
      }
    }
    return classificados;
  } finally {
    await cursor.close();
  }
}

async function obterEvento(groupJid, data) {
  const eventId = chaveEvento(groupJid, data);
  let documento = await ExtraState.findById(eventId).lean();
  if (documento?.value) return { eventId, evento: documento.value };

  const top3 = await consultarRankingQuiz(groupJid, 3);
  const vencedores = top3
    .map((usuario, indice) => ({
      idWhatsApp: usuario?.idWhatsApp,
      pontos: Number(usuario?.quizPoints) || 0,
      colocacao: indice + 1,
      premio: PREMIOS_PRATA[indice],
    }))
    .filter(vencedor => vencedor.idWhatsApp);

  // Mesmo sem participantes, fecha o ciclo desse grupo no horário definido.
  const eventoInicial = {
    data,
    groupJid,
    apuradoEm: new Date(),
    status: vencedores.length ? 'processing' : 'completed',
    vencedores,
  };
  await ExtraState.updateOne(
    { _id: eventId },
    { $setOnInsert: { value: eventoInicial } },
    { upsert: true }
  );
  documento = await ExtraState.findById(eventId).lean();
  return { eventId, evento: documento?.value || eventoInicial };
}

async function executarPremiacao(sock, gruposAtivos, data = agoraLocal().iso, horario = obterHorarioGrupo(0)) {
  console.log('[QuizRanking] Executando premiação diária de ' + data + '...');
  // A apuração é individual: concluir um grupo não bloqueia os outros.
  const grupos = await resolverGruposAtivos(gruposAtivos);
  let falhas = 0;
  for (const groupJid of grupos) {
    if (!groupJid) continue;
    try {
      if ((await groupConfig.getCachedGrupoConfig(groupJid))?.botAtivo === false) continue;
      const { eventId, evento } = await obterEvento(groupJid, data);
      if (!evento || evento.status === 'completed') continue;

      if (evento.status === 'processing') {
        for (const vencedor of evento.vencedores) {
          const jid = normalizarJidUsuario(vencedor.idWhatsApp);
          await CarteiraGrupo.updateOne(
            { idWhatsApp: vencedor.idWhatsApp, idGrupo: groupJid,
              $or: [{ quizPrizeDate: null }, { quizPrizeDate: { $lt: data } }] },
            {
              $inc: { gold: vencedor.premio },
              $set: { quizPrizeDate: data, quizResetDate: data, quizPoints: 0 },
              $push: {
                goldHistory: {
                  $each: [{
                    type: 'recebido',
                    item: 'Premiação diária de quiz — ' + vencedor.colocacao + 'º lugar',
                    amount: vencedor.premio,
                    date: new Date(),
                  }],
                  $slice: -50,
                },
              },
            }
          );
          vencedor.jidNormalizado = jid;
        }

        await CarteiraGrupo.updateMany(
          { idGrupo: groupJid, quizPoints: { $gt: 0 },
            $or: [{ quizResetDate: null }, { quizResetDate: { $lt: data } }] },
          { $set: { quizPoints: 0, quizResetDate: data } }
        );

        await ExtraState.updateOne({ _id: eventId, 'value.status': 'processing' },
          { $set: { 'value.status': 'paid' } });
      }

      if (['processing', 'paid'].includes(evento.status)) {
        const claimed = await ExtraState.updateOne({ _id: eventId, 'value.status': 'paid' },
          { $set: { 'value.status': 'completed', 'value.concluidoEm': new Date() } });
        if (claimed.modifiedCount !== 1) continue;
        if (await grupoPodeReceberAvisosPremiacao(groupJid)) {
          let texto = '🏆 *PREMIAÇÃO DIÁRIA DE QUIZ!* 🏆\n\n';
          texto += 'Parabéns aos campeões de hoje!\n\n';
          for (const vencedor of evento.vencedores) {
            const nome = await resolveDisplayName(
              vencedor.jidNormalizado || normalizarJidUsuario(vencedor.idWhatsApp),
              sock,
              {},
              { fallback: 'Participante' }
            );
            texto += MEDALS[vencedor.colocacao - 1] + ' *' + nome + '* — ' + vencedor.pontos + ' pts → *+' + vencedor.premio.toLocaleString('pt-BR') + ' Prata!*\n';
          }
          texto += '\n_O placar diário foi zerado. Amanhã haverá uma nova disputa às ' + formatarHorario(horario.hora, horario.minuto) + '!_ 🍀\n';
          texto += '_Use *' + getGroupPrefix(groupJid) + 'quiz* para participar._';

          await enviarMensagemTico(sock, groupJid, { text: texto });
        }

        console.log('[QuizRanking] Daily prize cycle completed for ' + groupJid);
      }
    } catch (erro) {
      falhas++;
      console.error('[QuizRanking] Erro no grupo ' + groupJid + ':', erro && erro.message || erro);
    }
  }

  if (falhas > 0) {
    console.warn('[QuizRanking] ' + falhas + ' grupo(s) com falha durante a apuração de ' + data + '.');
  }
}

function criarTextoAviso(tipo, horario) {
  const hora = formatarHorario(horario.hora, horario.minuto);
  const textos = {
    '60min': '*HOJE TEM PREMIAÇÃO DE QUIZ!*\n\nÀs *' + hora + '*, os três primeiros do ranking diário recebem:\n' + formatarPremiosPrata() + '\n\n🎁 E qualquer jogador que acertar *3 perguntas* no dia ganha mais *+500 Pratas*!\n\n_Jogue */quiz* para participar!_',
    '10min': '┏┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┓\n┋✦ 🔔 *FALTAM 10 MINUTOS!* ✦\n┗┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┛\n\nÀs *' + hora + '* sai a premiação diária do Quiz. O Top 3 ganha até *10.000 Pratas* e quem acertar 3 perguntas recebe *+500 Pratas* de bônus.\n\n_Use */quiz* e */rankjogos*!_',
    '5min': '🚨 *ÚLTIMOS 5 MINUTOS!*\n\nA premiação diária começa às *' + hora + '*! Ainda dá tempo de jogar */quiz*, subir no ranking e completar a meta de 3 acertos para ganhar *+500 Pratas*!',
  };
  return textos[tipo] || null;
}

async function enviarAviso(sock, gruposAtivos, tipo, horariosPorGrupo = null) {
  if (!['60min', '10min', '5min'].includes(tipo)) return;
  const grupos = await resolverGruposAtivos(gruposAtivos);
  for (const groupJid of grupos) {
    if (!groupJid) continue;
    try {
      if (!await grupoPodeReceberAvisosPremiacao(groupJid)) continue;
      const horario = horariosPorGrupo instanceof Map
        ? (horariosPorGrupo.get(groupJid) || obterHorarioGrupo(0))
        : (horariosPorGrupo || obterHorarioGrupo(0));
      const texto = criarTextoAviso(tipo, horario);
      if (texto) await enviarMensagemTico(sock, groupJid, { text: texto.replaceAll('*/', '*' + getGroupPrefix(groupJid)) });
    } catch (erro) {
      console.error('[QuizRanking] Erro ao enviar aviso ' + tipo + ' para ' + groupJid + ':', erro && erro.message || erro);
    }
  }
}

function limparAgendamentoGrupo(groupJid) {
  const timers = timersPorGrupo.get(groupJid) || [];
  for (const timer of timers) clearTimeout(timer);
  timersPorGrupo.delete(groupJid);
}

function agendarPremiacaoGrupo(sock, groupJid, indiceGrupo, horarioReservado = null) {
  limparAgendamentoGrupo(groupJid);
  const proxima = calcularProximaPremiacao(new Date(), indiceGrupo, horarioReservado);
  const data = proxima.data;
  const instante = proxima.instante;
  const msRestantes = proxima.msRestantes;
  const horario = proxima.horario;
  const agoraMs = Date.now();
  const timers = [];
  const horariosPorGrupo = new Map([[groupJid, horario]]);

  for (const aviso of [{ tipo: '60min', antes: 60 * 60 * 1000 }]) {
    const atraso = instante.getTime() - aviso.antes - agoraMs;
    if (atraso <= 0) continue;
    timers.push(setTimeout(() => {
      enviarAviso(sock, new Set([groupJid]), aviso.tipo, horariosPorGrupo).catch(erro =>
        console.error('[QuizRanking] Erro no aviso ' + aviso.tipo + ' de ' + groupJid + ':', erro && erro.message || erro)
      );
    }, atraso));
  }

  timers.push(setTimeout(async () => {
    try {
      await executarPremiacao(sock, new Set([groupJid]), data, horario);
    } catch (erro) {
      console.error('[QuizRanking] Erro na premiação do grupo ' + groupJid + ':', erro && erro.message || erro);
    } finally {
      timersPorGrupo.delete(groupJid);
      agendarPremiacaoGrupo(sock, groupJid, indiceGrupo, horario);
    }
  }, msRestantes));

  timersPorGrupo.set(groupJid, timers);
  console.log('[QuizRanking] Próxima premiação de ' + groupJid + ': ' + data + ' às ' + horario.texto + ' (' + TZ + ').');
}

function estaDentroDaJanelaPremiacao(horarioLocal) {
  if (!horarioLocal || !Number.isFinite(Number(horarioLocal.hora)) ||
    !Number.isFinite(Number(horarioLocal.minuto))) return false;
  const minutos = Number(horarioLocal.hora) * 60 + Number(horarioLocal.minuto);
  return minutos >= MINUTOS_INICIO_PREMIACAO && minutos <= MINUTOS_FIM_PREMIACAO;
}

async function agendarProximasPremiacoes(sock, gruposAtivos) {
  if (sincronizacaoEmAndamento) return;
  sincronizacaoEmAndamento = true;
  try {
    const resultado = await resolverHorariosGrupos(gruposAtivos);
    const grupos = resultado.grupos;
    const atribuicoes = resultado.atribuicoes;
    const horarios = resultado.horarios;
    const agora = new Date();
    const local = agoraLocal(agora);

    if (grupos.length > QUANTIDADE_HORARIOS_PREMIACAO) {
      console.warn('[QuizRanking] Há mais grupos do que os ' + QUANTIDADE_HORARIOS_PREMIACAO +
        ' minutos disponíveis entre 13h e 23h; alguns grupos terão de partilhar horários.');
    }

    for (const groupJid of grupos) {
      const indiceGrupo = atribuicoes.get(groupJid) || 0;
      const horario = horarios.get(groupJid) || obterHorarioGrupo(indiceGrupo);
      const instanteDeHoje = converterHorarioLocalParaDate(local.iso, horario.hora, horario.minuto);

      // Recupera atrasos somente dentro da janela diária de 13h a 23h.
      if (instanteDeHoje <= agora && estaDentroDaJanelaPremiacao(local)) {
        try {
          await executarPremiacao(sock, new Set([groupJid]), local.iso, horario);
        } catch (erro) {
          console.error('[QuizRanking] Erro ao recuperar premiação de ' + groupJid + ':', erro && erro.message || erro);
        }
      }

      if (!timersPorGrupo.has(groupJid)) agendarPremiacaoGrupo(sock, groupJid, indiceGrupo, horario);
    }
  } finally {
    sincronizacaoEmAndamento = false;
  }
}

function initQuizRankingScheduler(sock, gruposAtivos) {
  console.log('[QuizRanking] Agendador diário por grupo iniciado.');
  agendarProximasPremiacoes(sock, gruposAtivos).catch(erro =>
    console.error('[QuizRanking] Erro ao iniciar os horários de premiação:', erro && erro.message || erro)
  );

  if (!intervaloSincronizacao) {
    // Descobre grupos novos sem alterar os horários já reservados.
    intervaloSincronizacao = setInterval(() => {
      agendarProximasPremiacoes(sock, gruposAtivos).catch(erro =>
        console.error('[QuizRanking] Erro ao actualizar horários dos grupos:', erro && erro.message || erro)
      );
    }, 15 * 60 * 1000);
    if (typeof intervaloSincronizacao.unref === 'function') intervaloSincronizacao.unref();
  }
}

module.exports = {
  initQuizRankingScheduler,
  executarPremiacao,
  consultarRankingQuiz,
  enviarAviso,
  PREMIOS_PRATA,
  PARTICIPATION_TARGET,
  PARTICIPATION_REWARD,
  calcularProximaPremiacao,
  obterHorarioGrupo,
  resolverHorariosGrupos,
  estaDentroDaJanelaPremiacao,
  converterHorarioLocalParaDate,
};
