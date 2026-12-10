'use strict';

const TTL_MS = 10 * 60 * 1000;
const MAX_PARTIDAS = 500;

const DIFICULDADES = Object.freeze({
  facil: Object.freeze({ nome: 'FÁCIL', minimo: 1, maximo: 50, tentativas: 10 }),
  normal: Object.freeze({ nome: 'NORMAL', minimo: 1, maximo: 100, tentativas: 8 }),
  dificil: Object.freeze({ nome: 'DIFÍCIL', minimo: 1, maximo: 200, tentativas: 7 }),
});

const ALIASES_DIFICULDADE = Object.freeze({
  facil: 'facil',
  'fácil': 'facil',
  easy: 'facil',
  normal: 'normal',
  medio: 'normal',
  'médio': 'normal',
  dificil: 'dificil',
  'difícil': 'dificil',
  hard: 'dificil',
});

function normalizarTexto(valor) {
  return String(valor || '').normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function extrairArgumentos(caption) {
  const texto = String(caption || '').trim();
  if (!texto) return [];
  return texto.replace(/^\S+\s*/, '').trim().split(/\s+/).filter(Boolean);
}

function criarGerenciadorNumero({ random = Math.random, now = Date.now, ttlMs = TTL_MS } = {}) {
  const partidas = new Map();

  function limparExpiradas() {
    const instante = now();
    for (const [jid, partida] of partidas) {
      if (partida.expiraEm <= instante) partidas.delete(jid);
    }
  }

  function renovar(partida) {
    partida.expiraEm = now() + ttlMs;
  }

  function escolherNumero(config) {
    const valor = Math.max(0, Math.min(0.999999999, Number(random()) || 0));
    return config.minimo + Math.floor(valor * (config.maximo - config.minimo + 1));
  }

  function obterAutor(msg, author) {
    const jid = msg?.key?.participant || msg?.key?.remoteJid || '';
    const nome = String(author || msg?.pushName || 'Jogador')
      .replace(/[*_~]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 32) || 'Jogador';
    return { jid, nome };
  }

  function montarStatus(partida, prefixo) {
    const usadas = partida.palpites.length
      ? partida.palpites.slice(-8).map(item => item.numero + ' (' + item.nome + ')').join(', ')
      : 'Nenhum palpite ainda';
    const jogadores = [...partida.jogadores.values()]
      .sort((a, b) => b.palpites - a.palpites)
      .slice(0, 5)
      .map(jogador => jogador.nome + ': ' + jogador.palpites)
      .join('\n') || 'Ninguém participou ainda';

    return [
      '📊 *STATUS — DESAFIO DO NÚMERO*',
      '',
      '🎚️ Dificuldade: *' + partida.dificuldade.nome + '*',
      '🔢 Intervalo: *' + partida.dificuldade.minimo + ' a ' + partida.dificuldade.maximo + '*',
      '❤️ Tentativas restantes: *' + partida.restantes + '/' + partida.dificuldade.tentativas + '*',
      '💡 Pista extra: *' + (partida.dicaUsada ? 'já utilizada' : 'disponível') + '*',
      '',
      '🧾 *Últimos palpites:*',
      usadas,
      '',
      '👥 *Participantes:*',
      jogadores,
      '',
      'Use *' + prefixo + 'numero <número>* para palpitar.',
    ].join('\n');
  }

  function montarAjuda(prefixo) {
    return [
      '🔢 *COMO JOGAR — DESAFIO DO NÚMERO*',
      '',
      'O Tico escolhe um número secreto. Descubra qual é antes de acabar suas tentativas.',
      '',
      '🎚️ *Dificuldades:*',
      '• *' + prefixo + 'numero facil* — de 1 a 50, com 10 tentativas',
      '• *' + prefixo + 'numero normal* — de 1 a 100, com 8 tentativas',
      '• *' + prefixo + 'numero dificil* — de 1 a 200, com 7 tentativas',
      '',
      '🎮 *Durante a partida:*',
      '• *' + prefixo + 'numero 42* — envia um palpite',
      '• *' + prefixo + 'numero dica* — recebe uma pista extra (uma por rodada)',
      '• *' + prefixo + 'numero status* — mostra o andamento',
      '• *' + prefixo + 'numero desistir* — encerra e revela o número',
      '',
      '📌 Cada palpite incorreto consome uma tentativa. Palpites repetidos não consomem tentativas.',
      '🔥 O Tico informa se o número secreto é maior ou menor e indica o quão perto você chegou.',
      '👥 Em grupos, todos jogam na mesma partida e compartilham as tentativas.',
      '🔒 A partida expira após 10 minutos sem atividade.',
    ].join('\n');
  }

  async function responder(sock, msg, jid, texto, mentions) {
    const payload = { text: texto };
    if (Array.isArray(mentions) && mentions.length) payload.mentions = mentions;
    await sock.sendMessage(jid, payload, { quoted: msg });
  }

  async function handleNumero(sock, msg, jid, caption, getPrefix, author) {
    limparExpiradas();

    const prefixo = typeof getPrefix === 'function'
      ? (getPrefix(jid) || '!')
      : (String(caption || '').trim().match(/^([!.,/])/u)?.[1] || '!');
    const args = extrairArgumentos(caption);
    const acao = normalizarTexto(args[0]);
    const partida = partidas.get(jid);
    const autor = obterAutor(msg, author);

    if (acao === 'ajuda' || acao === 'help') {
      return responder(sock, msg, jid, montarAjuda(prefixo));
    }

    if (acao === 'status') {
      if (!partida) {
        return responder(sock, msg, jid, 'ℹ️ Não há uma partida ativa. Use *' + prefixo + 'numero* para começar.');
      }
      renovar(partida);
      return responder(sock, msg, jid, montarStatus(partida, prefixo));
    }

    if (acao === 'desistir' || acao === 'parar' || acao === 'cancelar') {
      if (!partida) {
        return responder(sock, msg, jid, 'ℹ️ Não há uma partida ativa. Use *' + prefixo + 'numero* para começar.');
      }
      partidas.delete(jid);
      return responder(sock, msg, jid, [
        '🏳️ *PARTIDA ENCERRADA*',
        '',
        'O número secreto era *' + partida.secreto + '*.',
        'Quando quiser jogar novamente, escolha uma dificuldade com ' + prefixo + 'numero.',
      ].join('\n'));
    }

    if (acao === 'dica') {
      if (!partida) {
        return responder(sock, msg, jid, 'ℹ️ Não há uma partida ativa. Use *' + prefixo + 'numero* para começar.');
      }
      renovar(partida);
      if (partida.dicaUsada) {
        return responder(sock, msg, jid, '💡 A pista extra desta rodada já foi utilizada.');
      }
      partida.dicaUsada = true;
      const paridade = partida.secreto % 2 === 0 ? 'par' : 'ímpar';
      const meio = (partida.dificuldade.minimo + partida.dificuldade.maximo) / 2;
      const metade = partida.secreto <= meio ? 'na metade inferior' : 'na metade superior';
      return responder(sock, msg, jid, [
        '💡 *PISTA EXTRA DESBLOQUEADA*',
        '',
        '• O número é *' + paridade + '*.',
        '• Ele está *' + metade + '* do intervalo.',
        '',
        'A pista não consome uma tentativa.',
      ].join('\n'));
    }

    const dificuldadeSolicitada = ALIASES_DIFICULDADE[acao];
    const inicioSolicitado = args.length === 0 || Boolean(dificuldadeSolicitada);

    if (inicioSolicitado) {
      if (partida) {
        renovar(partida);
        return responder(sock, msg, jid, [
          '🎮 *JÁ EXISTE UMA PARTIDA EM ANDAMENTO*',
          '',
          'Dificuldade: *' + partida.dificuldade.nome + '*',
          'Tentativas restantes: *' + partida.restantes + '*',
          'Use *' + prefixo + 'numero <número>* para jogar ou *' + prefixo + 'numero status* para consultar.',
        ].join('\n'));
      }

      const dificuldade = DIFICULDADES[dificuldadeSolicitada || 'normal'];
      const novaPartida = {
        secreto: escolherNumero(dificuldade),
        dificuldade,
        restantes: dificuldade.tentativas,
        palpites: [],
        palpitesUnicos: new Set(),
        jogadores: new Map(),
        dicaUsada: false,
        criadorJid: autor.jid,
        criadaEm: now(),
        expiraEm: now() + ttlMs,
      };

      if (partidas.size >= MAX_PARTIDAS) {
        const maisAntiga = [...partidas.entries()].sort((a, b) => a[1].expiraEm - b[1].expiraEm)[0];
        if (maisAntiga) partidas.delete(maisAntiga[0]);
      }
      partidas.set(jid, novaPartida);

      return responder(sock, msg, jid, [
        '🔢 *DESAFIO DO NÚMERO INICIADO*',
        '━━━━━━━━━━━━━━━━━━━━━━━━',
        '',
        '🎚️ Dificuldade: *' + dificuldade.nome + '*',
        '📏 Intervalo: *' + dificuldade.minimo + ' a ' + dificuldade.maximo + '*',
        '❤️ Tentativas: *' + dificuldade.tentativas + '*',
        '',
        '🎯 O número secreto já foi escolhido.',
        'Descubra-o antes que as tentativas acabem!',
        '',
        '➡️ Envie *' + prefixo + 'numero 42* para fazer seu palpite.',
        '💡 Use *' + prefixo + 'numero dica* para uma pista extra.',
        '📊 Use *' + prefixo + 'numero status* para ver a rodada.',
        '',
        jid.endsWith('@g.us')
          ? '👥 A partida é coletiva: todos no grupo podem palpitar.'
          : '🧠 Você tem uma partida individual nesta conversa.',
      ].join('\n'));
    }

    if (!partida) {
      return responder(sock, msg, jid, 'ℹ️ Não há uma partida ativa. Use ' + prefixo + 'numero para começar ou ' + prefixo + 'numero ajuda para ver as regras.');
    }

    if (!/^\d+$/u.test(args[0] || '')) {
      return responder(sock, msg, jid, '⚠️ Palpite inválido. Envie apenas um número de ' + partida.dificuldade.minimo + ' a ' + partida.dificuldade.maximo + ' usando ' + prefixo + 'numero 42.');
    }

    const palpite = Number(args[0]);
    if (!Number.isSafeInteger(palpite) || palpite < partida.dificuldade.minimo || palpite > partida.dificuldade.maximo) {
      return responder(sock, msg, jid, '⚠️ Escolha um número entre ' + partida.dificuldade.minimo + ' e ' + partida.dificuldade.maximo + '.');
    }

    renovar(partida);
    if (partida.palpitesUnicos.has(palpite)) {
      return responder(sock, msg, jid, '🔁 O número ' + palpite + ' já foi tentado. Escolha outro palpite.');
    }

    const jogador = partida.jogadores.get(autor.jid || autor.nome) || { nome: autor.nome, palpites: 0 };
    jogador.nome = autor.nome;
    jogador.palpites += 1;
    partida.jogadores.set(autor.jid || autor.nome, jogador);
    partida.palpitesUnicos.add(palpite);
    partida.palpites.push({ numero: palpite, nome: autor.nome, jid: autor.jid });

    if (palpite === partida.secreto) {
      partidas.delete(jid);
      const tentativasUsadas = partida.dificuldade.tentativas - partida.restantes;
      const mencao = autor.jid ? [autor.jid] : [];
      return responder(sock, msg, jid, [
        '🏆 *NÚMERO DESCOBERTO!*',
        '━━━━━━━━━━━━━━━━━━━━━━━━',
        '',
        '🎉 Parabéns, *' + autor.nome + '*! Você encontrou o número secreto: *' + partida.secreto + '*.',
        '🎯 O acerto veio após *' + (tentativasUsadas + 1) + ' tentativa(s)*.',
        '🎚️ Dificuldade: *' + partida.dificuldade.nome + '*',
        '',
        '👏 Uma nova rodada pode começar a qualquer momento!',
      ].join('\n'), mencao);
    }

    partida.restantes -= 1;
    if (partida.restantes <= 0) {
      partidas.delete(jid);
      return responder(sock, msg, jid, [
        '💥 *FIM DAS TENTATIVAS!*',
        '',
        'O último palpite foi *' + palpite + '*.',
        'O número secreto era *' + partida.secreto + '*.',
        '',
        'Não desanime: escolha outra dificuldade e tente novamente!',
      ].join('\n'));
    }

    const distancia = Math.abs(partida.secreto - palpite);
    const proximidade = distancia <= 2 ? '🔥 Muito quente! Você está quase lá.'
      : distancia <= 5 ? '🌡️ Quente! Está bem perto.'
        : distancia <= 12 ? '🙂 Morno. Continue procurando.'
          : '🥶 Frio! Ainda há uma boa distância.';
    const direcao = partida.secreto > palpite ? 'maior' : 'menor';

    return responder(sock, msg, jid, [
      '🎯 *PALPITE REGISTRADO*',
      '',
      'O número secreto é *' + direcao + '* que *' + palpite + '*.',
      proximidade,
      '',
      '❤️ Tentativas restantes: *' + partida.restantes + '/' + partida.dificuldade.tentativas + '*',
      '🧩 Números já tentados: *' + partida.palpites.length + '*',
      '',
      '➡️ Próximo palpite: ' + prefixo + 'numero <número>',
    ].join('\n'));
  }

  return {
    handleNumero,
    limpar: () => partidas.clear(),
    obterPartida: jid => partidas.get(jid) || null,
    quantidade: () => partidas.size,
  };
}

const numeroGame = criarGerenciadorNumero();

module.exports = {
  handleNumero: numeroGame.handleNumero,
  criarGerenciadorNumero,
  DIFICULDADES,
};
