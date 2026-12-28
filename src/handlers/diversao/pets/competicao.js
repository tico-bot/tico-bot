'use strict';

const path          = require('path');
const { resolverJidCarteira } = require(path.join(__dirname, '..', '..', '..', 'utils', 'carteira'));
const { resolveDisplayName } = require('../../../utils/identity');
const { calcularResultadoCompeticao } = require('../../../utils/petRpg');

const {
  somenteGrupo,
  getPersonagem,
  replyWithPetImage,
  getUserId,
  reply,
  clamp,
  comTimestamp,
  extrairMencao,
  aplicarExperienciaPet,
} = require('./comum');
const { checkCooldown, clearCooldown, formatarTempo } = require('./cooldowns');
const { getPet, savePet } = require('./persistencia');

async function handleCompeticaoPet(sock, msg, jid, caption = '', modalidade = 'duelo') {
  const corrida = modalidade === 'corrida';
  const cooldown = corrida ? 'corridapet' : 'duelopet';
  const nomeComando = corrida ? 'corridapet' : 'desafiapet';
  const tipo = corrida ? 'CORRIDA DE PERSONAGENS' : 'DUELO DE PERSONAGENS';

  if (!somenteGrupo(jid)) {
    return reply(sock, jid, msg, '⚠️ Esta competição só pode ser disputada em grupos.');
  }

  const userId = await getUserId(msg, jid);
  if (!userId) return;
  const alvoRaw = extrairMencao(msg, caption);
  if (!alvoRaw) {
    return reply(sock, jid, msg, `⚠️ Marque um adversário. Exemplo: *!${nomeComando} @pessoa*`);
  }

  let alvoId;
  try {
    alvoId = await resolverJidCarteira(alvoRaw, jid);
  } catch (err) {
    console.error(`[${cooldown}] Falha ao resolver adversário:`, err);
    return reply(sock, jid, msg, '❌ Não consegui identificar esse participante. Tente marcar a pessoa novamente.');
  }
  if (!alvoId || alvoId === userId) {
    return reply(sock, jid, msg, '⚠️ Você precisa escolher outra pessoa do grupo para competir.');
  }

  let petA;
  let petB;
  try {
    [petA, petB] = await Promise.all([
      getPet(userId, jid),
      getPet(alvoId, jid),
    ]);
  } catch (err) {
    console.error(`[${cooldown}] Falha ao consultar personagens:`, err);
    return reply(sock, jid, msg, '❌ Não consegui consultar os personagens agora. Tente novamente.');
  }

  if (!petA?.name || !petB?.name) {
    return reply(sock, jid, msg, '⚠️ Os dois participantes precisam ter um personagem ativo neste grupo.');
  }

  const energiaMinima = corrida ? 25 : 15;
  const saudeMinima = 15;
  const personagemCansado = (pet, nome) => {
    const energia = Number(pet.energy ?? 100);
    const saude = Number(pet.health ?? 100);
    if (energia < energiaMinima) {
      return `⚡ *${nome}* precisa de energia. Atual: ${energia}%; necessário: ${energiaMinima}%.`;
    }
    if (saude < saudeMinima) {
      return `❤️ *${nome}* precisa recuperar a saúde antes de competir. Atual: ${saude}%.`;
    }
    return null;
  };
  const bloqueioA = personagemCansado(petA, petA.name);
  const bloqueioB = personagemCansado(petB, petB.name);
  if (bloqueioA || bloqueioB) {
    return reply(sock, jid, msg, [
      '⚠️ *COMPETIÇÃO NÃO INICIADA*',
      bloqueioA,
      bloqueioB,
      corrida ? 'Uma corrida exige pelo menos 25% de energia.' : 'Um duelo exige pelo menos 15% de energia.',
    ].filter(Boolean).join('\n'));
  }

  const esperaA = checkCooldown(`${userId}:${jid}`, cooldown, 30 * 60 * 1000);
  if (esperaA > 0) {
    return reply(sock, jid, msg, `⏳ Você poderá competir novamente em *${formatarTempo(esperaA)}*.`);
  }

  const esperaB = checkCooldown(`${alvoId}:${jid}`, cooldown, 30 * 60 * 1000);
  if (esperaB > 0) {
    clearCooldown(`${userId}:${jid}`, cooldown);
    return reply(sock, jid, msg, `⏳ Esse participante poderá competir novamente em *${formatarTempo(esperaB)}*. Escolha outro adversário mais tarde.`);
  }

  const resultado = calcularResultadoCompeticao(
    petA,
    petB,
    modalidade,
    getPersonagem(petA),
    getPersonagem(petB)
  );
  const empate = resultado.empate;
  const vencedorA = resultado.vencedor === 'a';
  const vencedorB = resultado.vencedor === 'b';

  const xp = corrida
    ? { vencedor: 35, perdedor: 14, empate: 22 }
    : { vencedor: 40, perdedor: 16, empate: 25 };
  const custoEnergia = corrida
    ? { vencedor: 10, perdedor: 15, empate: 12 }
    : { vencedor: 6, perdedor: 10, empate: 8 };

  const atualizarParticipante = (pet, papel) => {
    const ganhoXp = empate
      ? xp.empate
      : (papel === 'vencedor' ? xp.vencedor : xp.perdedor);
    const { pet: comXp, desbloqueios } = aplicarExperienciaPet(pet, ganhoXp);
    const energiaGasta = empate
      ? custoEnergia.empate
      : (papel === 'vencedor' ? custoEnergia.vencedor : custoEnergia.perdedor);

    const atualizado = comTimestamp({
      ...comXp,
      energy: clamp(Number(pet.energy ?? 100) - energiaGasta),
      happiness: clamp(Number(pet.happiness ?? 60) + (empate ? 2 : papel === 'vencedor' ? 8 : -4)),
      battlesWon: (pet.battlesWon || 0) + (papel === 'vencedor' ? 1 : 0),
      battlesLost: (pet.battlesLost || 0) + (papel === 'perdedor' ? 1 : 0),
      battlesDrawn: (pet.battlesDrawn || 0) + (empate ? 1 : 0),
    });
    return { pet: atualizado, xp: ganhoXp, energiaGasta, desbloqueios };
  };

  const resultadoA = atualizarParticipante(petA, empate ? 'empate' : vencedorA ? 'vencedor' : 'perdedor');
  const resultadoB = atualizarParticipante(petB, empate ? 'empate' : vencedorB ? 'vencedor' : 'perdedor');

  const salvamentos = await Promise.allSettled([
    savePet(userId, jid, resultadoA.pet),
    savePet(alvoId, jid, resultadoB.pet),
  ]);
  if (salvamentos.some(item => item.status === 'rejected')) {
    console.error(`[${cooldown}] Falha ao salvar resultado:`, salvamentos);
    const restauracoes = await Promise.allSettled([
      ...(salvamentos[0].status === 'fulfilled' ? [savePet(userId, jid, petA)] : []),
      ...(salvamentos[1].status === 'fulfilled' ? [savePet(alvoId, jid, petB)] : []),
    ]);
    const restauracaoFalhou = restauracoes.some(item => item.status === 'rejected');
    if (restauracaoFalhou) {
      console.error(`[${cooldown}] Falha ao restaurar um personagem após erro parcial.`);
    }
    clearCooldown(`${userId}:${jid}`, cooldown);
    clearCooldown(`${alvoId}:${jid}`, cooldown);
    return reply(
      sock,
      jid,
      msg,
      restauracaoFalhou
        ? '⚠️ Ocorreu uma falha ao registrar a competição e não foi possível restaurar todos os dados. Avise a administração do grupo.'
        : '❌ A competição foi cancelada por uma falha ao salvar. Os dados anteriores foram mantidos; tente novamente.'
    );
  }

  const [nomeA, nomeB] = await Promise.all([
    resolveDisplayName(userId, sock, {}, { fallback: 'Desafiante' }).catch(() => 'Desafiante'),
    resolveDisplayName(alvoId, sock, {}, { fallback: 'Adversário' }).catch(() => 'Adversário'),
  ]);
  const formatarPontos = valor => Number(valor).toFixed(2).replace('.', ',');
  const linhas = [
    `🏁 *RESULTADO — ${tipo}*`,
    '',
    empate
      ? '🤝 *A competição terminou empatada!*'
      : `🏆 *${vencedorA ? nomeA : nomeB}* venceu!`,
    '',
    `🐾 *${nomeA}* — ${resultadoA.pet.name}`,
    `   Pontuação: *${formatarPontos(resultado.pontosA)}*`,
    `   ✨ XP: +${resultadoA.xp} | ⚡ Energia: -${resultadoA.energiaGasta}`,
    '',
    `🐾 *${nomeB}* — ${resultadoB.pet.name}`,
    `   Pontuação: *${formatarPontos(resultado.pontosB)}*`,
    `   ✨ XP: +${resultadoB.xp} | ⚡ Energia: -${resultadoB.energiaGasta}`,
  ];

  const desbloqueios = [
    ...resultadoA.desbloqueios.map(nome => `${resultadoA.pet.name}: ${nome}`),
    ...resultadoB.desbloqueios.map(nome => `${resultadoB.pet.name}: ${nome}`),
  ];
  if (desbloqueios.length) {
    linhas.push('', `🔓 *Nova habilidade:* ${desbloqueios.join(' • ')}`);
  }
  linhas.push('', '⏱️ Próxima competição: daqui a 30 minutos.');

  return replyWithPetImage(
    sock,
    jid,
    msg,
    empate ? resultadoA.pet : vencedorA ? resultadoA.pet : resultadoB.pet,
    linhas.join('\n'),
    { context: cooldown }
  );
}

async function handleDueloPet(sock, msg, jid, caption = '') {
  return handleCompeticaoPet(sock, msg, jid, caption, 'duelo');
}

async function handleCorridaPet(sock, msg, jid, caption = '') {
  return handleCompeticaoPet(sock, msg, jid, caption, 'corrida');
}

module.exports = { handleDueloPet, handleCorridaPet };
