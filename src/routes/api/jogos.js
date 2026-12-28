'use strict';

module.exports = function registrarJogos(router, {
  crypto,
  CarteiraGrupo,
  JogoRequest,
  getCarteira,
  alterarGold,
  formatarSaldo,
  rateLimit,
  ipKeyGenerator,
  criarRouterMinas,
  nomeGrupo,
  nomeGrupoFallback,
  resolverIdentidadesUsuario,
  auth,
}) {
  // ══════════════════════════════════════════════════════════════════════════════
  // ROTAS DO CASSINO (JWT de sessão)
  // ══════════════════════════════════════════════════════════════════════════════

  function parseInteiroJogo(valor) {
    if (typeof valor === 'number') return Number.isSafeInteger(valor) ? valor : null;
    if (typeof valor !== 'string' || !/^-?\d+$/.test(valor.trim())) return null;
    const numero = Number(valor.trim());
    return Number.isSafeInteger(numero) ? numero : null;
  }

  function idGrupoValidoJogo(idGrupo) {
    return typeof idGrupo === 'string'
      && idGrupo === idGrupo.trim()
      && idGrupo.length <= 128
      && /^\d+@g\.us$/.test(idGrupo);
  }

  function requestIdJogoValido(requestId) {
    return typeof requestId === 'string'
      && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId);
  }

  function mesmaRodadaSalva(registro, dados) {
    return registro.jogo === dados.jogo
      && registro.idGrupo === dados.idGrupo
      && Number(registro.aposta) === Number(dados.aposta)
      && (registro.escolha ?? null) === (dados.escolha ?? null);
  }

  async function resolverRequestExistente(registro, dados) {
    if (!mesmaRodadaSalva(registro, dados)) {
      return { resposta: true, status: 409, corpo: { error: 'Este identificador já está associado a outra aposta. Confira o saldo antes de continuar.' } };
    }

    let atual = registro;
    for (let tentativa = 0; tentativa < 15 && atual.status !== 'completed'; tentativa++) {
      await new Promise(resolve => setTimeout(resolve, 100));
      atual = await JogoRequest.findOne({ idWhatsApp: dados.idWhatsApp, requestId: dados.requestId }).lean();
      if (!atual) break;
    }

    if (atual?.status === 'completed') {
      return { resposta: true, status: atual.httpStatus || 200, corpo: atual.response || { error: 'A rodada foi concluída, mas não há um resultado salvo.' }, replay: true };
    }

    return { resposta: true, status: 409, corpo: { error: 'Esta rodada ainda está sendo processada. Tente novamente com os mesmos dados; a aposta não será debitada duas vezes.' } };
  }

  async function iniciarRequestJogo(dados) {
    if (!requestIdJogoValido(dados.requestId)) {
      return { resposta: true, status: 400, corpo: { error: 'requestId inválido ou ausente. Atualize a página do jogo e tente novamente.' } };
    }

    dados.requestId = dados.requestId.toLowerCase();
    dados.idWhatsApp = String(dados.idWhatsApp || '').toLowerCase();
    const query = { idWhatsApp: dados.idWhatsApp, requestId: dados.requestId };
    const existente = await JogoRequest.findOne(query).lean();
    if (existente) return resolverRequestExistente(existente, dados);

    try {
      const registro = await JogoRequest.create({ ...dados, status: 'pending' });
      return { resposta: false, registro };
    } catch (error) {
      if (error?.code !== 11000) throw error;
      const concorrente = await JogoRequest.findOne(query).lean();
      if (!concorrente) throw error;
      return resolverRequestExistente(concorrente, dados);
    }
  }

  async function concluirRequestJogo(dados, status, corpo) {
    await JogoRequest.updateOne(
      { idWhatsApp: String(dados.idWhatsApp || '').toLowerCase(), requestId: String(dados.requestId || '').toLowerCase(), status: 'pending' },
      { $set: { status: 'completed', httpStatus: status, response: corpo } },
    );
  }

  async function encontrarCarteiraJogo(idWhatsApp, idGrupo) {
    const jidsBusca = await resolverIdentidadesUsuario(idWhatsApp);
    if (!jidsBusca.length) return null;
    const carteiras = await CarteiraGrupo
      .find({ idWhatsApp: { $in: jidsBusca }, idGrupo })
      .sort({ gold: -1, xp: -1 })
      .lean();
    return carteiras[0] || null;
  }

  // Minas é uma modalidade exclusiva do site; usa autenticação e carteiras do Tico.
  router.use('/minas', criarRouterMinas({
    auth,
    idGrupoValido: idGrupoValidoJogo,
    parseInteiro: parseInteiroJogo,
    requestIdValido: requestIdJogoValido,
    encontrarCarteira: encontrarCarteiraJogo,
    getCarteira,
    alterarGold,
  }));

  const SLOTS_SIMBOLOS = [
    { emoji: '💎', nome: 'Diamante', peso: 2  },
    { emoji: '7️⃣',  nome: 'Sete',    peso: 5  },
    { emoji: '🔔', nome: 'Sino',    peso: 10 },
    { emoji: '🍇', nome: 'Uva',     peso: 15 },
    { emoji: '🍉', nome: 'Melancia',peso: 18 },
    { emoji: '🍋', nome: 'Limão',   peso: 22 },
    { emoji: '🍒', nome: 'Cereja',  peso: 28 },
  ];

  const SLOTS_POOL = SLOTS_SIMBOLOS.flatMap(s => Array(s.peso).fill(s.emoji));

  const SLOTS_MULTIPLICADORES = {
    '💎': { tres: 50, dois: 5   },
    '7️⃣':  { tres: 25, dois: 3   },
    '🔔': { tres: 15, dois: 2   },
    '🍇': { tres: 10, dois: 1.5 },
    '🍉': { tres: 8,  dois: 1.5 },
    '🍋': { tres: 6,  dois: 1.2 },
    '🍒': { tres: 4,  dois: 1.2 },
  };

  function sortearSlotBackend() {
    const pick = () => SLOTS_POOL[crypto.randomInt(SLOTS_POOL.length)];
    return [pick(), pick(), pick()];
  }

  function calcularResultadoSlot(r1, r2, r3) {
    if (r1 === r2 && r2 === r3) {
      const mult = SLOTS_MULTIPLICADORES[r1]?.tres ?? 4;
      const tipo = mult >= 25 ? 'jackpot_lendario' : mult >= 10 ? 'jackpot' : 'tres_iguais';
      return { mult, tipo };
    }
    if (r1 === r2 || r2 === r3 || r1 === r3) {
      const simbolo = r1 === r2 ? r1 : r3 === r2 ? r2 : r1;
      const mult    = SLOTS_MULTIPLICADORES[simbolo]?.dois ?? 1.2;
      return { mult, tipo: 'dois_iguais' };
    }
    return { mult: 0, tipo: 'derrota' };
  }

  // ─── Rate limit do cassino (10 giros/min por usuário) ─────────────────────────
  const CASSINO_MAX    = 10;
  const CASSINO_JANELA = 60 * 1000;

  const cassinoRateLimit = rateLimit({
    windowMs:     CASSINO_JANELA,
    max:          CASSINO_MAX,
    keyGenerator: (req) => req.user?.idWhatsApp || ipKeyGenerator(req.ip || '0.0.0.0'),
    handler: (req, res) => {
      return res.status(429).json({
        error: 'Muitos giros! Aguarde antes de tentar novamente.'
      });
    },
    skip: (req) => !req.user || process.env.NODE_ENV === 'test',
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // POST /api/cassino/slots
  // Body: { idGrupo, aposta }
  // ─────────────────────────────────────────────────────────────────────────────
  router.post('/cassino/slots', auth, cassinoRateLimit, async (req, res) => {
    let rodadaAtual = null;
    try {
      const idWhatsApp = req.user.idWhatsApp;
      const { idGrupo, aposta, requestId } = req.body || {};

      // Validações estritas: não aceitar decimais, lixo anexado nem IDs que não sejam grupos.
      if (!idGrupoValidoJogo(idGrupo))
        return res.status(400).json({ error: 'Grupo inválido.' });

      const valorAposta = parseInteiroJogo(aposta);
      if (valorAposta === null || valorAposta < 10)
        return res.status(400).json({ error: 'A aposta mínima é 10 e deve ser um número inteiro.' });

      if (valorAposta > 100_000)
        return res.status(400).json({ error: `Aposta máxima: ${formatarSaldo(100_000)}.` });

      const dadosRodada = { idWhatsApp, requestId, jogo: 'slots', idGrupo, aposta: valorAposta, escolha: null };
      const abertura = await iniciarRequestJogo(dadosRodada);
      if (abertura.resposta) return res.status(abertura.status).json(abertura.corpo);
      rodadaAtual = dadosRodada;

      // Confirma participação e resolve variações PN/LID antes de mexer no saldo.
      const carteiraEncontrada = await encontrarCarteiraJogo(idWhatsApp, idGrupo);
      if (!carteiraEncontrada) {
        const corpo = { error: 'Você não pertence a esse grupo.' };
        await concluirRequestJogo(rodadaAtual, 403, corpo);
        return res.status(403).json(corpo);
      }

      let idResolvido = carteiraEncontrada.idWhatsApp;
      const carteiraIntegrada = await getCarteira(idResolvido, idGrupo);
      if (carteiraIntegrada?.idWhatsApp) idResolvido = carteiraIntegrada.idWhatsApp;
      let carteiraDebitada;
      try {
        carteiraDebitada = await alterarGold(
          idResolvido,
          idGrupo,
          -valorAposta,
          'Slots (aposta)',
        );
      } catch (error) {
        if (error instanceof RangeError) {
          const corpo = { error: 'Saldo insuficiente.', saldo: carteiraIntegrada.gold };
          await concluirRequestJogo(rodadaAtual, 400, corpo);
          return res.status(400).json(corpo);
        }
        throw error;
      }

      // ── Sorteia resultado ─────────────────────────────────────────────────────
      const [r1, r2, r3]   = sortearSlotBackend();
      const { mult, tipo } = calcularResultadoSlot(r1, r2, r3);
      const premio         = Math.floor(valorAposta * mult);
      const lucroLiq       = premio - valorAposta;

      // ── Credita prêmio (se ganhou) ────────────────────────────────────────────
      let saldoFinal = carteiraDebitada.gold;

      if (premio > 0) {
        try {
          const carteiraAtualizada = await alterarGold(
            idResolvido,
            idGrupo,
            premio,
            `Slots (${mult}x)`,
          );
          saldoFinal = carteiraAtualizada.gold;
        } catch (error) {
          try {
            await alterarGold(idResolvido, idGrupo, valorAposta, 'Estorno de aposta: prêmio indisponível');
          } catch (refundError) {
            console.error('[API] Estorno crítico de Slots falhou:', refundError);
          }
          throw error;
        }
      }

      const resultado = {
        resultado: [r1, r2, r3],
        tipo,
        mult,
        premio,
        lucroLiq,
        aposta: valorAposta,
        saldoFinal,
      };
      await concluirRequestJogo(rodadaAtual, 200, resultado);
      return res.json(resultado);

    } catch (err) {
      if (rodadaAtual) {
        try { await concluirRequestJogo(rodadaAtual, 500, { error: 'Erro interno.' }); }
        catch (persistErr) { console.error('[API] Não foi possível salvar estado da rodada Slots:', persistErr.message); }
      }
      console.error('[API] POST /cassino/slots:', err);
      return res.status(500).json({ error: 'Erro interno.' });
    }
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // POST /api/cassino/cara-ou-coroa
  // Body: { idGrupo, escolha (0 = Cara, 1 = Coroa), aposta, requestId }
  // Aposta debitada; em caso de vitória, paga 2x (lucro líquido de 1x).
  // ─────────────────────────────────────────────────────────────────────────────
  router.post('/cassino/cara-ou-coroa', auth, cassinoRateLimit, async (req, res) => {
    let rodadaAtual = null;
    try {
      const idWhatsApp = req.user.idWhatsApp;
      const { idGrupo, escolha, aposta, requestId } = req.body || {};

      if (!idGrupoValidoJogo(idGrupo)) {
        return res.status(400).json({ error: 'Grupo inválido.' });
      }

      const escolhaIdx = parseInteiroJogo(escolha);
      if (escolhaIdx === null || ![0, 1].includes(escolhaIdx)) {
        return res.status(400).json({ error: 'Escolha inválida. Use Cara ou Coroa.' });
      }

      const valorAposta = parseInteiroJogo(aposta);
      if (valorAposta === null || valorAposta < 10) {
        return res.status(400).json({ error: 'A aposta mínima é 10 e deve ser um número inteiro.' });
      }
      if (valorAposta > 100_000) {
        return res.status(400).json({ error: `Aposta máxima: ${formatarSaldo(100_000)}.` });
      }

      const dadosRodada = {
        idWhatsApp, requestId, jogo: 'coinflip', idGrupo,
        aposta: valorAposta, escolha: escolhaIdx,
      };
      const abertura = await iniciarRequestJogo(dadosRodada);
      if (abertura.resposta) return res.status(abertura.status).json(abertura.corpo);
      rodadaAtual = dadosRodada;

      const carteiraEncontrada = await encontrarCarteiraJogo(idWhatsApp, idGrupo);
      if (!carteiraEncontrada) {
        const corpo = { error: 'Você não pertence a esse grupo.' };
        await concluirRequestJogo(rodadaAtual, 403, corpo);
        return res.status(403).json(corpo);
      }

      let idResolvido = carteiraEncontrada.idWhatsApp;
      const carteiraIntegrada = await getCarteira(idResolvido, idGrupo);
      if (carteiraIntegrada?.idWhatsApp) idResolvido = carteiraIntegrada.idWhatsApp;

      let carteiraDebitada;
      try {
        carteiraDebitada = await alterarGold(
          idResolvido,
          idGrupo,
          -valorAposta,
          'Cara ou Coroa (aposta)',
        );
      } catch (error) {
        if (error instanceof RangeError) {
          const corpo = { error: 'Saldo insuficiente.', saldo: carteiraIntegrada.gold };
          await concluirRequestJogo(rodadaAtual, 400, corpo);
          return res.status(400).json(corpo);
        }
        throw error;
      }

      const resultadoIdx = crypto.randomInt(2);
      const ganhou = resultadoIdx === escolhaIdx;
      const premio = ganhou ? valorAposta * 2 : 0;
      let saldoFinal = Number(carteiraDebitada.gold) || 0;

      if (premio > 0) {
        try {
          const carteiraAtualizada = await alterarGold(
            idResolvido,
            idGrupo,
            premio,
            'Cara ou Coroa (vitória 2x)',
          );
          saldoFinal = Number(carteiraAtualizada.gold) || 0;
        } catch (error) {
          try {
            await alterarGold(idResolvido, idGrupo, valorAposta, 'Estorno de aposta: Cara ou Coroa');
          } catch (refundError) {
            console.error('[API] Estorno crítico de Cara ou Coroa falhou:', refundError);
          }
          throw error;
        }
      }

      const resultado = {
        escolhaIdx,
        resultadoIdx,
        escolha: escolhaIdx === 0 ? 'cara' : 'coroa',
        resultado: resultadoIdx === 0 ? 'cara' : 'coroa',
        ganhou,
        aposta: valorAposta,
        premio,
        lucroLiq: ganhou ? valorAposta : -valorAposta,
        saldoFinal,
      };
      await concluirRequestJogo(rodadaAtual, 200, resultado);
      return res.json(resultado);
    } catch (err) {
      if (rodadaAtual) {
        try { await concluirRequestJogo(rodadaAtual, 500, { error: 'Erro interno.' }); }
        catch (persistErr) { console.error('[API] Não foi possível salvar estado da rodada Cara ou Coroa:', persistErr.message); }
      }
      console.error('[API] POST /cassino/cara-ou-coroa:', err);
      return res.status(500).json({ error: 'Erro interno.' });
    }
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // GET /api/user/grupos/:idWhatsApp
  // Retorna os grupos de um usuário com nome e gold (requer JWT).
  // ─────────────────────────────────────────────────────────────────────────────
  router.get('/user/grupos/:idWhatsApp', auth, async (req, res) => {
    try {
      const idSolicitado = decodeURIComponent(req.params.idWhatsApp || '').trim().toLowerCase();
      const idWhatsApp = String(req.user.idWhatsApp || '').trim().toLowerCase();
      if (!idWhatsApp || idSolicitado !== idWhatsApp) {
        return res.status(403).json({ error: 'Você só pode consultar os grupos da sua própria conta.' });
      }

      const carteiras = await CarteiraGrupo
        .find({ idWhatsApp, $or: [{ xp: { $gt: 0 } }, { mensagens: { $gt: 0 } }] })
        .sort({ xp: -1 })
        .lean();

      if (!carteiras.length)
        return res.json({ grupos: [] });

      const jids = carteiras.map(c => c.idGrupo);
      const nomesMap = {};
      if (jids.length) {
        const docs = await CarteiraGrupo.aggregate([
          { $match: { idGrupo: { $in: jids } } },
          { $group: {
            _id:        '$idGrupo',
            nomeCustom: { $max: '$nomeCustom' },
            nomeGrupo:  { $max: '$nomeGrupo' },
          }},
        ]);
        for (const d of docs) nomesMap[d._id] = nomeGrupo(d, d._id);
      }

      const grupos = carteiras.map(c => ({
        jid:      c.idGrupo,
        nome:     nomesMap[c.idGrupo] || nomeGrupoFallback(c.idGrupo),
        gold:     c.gold     ?? 0,
        xp:       c.xp       ?? 0,
        level:    c.level    ?? 1,
        mensagens: c.mensagens ?? 0,
      }));

      return res.json({ grupos });
    } catch (err) {
      console.error('[API] GET /user/grupos/:idWhatsApp:', err);
      return res.status(500).json({ error: 'Erro interno.' });
    }
  });

  // ══════════════════════════════════════════════════════════════════════════════
  // ROTAS DA CORRIDA (JWT de sessão)
  // ══════════════════════════════════════════════════════════════════════════════

  // Odds calculadas para ~90% de retorno teórico: probabilidade = velocidade / 37.
  // O arredondamento para duas casas e Math.floor do prêmio tornam o retorno real ligeiramente menor.
  const CORRIDA_BICHOS_API = [
    { nome: '🐎 Cavalo',    emoji: '🐎', odds: 3.70, velocidade: 9 },
    { nome: '🐅 Tigre',     emoji: '🐅', odds: 4.16, velocidade: 8 },
    { nome: '🦊 Raposa',    emoji: '🦊', odds: 4.76, velocidade: 7 },
    { nome: '🐕 Cachorro',  emoji: '🐕', odds: 5.55, velocidade: 6 },
    { nome: '🐗 Javali',    emoji: '🐗', odds: 6.66, velocidade: 5 },
    { nome: '🐢 Tartaruga', emoji: '🐢', odds: 16.65, velocidade: 2 },
  ];

  const CORRIDA_RATE_MAX    = 10;
  const CORRIDA_RATE_JANELA = 60 * 1000;

  const corridaRateLimit = rateLimit({
    windowMs:     CORRIDA_RATE_JANELA,
    max:          CORRIDA_RATE_MAX,
    keyGenerator: (req) => req.user?.idWhatsApp || ipKeyGenerator(req.ip || '0.0.0.0'),
    handler: (req, res) => {
      return res.status(429).json({ error: 'Muitas apostas! Aguarde antes de tentar novamente.' });
    },
    skip: (req) => !req.user,
  });

  function sortearVencedorApi() {
    const pool = CORRIDA_BICHOS_API.flatMap((b, i) => Array(b.velocidade).fill(i));
    return pool[crypto.randomInt(pool.length)];
  }

  // POST /api/corrida/apostar
  // Body: { idGrupo, escolha (0-5), aposta }
  router.post('/corrida/apostar', auth, corridaRateLimit, async (req, res) => {
    let rodadaAtual = null;
    try {
      const idWhatsApp = req.user.idWhatsApp;
      const { idGrupo, escolha, aposta, requestId } = req.body || {};

      if (!idGrupoValidoJogo(idGrupo))
        return res.status(400).json({ error: 'Grupo inválido.' });

      const escolhaIdx = parseInteiroJogo(escolha);
      if (escolhaIdx === null || escolhaIdx < 0 || escolhaIdx >= CORRIDA_BICHOS_API.length)
        return res.status(400).json({ error: 'Escolha inválida.' });

      const valorAposta = parseInteiroJogo(aposta);
      if (valorAposta === null || valorAposta < 10)
        return res.status(400).json({ error: 'A aposta mínima é 10 e deve ser um número inteiro.' });

      if (valorAposta > 100_000)
        return res.status(400).json({ error: `Aposta máxima: ${formatarSaldo(100_000)}.` });

      const dadosRodada = { idWhatsApp, requestId, jogo: 'corrida', idGrupo, aposta: valorAposta, escolha: escolhaIdx };
      const abertura = await iniciarRequestJogo(dadosRodada);
      if (abertura.resposta) return res.status(abertura.status).json(abertura.corpo);
      rodadaAtual = dadosRodada;

      const carteiraEncontrada = await encontrarCarteiraJogo(idWhatsApp, idGrupo);
      if (!carteiraEncontrada) {
        const corpo = { error: 'Você não pertence a esse grupo.' };
        await concluirRequestJogo(rodadaAtual, 403, corpo);
        return res.status(403).json(corpo);
      }

      let idResolvido = carteiraEncontrada.idWhatsApp;
      const carteiraIntegrada = await getCarteira(idResolvido, idGrupo);
      if (carteiraIntegrada?.idWhatsApp) idResolvido = carteiraIntegrada.idWhatsApp;
      let carteiraDebitada;
      try {
        carteiraDebitada = await alterarGold(
          idResolvido,
          idGrupo,
          -valorAposta,
          `Corrida (${CORRIDA_BICHOS_API[escolhaIdx].nome})`,
        );
      } catch (error) {
        if (error instanceof RangeError) {
          const corpo = { error: 'Saldo insuficiente.', saldo: carteiraIntegrada.gold };
          await concluirRequestJogo(rodadaAtual, 400, corpo);
          return res.status(400).json(corpo);
        }
        throw error;
      }

      const vencedorIdx = sortearVencedorApi();
      const ganhou      = escolhaIdx === vencedorIdx;
      const bicho       = CORRIDA_BICHOS_API[escolhaIdx];
      const premio      = ganhou ? Math.floor(valorAposta * bicho.odds) : 0;
      const lucroLiq    = premio - valorAposta;

      let saldoFinal = carteiraDebitada.gold;

      if (premio > 0) {
        try {
          const carteiraAtualizada = await alterarGold(
            idResolvido,
            idGrupo,
            premio,
            `Corrida (${bicho.odds}x)`,
          );
          saldoFinal = carteiraAtualizada.gold;
        } catch (error) {
          try {
            await alterarGold(idResolvido, idGrupo, valorAposta, 'Estorno de aposta: prêmio indisponível');
          } catch (refundError) {
            console.error('[API] Estorno crítico de Corrida falhou:', refundError);
          }
          throw error;
        }
      }

      const resultado = {
        vencedorIdx,
        escolhaIdx,
        bichos: CORRIDA_BICHOS_API.map(b => ({ nome: b.nome, emoji: b.emoji, odds: b.odds })),
        ganhou,
        premio,
        lucroLiq,
        aposta: valorAposta,
        saldoFinal,
      };
      await concluirRequestJogo(rodadaAtual, 200, resultado);
      return res.json(resultado);

    } catch (err) {
      if (rodadaAtual) {
        try { await concluirRequestJogo(rodadaAtual, 500, { error: 'Erro interno.' }); }
        catch (persistErr) { console.error('[API] Não foi possível salvar estado da rodada Corrida:', persistErr.message); }
      }
      console.error('[API] POST /corrida/apostar:', err);
      return res.status(500).json({ error: 'Erro interno.' });
    }
  });

  // GET /api/games/request/:requestId
  // Confere o estado de uma rodada do próprio usuário após falha de conexão/servidor.
  router.get('/games/request/:requestId', auth, async (req, res) => {
    try {
      const requestId = String(req.params.requestId || '').toLowerCase();
      if (!requestIdJogoValido(requestId)) {
        return res.status(400).json({ error: 'Identificador de rodada inválido.' });
      }

      const registro = await JogoRequest.findOne({
        idWhatsApp: String(req.user.idWhatsApp || '').toLowerCase(),
        requestId,
      }).lean();
      if (!registro) return res.status(404).json({ error: 'Nenhuma rodada registrada com este identificador.' });

      return res.json({
        requestId: registro.requestId,
        jogo: registro.jogo,
        idGrupo: registro.idGrupo,
        status: registro.status,
        httpStatus: registro.httpStatus,
        response: registro.status === 'completed' ? registro.response : null,
      });
    } catch (err) {
      console.error('[API] GET /games/request/:requestId:', err);
      return res.status(500).json({ error: 'Não foi possível conferir o estado da rodada.' });
    }
  });

  // GET /api/games/wallet/:idGrupo
  // Retorna o saldo atual usando a mesma resolução PN/LID usada no processamento de apostas.
  router.get('/games/wallet/:idGrupo', auth, async (req, res) => {
    try {
      const idGrupo = decodeURIComponent(req.params.idGrupo || '');
      if (!idGrupoValidoJogo(idGrupo)) {
        return res.status(400).json({ error: 'Grupo inválido.' });
      }

      const carteiraEncontrada = await encontrarCarteiraJogo(req.user.idWhatsApp, idGrupo);
      if (!carteiraEncontrada) {
        return res.status(403).json({ error: 'Você não pertence a esse grupo.' });
      }

      const carteira = await getCarteira(carteiraEncontrada.idWhatsApp, idGrupo);
      return res.json({ idGrupo, gold: Number(carteira?.gold) || 0 });
    } catch (err) {
      console.error('[API] GET /games/wallet/:idGrupo:', err);
      return res.status(500).json({ error: 'Não foi possível atualizar o saldo do jogo.' });
    }
  });

  // GET /api/corrida/bichos
  router.get('/corrida/bichos', (req, res) => {
    return res.json({
      bichos: CORRIDA_BICHOS_API.map((b, i) => ({
        idx: i, nome: b.nome, emoji: b.emoji, odds: b.odds, velocidade: b.velocidade,
      }))
    });
  });
};
