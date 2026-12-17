'use strict';

const path   = require('path');
const Filho  = require(path.join(__dirname, '..', '..', 'models', 'Filho'));
const Usuario= require(path.join(__dirname, '..', '..', 'models', 'Usuario'));
const CarteiraGrupo = require(path.join(__dirname, '..', '..', 'models', 'CarteiraGrupo'));
const Relacionamento = require(path.join(__dirname, '..', '..', 'models', 'Relacionamento'));
const AdocaoSolicitacao = require(path.join(__dirname, '..', '..', 'models', 'AdocaoSolicitacao'));
const { resolverJidCarteira, formatarSaldo, alterarGold } = require(path.join(__dirname, '..', '..', 'utils', 'carteira'));
const { bloqueadoPorVinculo } = require(path.join(__dirname, '..', '..', 'utils', 'carteira', 'vinculo'));
const republicaEconomia = require('../republica/economia');
const republicaSocial = require('../republica/social');
const {
  getParticipantJids,
  getAlternateSenderJids,
  resolvePhoneAndJid,
} = require('../../utils/identity');
const { normalizarJidUsuario } = require('../../utils/identity');
const { enviarMensagemTico } = require('./tico-ui');

// ─── CONFIG ──────────────────────────────────────────────────────────────────
const CHANCE_FILHO       = 0.40;  // 40% de chance
const MAX_FILHOS         = 3;
const DIAS_POR_ANO       = 7;     // 7 dias reais = 1 ano
const COOLDOWN_CUIDAR    = 20 * 60 * 60 * 1000; // 20h
const COOLDOWN_TENTAR = 20 * 60 * 1000; // 20 minutos
const CUSTO_REMEDIO      = 300;   // gold
const RENOMEAR_MAX_LEN   = 20;    // tamanho máximo do nome do filho
const PRAZO_ADOCAO_MS = 15 * 60 * 1000;

const PERSONALIDADES = [
  'curioso 🔍', 'agitado ⚡', 'tímido 🌸', 'corajoso 🦁',
  'preguiçoso 😴', 'esperto 🧠', 'carinhoso 💕', 'teimoso 😤',
];

const NOMES_MENINO = [
  'Miguel', 'Arthur', 'Heitor', 'Davi', 'Gabriel',
  'Pedro', 'Lucas', 'Matheus', 'Rafael', 'Enzo',
  'Bernardo', 'Théo', 'Gael', 'Noah', 'Samuel',
  'Benício', 'Joaquim', 'Anthony', 'Ravi', 'Lorenzo',
  'Vicente', 'Henrique', 'Bryan', 'Daniel', 'Caio',
  'Nicolas', 'Felipe', 'Thiago', 'Eduardo', 'Vinícius',
];

const NOMES_MENINA = [
  'Alice', 'Sofia', 'Isabella', 'Valentina', 'Júlia',
  'Laura', 'Manuela', 'Luiza', 'Heloísa', 'Lívia',
  'Helena', 'Maria Alice', 'Maite', 'Cecília', 'Eloá',
  'Lorena', 'Beatriz', 'Maria Clara', 'Mariana', 'Antonella',
  'Liz', 'Isadora', 'Yasmin', 'Clara', 'Esther',
  'Giovanna', 'Melissa', 'Gabriela', 'Rafaela', 'Letícia',
];

// ─── HELPERS ─────────────────────────────────────────────────────────────────

function normalizarListaJids(valores) {
  const lista = Array.isArray(valores) ? valores : [valores];
  return [...new Set(lista
    .map(valor => normalizarJidUsuario(typeof valor === 'string' ? valor.trim() : null))
    .filter(Boolean))];
}

function identidadesSeSobrepoem(identidadesA, identidadesB) {
  const conjunto = new Set(normalizarListaJids(identidadesA));
  return normalizarListaJids(identidadesB).some(id => conjunto.has(id));
}

function avaliarParticipacaoPedidoAdocao(solicitanteIds, convidadoIds, usuarioIds, parceiroIds) {
  const solicitanteEhUsuario = identidadesSeSobrepoem(solicitanteIds, usuarioIds);
  const solicitanteEhParceiro = identidadesSeSobrepoem(solicitanteIds, parceiroIds);
  const convidadoEhUsuario = identidadesSeSobrepoem(convidadoIds, usuarioIds);
  const convidadoEhParceiro = identidadesSeSobrepoem(convidadoIds, parceiroIds);

  return {
    pertenceAoCasal:
      (solicitanteEhUsuario && convidadoEhParceiro) ||
      (solicitanteEhParceiro && convidadoEhUsuario),
    usuarioEhSolicitante: solicitanteEhUsuario && convidadoEhParceiro,
    usuarioEhConvidado: convidadoEhUsuario && solicitanteEhParceiro,
  };
}

function obterPrefixoComando(msg) {
  let atual = msg?.message;

  for (let profundidade = 0; profundidade < 8 && atual && typeof atual === 'object'; profundidade++) {
    const textos = [
      atual.conversation,
      atual.extendedTextMessage?.text,
      atual.imageMessage?.caption,
      atual.videoMessage?.caption,
      atual.documentMessage?.caption,
      atual.documentWithCaptionMessage?.message?.documentMessage?.caption,
    ];
    for (const texto of textos) {
      const prefixo = typeof texto === 'string' ? texto.trim().match(/^([!.,/#])/)?.[1] : null;
      if (prefixo) return prefixo;
    }

    const envelope = atual.ephemeralMessage ||
      atual.viewOnceMessage ||
      atual.viewOnceMessageV2 ||
      atual.viewOnceMessageV2Extension ||
      atual.documentWithCaptionMessage;
    atual = envelope?.message;
  }

  return '!';
}

function comandoDoGrupo(msg, nome, argumentos = '') {
  return obterPrefixoComando(msg) + nome + (argumentos ? ' ' + argumentos : '');
}

async function resolverIdentidadesJid(valores, sock) {
  const iniciais = normalizarListaJids(valores);
  const resultado = [...iniciais];
  const vistos = new Set(resultado);

  for (const jid of iniciais) {
    const info = await resolvePhoneAndJid(jid, sock).catch(() => null);
    for (const alias of [info?.resolvedJid, info?.pnJid, info?.lidJid]) {
      const normalizado = normalizarJidUsuario(alias);
      if (normalizado && !vistos.has(normalizado)) {
        vistos.add(normalizado);
        resultado.push(normalizado);
      }
    }
  }
  return resultado;
}

async function resolverIdentidadesRemetente(msg, sock) {
  const jidPrincipal = msg?.key?.participant || msg?.key?.remoteJid;
  return resolverIdentidadesJid(
    [jidPrincipal, ...getAlternateSenderJids(msg)],
    sock
  );
}

async function buscarUsuariosPorIdentidades(identidades) {
  // Todos os chamadores entregam aliases já resolvidos; não repetir consultas PN/LID.
  const ids = normalizarListaJids(identidades);
  const usuarios = [];
  const vistos = new Set();
  for (const id of ids) {
    const usuario = await Usuario.findOne({ idWhatsApp: id }).lean();
    if (!usuario) continue;
    const chave = String(usuario._id || usuario.idWhatsApp);
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    usuarios.push(usuario);
  }
  return { usuarios, identidades: ids };
}

async function buscarCasalPorIdentidades(identidades, sock, idGrupo = null) {
  const identidadesEntrada = await resolverIdentidadesJid(identidades, sock);
  const { usuarios } = await buscarUsuariosPorIdentidades(identidadesEntrada);

  for (const usuario of usuarios) {
    if (!usuario?.casadoCom) continue;
    if (idGrupo && usuario.casadoGrupo && usuario.casadoGrupo !== idGrupo) continue;

    const usuarioIds = await resolverIdentidadesJid(
      [usuario.idWhatsApp, ...identidadesEntrada],
      sock
    );
    const identidadesParceiro = await resolverIdentidadesJid([usuario.casadoCom], sock);
    const { usuarios: parceiros } = await buscarUsuariosPorIdentidades(identidadesParceiro);

    for (const parceiro of parceiros) {
      if (!parceiro?.casadoCom) continue;
      if (idGrupo && parceiro.casadoGrupo && parceiro.casadoGrupo !== idGrupo) continue;

      const parceiroIds = await resolverIdentidadesJid(
        [parceiro.idWhatsApp, ...identidadesParceiro],
        sock
      );
      if (identidadesSeSobrepoem(usuarioIds, parceiroIds)) continue;

      const retornoParceiro = await resolverIdentidadesJid([parceiro.casadoCom], sock);
      if (!identidadesSeSobrepoem(usuarioIds, retornoParceiro)) continue;

      return { usuario, parceiro, usuarioIds, parceiroIds };
    }
  }

  return null;
}

function filtroFilhos(jid, usuarioIds, parceiroIds) {
  const idsA = normalizarListaJids(usuarioIds);
  const idsB = normalizarListaJids(parceiroIds);
  if (!idsA.length || !idsB.length) return { idGrupo: jid, _id: null };
  return {
    idGrupo: jid,
    $or: [
      { jidA: { $in: idsA }, jidB: { $in: idsB } },
      { jidA: { $in: idsB }, jidB: { $in: idsA } },
    ],
  };
}

function filtroFilhosPorPai(jid, usuarioIds) {
  const ids = normalizarListaJids(usuarioIds);
  if (!ids.length) return { idGrupo: jid, _id: null };
  return {
    idGrupo: jid,
    $or: [
      { jidA: { $in: ids } },
      { jidB: { $in: ids } },
    ],
  };
}

function calcularIdade(nascidoEm) {
  const diasVividos = (Date.now() - new Date(nascidoEm).getTime()) / (1000 * 60 * 60 * 24);
  return Math.floor(diasVividos / DIAS_POR_ANO);
}

function formatarIdade(nascidoEm) {
  const idade = calcularIdade(nascidoEm);
  if (idade <= 0) return 'menos de 1 ano';
  return idade === 1 ? '1 ano' : idade + ' anos';
}

function statusBar(valor, tamanho = 8) {
  const v = Math.max(0, Math.min(100, valor));
  const preenchido = Math.round((v / 100) * tamanho);
  const vazio = tamanho - preenchido;
  return `[${'█'.repeat(preenchido)}${'░'.repeat(vazio)}] ${v}%`;
}

function formatarTempo(ms) {
  const horas = Math.floor(ms / 3_600_000);
  const min   = Math.floor((ms % 3_600_000) / 60_000);
  const seg   = Math.floor((ms % 60_000) / 1000);
  if (horas > 0) return `${horas}h ${min}min`;
  if (min > 0)   return `${min}min ${seg}s`;
  return `${seg}s`;
}

async function buscarUsuarioComParceiro(userId, sock, msg, idGrupo) {
  const casal = await buscarCasalPorIdentidades(
    [userId, ...getAlternateSenderJids(msg)],
    sock,
    idGrupo
  );
  if (!casal) return null;
  return {
    usuario: casal.usuario,
    parceiro: casal.parceiro.idWhatsApp,
    usuarioIds: casal.usuarioIds,
    parceiroIds: casal.parceiroIds,
  };
}

// Os filtros aceitam PN/LID equivalentes para não perder filhos quando
// o WhatsApp alterna o identificador do mesmo participante.

// Retorna true se jidA e jidB do filho estão atualmente casados/namorando
// um com o outro — ou seja, o casal reconciliou. Nesse caso a guarda
// compartilhada é desativada e qualquer um dos pais pode cuidar.
async function estaoJuntos(filho, sock) {
  if (!filho.jidA || !filho.jidB) return false;

  const idsA = await resolverIdentidadesJid([filho.jidA], sock);
  const idsB = await resolverIdentidadesJid([filho.jidB], sock);
  const casalA = await buscarCasalPorIdentidades(idsA, sock, filho.idGrupo);
  if (casalA && identidadesSeSobrepoem(casalA.parceiroIds, idsB)) return true;

  const casalB = await buscarCasalPorIdentidades(idsB, sock, filho.idGrupo);
  return !!(casalB && identidadesSeSobrepoem(casalB.parceiroIds, idsA));
}

// Troca a guarda do filho 1x por dia, apenas enquanto o casal está separado.
// Se reconciliarem, a guarda fica "livre" (null) e ambos podem cuidar.
async function atualizarGuarda(filho, sock) {
  const juntos = await estaoJuntos(filho, sock);

  if (juntos) {
    // Casal reconciliou: guarda compartilhada desativada
    if (filho.guardaAtual !== null) {
      filho.guardaAtual = null;
      await filho.save();
    }
    return null; // null = guarda livre, qualquer um dos pais cuida
  }

  // Separados: garante que a guarda esteja definida e troca 1x/dia
  if (!filho.guardaAtual) {
    filho.guardaAtual = filho.jidA;
    filho.ultimaTroca = new Date();
    await filho.save();
    return filho.guardaAtual;
  }

  const diasDesdeUltimaTroca = (Date.now() - new Date(filho.ultimaTroca).getTime()) / (1000 * 60 * 60 * 24);
  if (diasDesdeUltimaTroca >= 1) {
    filho.guardaAtual = filho.guardaAtual === filho.jidA ? filho.jidB : filho.jidA;
    filho.ultimaTroca = new Date();
    await filho.save();
  }
  return filho.guardaAtual;
}

// ─── !tentarfilho ─────────────────────────────────────────────────────────────
// Só faz sentido com relacionamento ativo — continua exigindo casadoCom.

async function handleTentarFilho(sock, msg, jid) {
  const userId = msg.key.participant || msg.key.remoteJid;

  try {
    const info = await buscarUsuarioComParceiro(userId, sock, msg, jid);
    if (!info) {
      return enviarMensagemTico(sock, jid, {
        text: '❌ *RELACIONAMENTO NECESSÁRIO*\n\nPara ter um filho biológico, você e seu parceiro precisam ter um relacionamento ativo registrado neste grupo.',
      }, { quoted: msg });
    }

    const { usuario, parceiro, usuarioIds, parceiroIds } = info;
    const usuarioId = normalizarJidUsuario(usuario.idWhatsApp) || userId;

    // ── Cooldown de 20 minutos ──
    if (usuario.ultimaTentativaFilho) {
      const restante = COOLDOWN_TENTAR - (Date.now() - new Date(usuario.ultimaTentativaFilho).getTime());
      if (restante > 0) {
        return enviarMensagemTico(sock, jid, {
          text: `⏳ *AGUARDE UM POUCO*\n\nVocê poderá tentar novamente em *${formatarTempo(restante)}*.`,
        }, { quoted: msg });
      }
    }

    // ── Verifica limite de filhos (apenas com o parceiro atual) ──
    const totalFilhos = await Filho.countDocuments(filtroFilhos(jid, usuarioIds, parceiroIds));
    if (totalFilhos >= MAX_FILHOS) {
      return enviarMensagemTico(sock, jid, {
        text: `⚠️ *LIMITE DA FAMÍLIA*\n\nVocês já possuem o máximo de *${MAX_FILHOS} filhos por casal*.`,
      }, { quoted: msg });
    }

    // Reserva o cooldown atomicamente para impedir duas tentativas simultâneas.
    const agoraTentativa = new Date();
    const inicioCooldown = new Date(agoraTentativa.getTime() - COOLDOWN_TENTAR);
    const tentativaReservada = await Usuario.findOneAndUpdate(
      {
        idWhatsApp: usuarioId,
        $or: [
          { ultimaTentativaFilho: null },
          { ultimaTentativaFilho: { $lte: inicioCooldown } },
        ],
      },
      { $set: { ultimaTentativaFilho: agoraTentativa } },
      { returnDocument: 'after' }
    ).lean();

    if (!tentativaReservada) {
      const usuarioAtual = await Usuario.findOne({ idWhatsApp: usuarioId })
        .select('ultimaTentativaFilho')
        .lean();
      const ultimaTentativa = new Date(usuarioAtual?.ultimaTentativaFilho || 0).getTime();
      const restante = COOLDOWN_TENTAR - (Date.now() - ultimaTentativa);
      if (restante > 0) {
        return enviarMensagemTico(sock, jid, {
          text: `⏳ *AGUARDE UM POUCO*\n\nVocê poderá tentar novamente em *${formatarTempo(restante)}*.`,
        }, { quoted: msg });
      }
      throw new Error('Não foi possível reservar o cooldown da tentativa.');
    }

    // ── Sorteio ──
    if (Math.random() > CHANCE_FILHO) {
      const tentativas = [
        '😔 *DESSA VEZ NÃO DEU CERTO*\n\nA tentativa não resultou em um filho.\n\nVocês poderão tentar novamente em *20 minutos*.',
        '🍀 *QUASE LÁ!*\n\nA sorte não sorriu desta vez.\n\nNão desistam: uma nova tentativa estará disponível em *20 minutos*!',
        '💔 *NÃO FOI DESTA VEZ*\n\nA tentativa terminou sem sucesso.\n\nVocês poderão tentar novamente em *20 minutos*.',
      ];
      return enviarMensagemTico(sock, jid, {
        text: tentativas[Math.floor(Math.random() * tentativas.length)],
      }, { quoted: msg });
    }

    // ── Nasce o filho ──
    const sexo          = Math.random() < 0.5 ? 'menino' : 'menina';
    const nomes         = sexo === 'menino' ? NOMES_MENINO : NOMES_MENINA;
    const nome          = nomes[Math.floor(Math.random() * nomes.length)];
    const personalidade = PERSONALIDADES[Math.floor(Math.random() * PERSONALIDADES.length)];
    const emoji         = sexo === 'menino' ? '👦' : '👧';

    const filhoCriado = await Filho.create({
      jidA: usuarioId,
      jidB: parceiro,
      idGrupo: jid,
      nome,
      sexo,
      personalidade,
      felicidade: 100,
      fome:       100,
      sono:       100,
      alegria:    100,
      doente:     false,
      guardaAtual: null,
      ultimaTroca: new Date(),
      nascidoEm:   new Date(),
    });

    let avisoLicencas = '';
    if (await republicaEconomia.modoAtivo(jid)) {
      const licencas = await republicaSocial.registrarLicencasNascimento(jid, usuarioId, parceiro, filhoCriado);
      if (licencas.length) {
        avisoLicencas = `\n\n👶 *LICENÇAS PARENTAIS:* ${licencas.length} responsável(is) empregado(s) recebeu(ram) 2 dias de licença parental. Os pagamentos salariais são calculados pelo Fundo de Licença Parental.`;
        for (const licenca of licencas) {
          await enviarMensagemTico(sock, licenca.usuarioId, {
            text: '👶 *LICENÇA ' + String(licenca.tipo || 'PARENTAL').toUpperCase() + ' ATIVADA*\n\n' +
              'Você recebeu 2 dias de licença parental no emprego do Tico.\n' +
              'Remuneração diária prevista: *' + Math.floor(licenca.salarioDiario || 0).toLocaleString('pt-BR') + ' Pratas*.\n' +
              'O Fundo de Licença Parental realiza até dois pagamentos diários conforme o salário apurado. Seu emprego fica protegido durante as 48 horas.',
          }).catch(() => {});
        }
      }
    }

    return enviarMensagemTico(sock, jid, {
      text:
        `🎉 *BEBÊ NASCEU!* 🎉\n\n` +
        `${emoji} *${nome}*\n` +
        `🧬 Sexo: *${sexo}*\n` +
        `✨ Personalidade: *${personalidade}*\n` +
        `🎂 Idade: *recém-nascido(a)*\n\n` +
        `📊 *ATRIBUTOS INICIAIS*\n` +
        `😊 Felicidade: ${statusBar(100)}\n` +
        `🍽️ Fome: ${statusBar(100)}\n` +
        `😴 Sono: ${statusBar(100)}\n` +
        `🎈 Alegria: ${statusBar(100)}\n\n` +
        `💡 Para cuidar, use *${comandoDoGrupo(msg, 'cuidarfilho')}*.\n\n` +
        `⏱️ Cada filho pode receber novos cuidados a cada *20 horas*.` +
        avisoLicencas,
      mentions: [usuarioId, parceiro],
    }, { quoted: msg });

  } catch (e) {
    console.error('[handleTentarFilho] Erro:', e.message);
    return enviarMensagemTico(sock, jid, {
      text: '⚠️ Erro ao tentar ter um filho. Tente novamente.',
    }, { quoted: msg }).catch(() => {});
  }
}


// ─── !adotarfilho ─────────────────────────────────────────────────────────────
async function obterCasalAdocao(sock, idGrupo, usuarioRaw, aliases = []) {
  // Nunca use o identificador da carteira para consultar Usuario/Relacionamento:
  // ele pode ser LID mesmo quando os modelos estão guardados pelo PN.
  const casal = await buscarCasalPorIdentidades(
    [usuarioRaw, ...aliases],
    sock,
    idGrupo
  );
  if (!casal?.usuario?.idWhatsApp || !casal?.parceiro?.idWhatsApp) return null;

  const usuarioId = normalizarJidUsuario(casal.usuario.idWhatsApp);
  const parceiroId = normalizarJidUsuario(casal.parceiro.idWhatsApp);
  const usuarioIds = casal.usuarioIds;
  const parceiroIds = casal.parceiroIds;
  if (!usuarioId || !parceiroId || identidadesSeSobrepoem(usuarioIds, parceiroIds)) return null;

  const filtrosRelacionamento = [];
  for (const idUsuario of usuarioIds) {
    for (const idParceiro of parceiroIds) {
      filtrosRelacionamento.push(
        { jidA: idUsuario, jidB: idParceiro },
        { jidA: idParceiro, jidB: idUsuario },
        { participantes: { $all: [idUsuario, idParceiro] } }
      );
    }
  }
  const relacionamento = await Relacionamento.findOne({
    idGrupo,
    $or: filtrosRelacionamento,
  }).lean();
  if (!relacionamento) return null;

  const metadados = await sock.groupMetadata(idGrupo);
  let usuarioNoGrupo = false;
  let parceiroNoGrupo = false;
  for (const participante of (metadados?.participants || [])) {
    // getParticipantJids já entrega PN/LID quando o WhatsApp os informa.
    // Os aliases do casal foram resolvidos antes; não consultar Mongo para cada membro.
    const idsParticipante = getParticipantJids(participante);
    if (!usuarioNoGrupo && identidadesSeSobrepoem(usuarioIds, idsParticipante)) {
      usuarioNoGrupo = true;
    }
    if (!parceiroNoGrupo && identidadesSeSobrepoem(parceiroIds, idsParticipante)) {
      parceiroNoGrupo = true;
    }
    if (usuarioNoGrupo && parceiroNoGrupo) break;
  }
  if (!usuarioNoGrupo || !parceiroNoGrupo) return null;

  return { usuarioId, parceiroId, usuarioIds, parceiroIds };
}

function gerarDadosAdocao(nome = '') {
  const sexo = Math.random() < 0.5 ? 'menino' : 'menina';
  const listaNomes = sexo === 'menino' ? NOMES_MENINO : NOMES_MENINA;
  const nomeLimpo = String(nome || '').replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim();
  const nomeFinal = nomeLimpo || listaNomes[Math.floor(Math.random() * listaNomes.length)];
  if (nomeFinal.length > RENOMEAR_MAX_LEN) {
    throw new Error('O nome da criança pode ter no máximo ' + RENOMEAR_MAX_LEN + ' caracteres.');
  }
  return {
    nome: nomeFinal,
    sexo,
    personalidade: PERSONALIDADES[Math.floor(Math.random() * PERSONALIDADES.length)],
  };
}

function obterMencoesMensagem(msg) {
  let atual = msg?.message;
  const mencoes = [];

  for (let profundidade = 0; profundidade < 8 && atual && typeof atual === 'object'; profundidade++) {
    const contextos = [
      atual.extendedTextMessage?.contextInfo,
      atual.imageMessage?.contextInfo,
      atual.videoMessage?.contextInfo,
      atual.documentMessage?.contextInfo,
      atual.documentWithCaptionMessage?.message?.extendedTextMessage?.contextInfo,
    ];

    for (const contexto of contextos) {
      for (const jid of Array.isArray(contexto?.mentionedJid) ? contexto.mentionedJid : []) {
        const normalizado = normalizarJidUsuario(jid);
        if (normalizado && !mencoes.includes(normalizado)) mencoes.push(normalizado);
      }
    }

    const envelope = atual.ephemeralMessage ||
      atual.viewOnceMessage ||
      atual.viewOnceMessageV2 ||
      atual.viewOnceMessageV2Extension ||
      atual.documentWithCaptionMessage;
    atual = envelope?.message;
  }

  return mencoes;
}

function obterEmojiSexo(sexo) {
  if (sexo === 'menino') return '👦';
  if (sexo === 'menina') return '👧';
  return '🧑';
}

async function resolverUsuarioMarcado(sock, idGrupo, msg) {
  const mencoes = obterMencoesMensagem(msg);
  if (mencoes.length !== 1) {
    throw new Error('Marque exatamente uma pessoa do grupo para iniciar uma adoção.');
  }

  const metadados = await sock.groupMetadata(idGrupo);
  const participante = (metadados?.participants || []).find(item =>
    identidadesSeSobrepoem(mencoes, getParticipantJids(item))
  );
  if (!participante) {
    throw new Error('A pessoa marcada precisa fazer parte deste grupo.');
  }

  const identidades = await resolverIdentidadesJid(
    [...mencoes, ...getParticipantJids(participante)],
    sock
  );
  const { usuarios } = await buscarUsuariosPorIdentidades(identidades);
  const usuario = usuarios[0] || null;
  const nomeBase = usuario?.displayName || usuario?.nome ||
    participante?.notify || participante?.name || 'Novo integrante';
  const nome = String(nomeBase)
    .replace(/[\u0000-\u001f@]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, RENOMEAR_MAX_LEN) || 'Novo integrante';
  const idPrincipal = identidades.find(id => id.endsWith('@s.whatsapp.net')) || identidades[0];

  if (!idPrincipal) throw new Error('Não consegui identificar a pessoa marcada. Tente novamente.');

  return { id: idPrincipal, identidades, nome };
}

async function criarFilhoAdotivo(idGrupo, pedido) {
  let filho = await Filho.findOne({ adocaoSolicitacaoId: pedido._id });
  if (filho) return filho;
  const agora = new Date();
  const dados = {
    jidA: pedido.solicitanteId,
    jidB: pedido.parceiroId,
    idGrupo,
    nome: pedido.nome,
    sexo: pedido.sexo,
    personalidade: pedido.personalidade,
    adotado: true,
    adotadoEm: agora,
    adocaoSolicitacaoId: pedido._id,
    ...(pedido.adotadoUsuarioId ? { adotadoUsuarioId: pedido.adotadoUsuarioId } : {}),
    felicidade: 100,
    fome: 100,
    sono: 100,
    alegria: 100,
    doente: false,
    guardaAtual: null,
    ultimaTroca: agora,
    nascidoEm: agora,
  };
  try {
    filho = await Filho.create(dados);
  } catch (erro) {
    if (erro?.code !== 11000) throw erro;
    filho = await Filho.findOne({ adocaoSolicitacaoId: pedido._id });
    if (!filho) throw erro;
  }
  return filho;
}

async function notificarLicencasAdocao(sock, idGrupo, pedido, filho) {
  let licencas = [];
  let falhaLicenca = false;

  if (await republicaEconomia.modoAtivo(idGrupo)) {
    try {
      licencas = await republicaSocial.registrarLicencasAdocao(
        idGrupo,
        [pedido.solicitanteId, pedido.parceiroId],
        filho
      );

      for (const licenca of licencas) {
        await enviarMensagemTico(sock, licenca.usuarioId, {
          text:
            '👶 *LICENÇA PARENTAL ATIVADA*\n\n' +
            'A adoção foi confirmada e você recebeu 48 horas de licença parental.\n\n' +
            '💰 Remuneração diária prevista: *' +
            Math.floor(licenca.salarioDiario || 0).toLocaleString('pt-BR') +
            ' Pratas*.\n\n' +
            'O Fundo de Licença Parental realizará até dois pagamentos diários, conforme o salário apurado. Seu emprego fica protegido durante as 48 horas.',
        }).catch(() => {});
      }
    } catch (erroLicenca) {
      falhaLicenca = true;
      console.error(
        '[handleAdotarFilho] Adoção concluída, mas a licença parental falhou:',
        erroLicenca?.stack || erroLicenca?.message || erroLicenca
      );
    }
  }

  return { licencas, falhaLicenca };
}

async function handleRespostaAdotado(sock, msg, jid, pedido, acao, autorRaw, autorAliases) {
  const autorIds = await resolverIdentidadesJid([autorRaw, ...autorAliases], sock);
  const adotadoIds = await resolverIdentidadesJid([pedido.adotadoUsuarioId], sock);
  if (!identidadesSeSobrepoem(autorIds, adotadoIds)) {
    return enviarMensagemTico(sock, jid, {
      text: '🔒 Somente a pessoa marcada no pedido pode aceitar ou recusar esta adoção.',
    }, { quoted: msg });
  }

  const agora = new Date();
  const filtroAguardando = {
    _id: pedido._id,
    idGrupo: jid,
    status: 'processando',
    aguardandoAdotado: true,
  };

  if (!pedido.expiresAt || new Date(pedido.expiresAt) <= agora) {
    await AdocaoSolicitacao.updateOne(
      filtroAguardando,
      { $set: { status: 'expirada', aguardandoAdotado: false } }
    );
    return enviarMensagemTico(sock, jid, {
      text: '⌛ O prazo para responder à adoção terminou. O casal poderá iniciar um novo pedido.',
    }, { quoted: msg });
  }

  if (acao === 'recusar') {
    const recusado = await AdocaoSolicitacao.findOneAndUpdate(
      { ...filtroAguardando, expiresAt: { $gt: agora } },
      { $set: { status: 'recusada', aguardandoAdotado: false } },
      { returnDocument: 'after' }
    );
    if (!recusado) {
      return enviarMensagemTico(sock, jid, {
        text: '⏳ Este pedido já foi respondido ou mudou de estado.',
      }, { quoted: msg });
    }
    return enviarMensagemTico(sock, jid, {
      text:
        '📩 *ADOÇÃO RECUSADA*\n\n' +
        'A pessoa marcada decidiu não participar da adoção.\n\n' +
        'Nenhum vínculo familiar foi criado, e os dados do casal permaneceram inalterados.',
      mentions: [pedido.solicitanteId, pedido.parceiroId, pedido.adotadoUsuarioId],
    }, { quoted: msg });
  }

  const reservado = await AdocaoSolicitacao.findOneAndUpdate(
    { ...filtroAguardando, expiresAt: { $gt: agora } },
    { $set: { aguardandoAdotado: false, processamentoEm: agora } },
    { returnDocument: 'after' }
  );
  if (!reservado) {
    const atual = await AdocaoSolicitacao.findById(pedido._id).lean();
    if (atual?.status === 'processando' && atual.aguardandoAdotado &&
        (!atual.expiresAt || new Date(atual.expiresAt) <= new Date())) {
      await AdocaoSolicitacao.updateOne(
        filtroAguardando,
        { $set: { status: 'expirada', aguardandoAdotado: false } }
      );
      return enviarMensagemTico(sock, jid, {
        text: '⌛ O prazo desta adoção terminou antes da confirmação.',
      }, { quoted: msg });
    }
    return enviarMensagemTico(sock, jid, {
      text: '⏳ Esta adoção já está sendo processada ou foi respondida.',
    }, { quoted: msg });
  }

  const idsResponsavelA = await resolverIdentidadesJid([pedido.solicitanteId], sock);
  const idsResponsavelB = await resolverIdentidadesJid([pedido.parceiroId], sock);
  const totalFilhos = await Filho.countDocuments(
    filtroFilhos(jid, idsResponsavelA, idsResponsavelB)
  );
  if (totalFilhos >= MAX_FILHOS) {
    await AdocaoSolicitacao.updateOne(
      { _id: pedido._id, status: 'processando', aguardandoAdotado: false },
      { $set: { status: 'cancelada', aguardandoAdotado: false, processamentoEm: null } }
    );
    return enviarMensagemTico(sock, jid, {
      text:
        '⚠️ *LIMITE DA FAMÍLIA ATINGIDO*\n\n' +
        'O casal já possui o máximo de *' + MAX_FILHOS + ' filhos*.\n\n' +
        'A adoção não foi concluída.',
    }, { quoted: msg });
  }

  const pessoaJaAdotada = await Filho.findOne({
    idGrupo: jid,
    adotadoUsuarioId: { $in: adotadoIds },
    adocaoSolicitacaoId: { $ne: pedido._id },
  }).lean();
  if (pessoaJaAdotada) {
    await AdocaoSolicitacao.updateOne(
      { _id: pedido._id, status: 'processando', aguardandoAdotado: false },
      { $set: { status: 'cancelada', aguardandoAdotado: false, processamentoEm: null } }
    );
    return enviarMensagemTico(sock, jid, {
      text:
        '⚠️ Esta pessoa já faz parte de outra família adotiva neste grupo.\n\n' +
        'Por segurança, não foi criado um segundo vínculo.',
    }, { quoted: msg });
  }

  let filho;
  try {
    filho = await criarFilhoAdotivo(jid, reservado);
    await AdocaoSolicitacao.updateOne(
      { _id: pedido._id, status: 'processando', aguardandoAdotado: false },
      {
        $set: {
          status: 'aceita',
          aguardandoAdotado: false,
          aceitaEm: new Date(),
          filhoId: filho._id,
          processamentoEm: null,
        },
      }
    );
  } catch (erro) {
    if (erro?.code === 11000) {
      await AdocaoSolicitacao.updateOne(
        { _id: pedido._id, status: 'processando', aguardandoAdotado: false },
        { $set: { status: 'cancelada', aguardandoAdotado: false, processamentoEm: null } }
      ).catch(() => {});
      return enviarMensagemTico(sock, jid, {
        text:
          '⚠️ Esta pessoa já está vinculada a uma família adotiva neste grupo.\n\n' +
          'Nenhum vínculo duplicado foi criado.',
      }, { quoted: msg });
    }
    await AdocaoSolicitacao.updateOne(
      { _id: pedido._id, status: 'processando', aguardandoAdotado: false },
      { $set: { aguardandoAdotado: true, processamentoEm: null } }
    ).catch(() => {});
    throw erro;
  }

  const { licencas, falhaLicenca } = await notificarLicencasAdocao(sock, jid, pedido, filho);
  return enviarMensagemTico(sock, jid, {
    text:
      '🏡 *ADOÇÃO CONCLUÍDA!*\n\n' +
      '🧑 *' + filho.nome + '* agora faz parte da família.\n\n' +
      '👨‍👩‍👧 Os dois responsáveis foram registrados como pais adotivos.\n\n' +
      (licencas.length
        ? '👶 *' + licencas.length + '* responsável(is) elegível(is) recebeu(ram) 48 horas de licença parental.'
        : falhaLicenca
          ? '⚠️ A família foi atualizada, mas houve uma falha ao registrar a licença parental.'
          : 'ℹ️ Nenhuma licença parental foi emitida neste momento.'),
    mentions: [pedido.solicitanteId, pedido.parceiroId, pedido.adotadoUsuarioId],
  }, { quoted: msg });
}

function selecionarConviteAdocao(pedidos, opcao = '', agora = new Date()) {
  const lista = Array.isArray(pedidos) ? pedidos : [];
  const ativos = lista.filter(pedido =>
    pedido?.expiresAt && new Date(pedido.expiresAt).getTime() > agora.getTime()
  );

  if (opcao) {
    if (!/^[0-9]+$/.test(String(opcao))) {
      return { pedido: null, ambiguo: ativos.length > 1, invalido: true, pedidos: ativos };
    }
    const indice = Number(opcao) - 1;
    if (indice >= 0 && indice < ativos.length) {
      return { pedido: ativos[indice], ambiguo: false };
    }
    return { pedido: null, ambiguo: ativos.length > 1, invalido: true, pedidos: ativos };
  }

  if (ativos.length === 1) return { pedido: ativos[0], ambiguo: false };
  if (ativos.length > 1) return { pedido: null, ambiguo: true, pedidos: ativos };
  if (lista.length === 1) return { pedido: lista[0], ambiguo: false };
  return { pedido: null, ambiguo: false, pedidos: [] };
}

async function handleAdotarFilho(sock, msg, jid, caption) {
  if (!String(jid || '').endsWith('@g.us')) {
    return enviarMensagemTico(sock, jid, { text: '👨‍👩‍👧 O processo de adoção deve ser iniciado e confirmado no grupo do casal.' }, { quoted: msg });
  }

  const autorRaw = msg.key.participant || msg.key.remoteJid;
  const autorAliases = getAlternateSenderJids(msg);
  const partes = String(caption || '').trim().split(/\s+/).filter(Boolean);
  const primeiraOpcao = String(partes[1] || '').toLowerCase();
  const acao = ['aceitar', 'recusar', 'cancelar'].includes(primeiraOpcao) ? primeiraOpcao : '';
  const argumento = (acao ? partes.slice(2) : partes.slice(1)).join(' ').trim();

  try {
    if (acao === 'aceitar' || acao === 'recusar') {
      const autorIds = await resolverIdentidadesJid([autorRaw, ...autorAliases], sock);
      const pedidos = await AdocaoSolicitacao.find({
        idGrupo: jid,
        adotadoUsuarioId: { $in: autorIds },
        status: 'processando',
        aguardandoAdotado: true,
      }).sort({ createdAt: 1 }).lean();

      if (pedidos.length) {
        const selecao = selecionarConviteAdocao(pedidos, argumento);

        if (selecao.ambiguo) {
          const linhas = selecao.pedidos.map((pedido, indice) =>
            (indice + 1) + '. @' + pedido.solicitanteId.split('@')[0] +
            ' e @' + pedido.parceiroId.split('@')[0]
          );
          const mencoes = selecao.pedidos.flatMap(pedido => [
            pedido.solicitanteId, pedido.parceiroId,
          ]);
          return enviarMensagemTico(sock, jid, {
            text:
              '⚠️ Você tem mais de uma adoção aguardando sua resposta.\n\n' +
              linhas.join('\n') + '\n\n' +
              'Escolha pelo número do pedido.\n' +
              'Para aceitar: *' + comandoDoGrupo(msg, 'adotarfilho', 'aceitar 1') + '*\n' +
              'Para recusar: *' + comandoDoGrupo(msg, 'adotarfilho', 'recusar 1') + '*.',
            mentions: [...new Set(mencoes)],
          }, { quoted: msg });
        }

        if (selecao.pedido) {
          return await handleRespostaAdotado(
            sock, msg, jid, selecao.pedido, acao, autorRaw, autorAliases
          );
        }

        if (selecao.invalido) {
          return enviarMensagemTico(sock, jid, {
            text:
              '⚠️ Número de pedido inválido. Envie apenas o número mostrado na lista.\n\n' +
              'Exemplo: *' + comandoDoGrupo(msg, 'adotarfilho', acao + ' 1') + '*.',
          }, { quoted: msg });
        }

        await AdocaoSolicitacao.updateMany(
          {
            _id: { $in: pedidos.map(pedido => pedido._id) },
            status: 'processando',
            aguardandoAdotado: true,
            expiresAt: { $lte: new Date() },
          },
          { $set: { status: 'expirada', aguardandoAdotado: false } }
        );
        return enviarMensagemTico(sock, jid, {
          text: '⌛ Os convites de adoção que você recebeu neste grupo expiraram.',
        }, { quoted: msg });
      }
    }

    const casal = await obterCasalAdocao(sock, jid, autorRaw, autorAliases);
    if (!casal) {
      return enviarMensagemTico(sock, jid, {
        text: '❌ Para adotar, os dois responsáveis precisam estar em um relacionamento ativo registrado neste grupo e fazer parte dele.',
      }, { quoted: msg });
    }
    const { usuarioId, parceiroId, usuarioIds, parceiroIds } = casal;

    if (acao === 'cancelar' || acao === 'recusar') {
      const chaveCasal = [usuarioId, parceiroId].sort().join('|');
      const pedido = await AdocaoSolicitacao.findOne({
        idGrupo: jid,
        chaveCasal,
      }).sort({ createdAt: -1 });
      if (!pedido) return enviarMensagemTico(sock, jid, {
        text: 'ℹ️ Não existe um pedido de adoção deste casal para cancelar ou recusar.',
      }, { quoted: msg });

      const pedidoSolicitanteIds = await resolverIdentidadesJid([pedido.solicitanteId], sock);
      const pedidoParceiroIds = await resolverIdentidadesJid([pedido.parceiroId], sock);
      const participacao = avaliarParticipacaoPedidoAdocao(
        pedidoSolicitanteIds,
        pedidoParceiroIds,
        usuarioIds,
        parceiroIds
      );
      if (!participacao.pertenceAoCasal) return enviarMensagemTico(sock, jid, {
        text: '❌ Este pedido não pertence ao relacionamento atual e não pode ser alterado por este casal.',
      }, { quoted: msg });

      const podeAgir = acao === 'cancelar'
        ? participacao.usuarioEhSolicitante
        : participacao.usuarioEhConvidado;
      if (!podeAgir) return enviarMensagemTico(sock, jid, {
        text: acao === 'cancelar'
          ? '❌ Apenas quem iniciou o pedido pode cancelá-lo.'
          : '❌ Apenas o parceiro convidado pode recusar a adoção.',
      }, { quoted: msg });

      const podeCancelarAgora = acao === 'cancelar' && pedido.status === 'processando' && pedido.aguardandoAdotado;
      if (pedido.status !== 'pendente' && !podeCancelarAgora) {
        return enviarMensagemTico(sock, jid, {
          text: pedido.status === 'expirada'
            ? '⌛ Este pedido já expirou.'
            : '⏳ Este pedido já foi processado ou está sendo confirmado.',
        }, { quoted: msg });
      }

      const agora = new Date();
      if (!pedido.expiresAt || new Date(pedido.expiresAt) <= agora) {
        await AdocaoSolicitacao.updateOne(
          { _id: pedido._id, status: pedido.status },
          { $set: { status: 'expirada' } }
        );
        return enviarMensagemTico(sock, jid, { text: '⌛ Este pedido expirou.' }, { quoted: msg });
      }

      const novoStatus = acao === 'cancelar' ? 'cancelada' : 'recusada';
      const atualizado = await AdocaoSolicitacao.findOneAndUpdate(
        {
          _id: pedido._id,
          idGrupo: jid,
          status: pedido.status,
          expiresAt: { $gt: agora },
          solicitanteId: pedido.solicitanteId,
          parceiroId: pedido.parceiroId,
          ...(pedido.aguardandoAdotado ? { aguardandoAdotado: true } : {}),
        },
        { $set: { status: novoStatus, aguardandoAdotado: false } },
        { returnDocument: 'after' }
      );
      if (!atualizado) {
        return enviarMensagemTico(sock, jid, {
          text: '⏳ O pedido mudou de estado antes da operação. Consulte a situação da adoção novamente.',
        }, { quoted: msg });
      }

      return enviarMensagemTico(sock, jid, {
        text: acao === 'cancelar'
          ? '🛑 Pedido de adoção cancelado.'
          : '📩 O parceiro recusou o pedido de adoção. Nenhuma criança foi registrada.',
      }, { quoted: msg });
    }

    if (acao === 'aceitar') {
      const chaveCasal = [usuarioId, parceiroId].sort().join('|');
      let pedido = await AdocaoSolicitacao.findOne({
        idGrupo: jid,
        chaveCasal,
        status: { $in: ['pendente', 'processando'] },
      }).sort({ createdAt: -1 });
      if (!pedido) return enviarMensagemTico(sock, jid, {
        text: 'ℹ️ Não existe um pedido de adoção aguardando a aprovação deste casal.',
      }, { quoted: msg });
      const pedidoSolicitanteIds = await resolverIdentidadesJid([pedido.solicitanteId], sock);
      const pedidoParceiroIds = await resolverIdentidadesJid([pedido.parceiroId], sock);
      const participacao = avaliarParticipacaoPedidoAdocao(
        pedidoSolicitanteIds,
        pedidoParceiroIds,
        usuarioIds,
        parceiroIds
      );
      if (!participacao.pertenceAoCasal) {
        return enviarMensagemTico(sock, jid, {
          text: '❌ Este pedido não pertence ao relacionamento atual e não pode ser confirmado por este casal.',
        }, { quoted: msg });
      }
      if (!participacao.usuarioEhConvidado) {
        return enviarMensagemTico(sock, jid, {
          text: '❌ Apenas o responsável convidado pode aceitar este pedido.',
        }, { quoted: msg });
      }
      if (pedido.status === 'aceita') {
        return enviarMensagemTico(sock, jid, { text: '✅ Esta adoção já foi confirmada e a criança já está registrada.' }, { quoted: msg });
      }
      if (pedido.status === 'pendente' && (!pedido.expiresAt || new Date(pedido.expiresAt) <= new Date())) {
        await AdocaoSolicitacao.updateOne(
          { _id: pedido._id, status: 'pendente' },
          { $set: { status: 'expirada' } }
        );
        return enviarMensagemTico(sock, jid, { text: '⌛ O pedido expirou. O parceiro precisa iniciar uma nova solicitação.' }, { quoted: msg });
      }
      if (pedido.status === 'processando' && pedido.aguardandoAdotado) {
        return enviarMensagemTico(sock, jid, {
          text:
            '⏳ *AGUARDANDO A PESSOA MARCADA*\n\n' +
            'O casal já aprovou esta adoção.\n\n' +
            'Agora @' + pedido.adotadoUsuarioId.split('@')[0] +
            ' só precisa enviar *' + comandoDoGrupo(msg, 'adotarfilho', 'aceitar') +
            '* ou *' + comandoDoGrupo(msg, 'adotarfilho', 'recusar') + '*.',
          mentions: [pedido.adotadoUsuarioId],
        }, { quoted: msg });
      }
      if (!['pendente', 'processando'].includes(pedido.status)) {
        return enviarMensagemTico(sock, jid, { text: '❌ Este pedido já foi recusado, cancelado ou expirou.' }, { quoted: msg });
      }

      if (pedido.status === 'processando' && !pedido.aguardandoAdotado) {
        const timestampProcessamento = pedido.processamentoEm
          ? new Date(pedido.processamentoEm).getTime()
          : NaN;
        const processamentoParado = !Number.isFinite(timestampProcessamento) ||
          Date.now() - timestampProcessamento >= 2 * 60 * 1000;
        const pedidoExpirado = !pedido.expiresAt ||
          new Date(pedido.expiresAt).getTime() <= Date.now();

        if (processamentoParado && pedidoExpirado) {
          const filhoExistente = await Filho.findOne({ adocaoSolicitacaoId: pedido._id });
          if (!filhoExistente) {
            const expirado = await AdocaoSolicitacao.updateOne(
              {
                _id: pedido._id,
                status: 'processando',
                aguardandoAdotado: { $ne: true },
                processamentoEm: pedido.processamentoEm || null,
              },
              { $set: { status: 'expirada' } }
            );
            if (expirado.modifiedCount) {
              return enviarMensagemTico(sock, jid, {
                text: '⌛ O pedido expirou durante uma tentativa interrompida. Inicie uma nova solicitação.',
              }, { quoted: msg });
            }
            return enviarMensagemTico(sock, jid, {
              text: '⏳ O estado do pedido mudou durante a confirmação. Consulte a situação da adoção novamente.',
            }, { quoted: msg });
          }
        }
      }

      const reservado = await AdocaoSolicitacao.findOneAndUpdate(
        {
          _id: pedido._id,
          status: 'pendente',
          expiresAt: { $gt: new Date() },
        },
        { $set: { status: 'processando', processamentoEm: new Date() } },
        { returnDocument: 'after' }
      );
      if (reservado) {
        pedido = reservado;
      } else if (pedido.status === 'pendente') {
        const estadoAtual = await AdocaoSolicitacao.findById(pedido._id).lean();
        if (estadoAtual?.status === 'pendente' && new Date(estadoAtual.expiresAt) <= new Date()) {
          await AdocaoSolicitacao.updateOne(
            { _id: pedido._id, status: 'pendente' },
            { $set: { status: 'expirada' } }
          );
          return enviarMensagemTico(sock, jid, { text: '⌛ O pedido expirou antes da confirmação. Inicie uma nova solicitação.' }, { quoted: msg });
        }
        return enviarMensagemTico(sock, jid, { text: '⏳ Este pedido já foi aceito, recusado ou está sendo processado.' }, { quoted: msg });
      } else if (pedido.status === 'processando' &&
        pedido.processamentoEm &&
        Date.now() - new Date(pedido.processamentoEm).getTime() < 2 * 60 * 1000) {
        return enviarMensagemTico(sock, jid, { text: '⏳ Esta adoção já está sendo processada. Aguarde a confirmação.' }, { quoted: msg });
      } else if (pedido.status === 'processando' && !pedido.aguardandoAdotado) {
        const agoraRetomada = new Date();
        const retomado = await AdocaoSolicitacao.findOneAndUpdate(
          {
            _id: pedido._id,
            status: 'processando',
            $or: [
              { processamentoEm: { $lte: new Date(agoraRetomada.getTime() - 2 * 60 * 1000) } },
              { processamentoEm: null },
            ],
          },
          { $set: { processamentoEm: agoraRetomada } },
          { returnDocument: 'after' }
        );
        if (!retomado) return enviarMensagemTico(sock, jid, { text: '⏳ Esta adoção já está sendo processada. Aguarde a confirmação.' }, { quoted: msg });
        pedido = retomado;
      }

      const totalFilhos = await Filho.countDocuments(filtroFilhos(
        jid,
        await resolverIdentidadesJid([pedido.solicitanteId], sock),
        await resolverIdentidadesJid([pedido.parceiroId], sock)
      ));
      if (totalFilhos >= MAX_FILHOS) {
        await AdocaoSolicitacao.updateOne(
          { _id: pedido._id, status: 'processando', aguardandoAdotado: { $ne: true } },
          { $set: { status: 'cancelada', aguardandoAdotado: false } }
        );
        return enviarMensagemTico(sock, jid, {
          text: '❌ O casal já atingiu o limite de ' + MAX_FILHOS + ' filhos. O pedido foi cancelado.',
        }, { quoted: msg });
      }

      if (pedido.adotadoUsuarioId) {
        const adotadoIds = await resolverIdentidadesJid([pedido.adotadoUsuarioId], sock);
        const jaAdotado = await Filho.findOne({
          idGrupo: jid,
          adotadoUsuarioId: { $in: adotadoIds },
        }).lean();

        if (jaAdotado) {
          await AdocaoSolicitacao.updateOne(
            { _id: pedido._id, status: 'processando', aguardandoAdotado: { $ne: true } },
            { $set: { status: 'cancelada', aguardandoAdotado: false, processamentoEm: null } }
          );
          return enviarMensagemTico(sock, jid, {
            text:
              '⚠️ A pessoa marcada já pertence a uma família adotiva neste grupo.\n\n' +
              'O pedido foi cancelado para impedir vínculos duplicados.',
          }, { quoted: msg });
        }

        const aguardando = await AdocaoSolicitacao.findOneAndUpdate(
          { _id: pedido._id, status: 'processando', aguardandoAdotado: { $ne: true } },
          { $set: { status: 'processando', aguardandoAdotado: true, processamentoEm: null } },
          { returnDocument: 'after' }
        );

        if (!aguardando) {
          return enviarMensagemTico(sock, jid, {
            text: '⏳ O pedido mudou de estado antes de seguir para a confirmação da pessoa adotada.',
          }, { quoted: msg });
        }

        return enviarMensagemTico(sock, jid, {
          text:
            'O CASAL APROVOU A ADOÇÃO\n\n' +
            'Agora falta apenas a confirmação de @' + pedido.adotadoUsuarioId.split('@')[0] + '.\n\n' +
            '🟢 Para aceitar: *' + comandoDoGrupo(msg, 'adotarfilho', 'aceitar') + '*\n\n' +
            '🔴 Para recusar: *' + comandoDoGrupo(msg, 'adotarfilho', 'recusar') + '*\n\n' +
            '⌛ O prazo é de até 15 minutos contados desde o início do pedido.',
          mentions: [pedido.solicitanteId, pedido.parceiroId, pedido.adotadoUsuarioId],
        }, { quoted: msg });
      }

      let filho;
      try {
        filho = await criarFilhoAdotivo(jid, pedido);
        await AdocaoSolicitacao.updateOne(
          { _id: pedido._id, status: 'processando', aguardandoAdotado: { $ne: true } },
          { $set: { status: 'aceita', aguardandoAdotado: false, aceitaEm: new Date(), filhoId: filho._id } }
        );
      } catch (erro) {
        await AdocaoSolicitacao.updateOne(
          { _id: pedido._id, status: 'processando', aguardandoAdotado: { $ne: true } },
          { $set: { status: 'pendente', aguardandoAdotado: false, processamentoEm: null } }
        ).catch(() => {});
        throw erro;
      }

      let licencas = [];
      let falhaLicenca = false;
      if (await republicaEconomia.modoAtivo(jid)) {
        try {
          licencas = await republicaSocial.registrarLicencasAdocao(
            jid, [pedido.solicitanteId, pedido.parceiroId], filho
          );
          for (const licenca of licencas) {
            await enviarMensagemTico(sock, licenca.usuarioId, {
              text: '👶 *LICENÇA PARENTAL ATIVADA*\n\n' +
                'A adoção foi confirmada e você recebeu 48 horas de licença parental.\n' +
                'Remuneração diária prevista: *' + Math.floor(licenca.salarioDiario || 0).toLocaleString('pt-BR') + ' Pratas*.\n' +
                'O Fundo de Licença Parental realiza até dois pagamentos diários conforme o valor salarial apurado. Seu emprego fica protegido durante as 48 horas.',
            }).catch(() => {});
          }
        } catch (erroLicenca) {
          falhaLicenca = true;
          console.error('[handleAdotarFilho] Adoção concluída, mas a licença parental falhou:', erroLicenca?.stack || erroLicenca?.message || erroLicenca);
        }
      }

      const emoji = obterEmojiSexo(filho.sexo);
      return enviarMensagemTico(sock, jid, {
        text: '🏡 *ADOÇÃO CONFIRMADA!*\n\n' +
          emoji + ' *' + filho.nome + '* passou a fazer parte da família.\n' +
          '✨ Personalidade: *' + filho.personalidade + '*\n' +
          '👨‍👩‍👧 Os dois responsáveis foram cadastrados e podem usar *' + comandoDoGrupo(msg, 'filho') + '* e *' + comandoDoGrupo(msg, 'cuidarfilho') + '* normalmente.\n' +
          (licencas.length
            ? '👶 *' + licencas.length + '* responsável(is) empregado(s) recebeu(ram) 48 horas de licença parental.'
            : falhaLicenca
              ? '⚠️ A adoção foi concluída, mas não consegui registrar a licença parental. A família foi atualizada; consulte um administrador.'
              : 'ℹ️ Nenhuma licença foi emitida: o Modo República está desligado ou os responsáveis não possuem emprego elegível.'),
        mentions: [pedido.solicitanteId, pedido.parceiroId],
      }, { quoted: msg });
    }

    const totalFilhos = await Filho.countDocuments(filtroFilhos(jid, usuarioIds, parceiroIds));
    if (totalFilhos >= MAX_FILHOS) {
      return enviarMensagemTico(sock, jid, {
        text: '❌ Vocês já atingiram o limite de ' + MAX_FILHOS + ' filhos por casal.',
      }, { quoted: msg });
    }

    const chaveCasal = [usuarioId, parceiroId].sort().join('|');
    const agora = new Date();
    await AdocaoSolicitacao.updateMany(
      { idGrupo: jid, chaveCasal, status: { $in: ['pendente', 'processando'] }, expiresAt: { $lte: agora } },
      { $set: { status: 'expirada', aguardandoAdotado: false } }
    );

    const processosParados = await AdocaoSolicitacao.find({
      idGrupo: jid,
      chaveCasal,
      status: 'processando',
      aguardandoAdotado: { $ne: true },
      $or: [
        { processamentoEm: { $lte: new Date(agora.getTime() - 2 * 60 * 1000) } },
        { processamentoEm: null },
      ],
    });
    for (const processo of processosParados) {
      const filhoExistente = await Filho.findOne({ adocaoSolicitacaoId: processo._id });
      if (filhoExistente) {
        await AdocaoSolicitacao.updateOne(
          { _id: processo._id, status: 'processando' },
          { $set: { status: 'aceita', aceitaEm: processo.aceitaEm || agora, filhoId: filhoExistente._id } }
        );
      } else if (!processo.expiresAt || new Date(processo.expiresAt) <= agora) {
        await AdocaoSolicitacao.updateOne(
          { _id: processo._id, status: 'processando' },
          { $set: { status: 'expirada' } }
        );
      } else {
        await AdocaoSolicitacao.updateOne(
          { _id: processo._id, status: 'processando' },
          { $set: { status: 'pendente', processamentoEm: null } }
        );
      }
    }

    const existente = await AdocaoSolicitacao.findOne({
      idGrupo: jid,
      status: { $in: ['pendente', 'processando'] },
      chaveCasal,
    });
    if (existente) return enviarMensagemTico(sock, jid, {
      text: '⏳ Já existe um pedido de adoção em andamento para este casal. Conclua ou cancele o pedido atual antes de iniciar outro.',
    }, { quoted: msg });

    const mencoes = obterMencoesMensagem(msg);
    let usuarioMarcado = null;
    if (mencoes.length) {
      usuarioMarcado = await resolverUsuarioMarcado(sock, jid, msg);
      if (identidadesSeSobrepoem(usuarioMarcado.identidades, [...usuarioIds, ...parceiroIds])) {
        throw new Error('Você não pode pedir ao próprio casal para adotar um de seus responsáveis. Marque outra pessoa do grupo.');
      }

      const familiaExistente = await Filho.findOne({
        idGrupo: jid,
        adotadoUsuarioId: { $in: usuarioMarcado.identidades },
      }).lean();
      if (familiaExistente) {
        throw new Error('Esta pessoa já faz parte de uma família adotiva neste grupo.');
      }
    }

    const dados = usuarioMarcado
      ? { nome: usuarioMarcado.nome, sexo: 'pessoa', personalidade: 'integrante da família' }
      : gerarDadosAdocao(argumento);
    let pedido;
    try {
      pedido = await AdocaoSolicitacao.create({
        idGrupo: jid,
        codigo: require('node:crypto').randomBytes(4).toString('hex').toUpperCase(),
        solicitanteId: usuarioId,
        parceiroId,
        ...(usuarioMarcado ? { adotadoUsuarioId: usuarioMarcado.id } : {}),
        chaveCasal: [usuarioId, parceiroId].sort().join('|'),
        ...dados,
        status: 'pendente',
        expiresAt: new Date(Date.now() + PRAZO_ADOCAO_MS),
      });
    } catch (erroCriacao) {
      if (erroCriacao?.code !== 11000) throw erroCriacao;
      const pedidoExistente = await AdocaoSolicitacao.findOne({
        idGrupo: jid,
        chaveCasal: [usuarioId, parceiroId].sort().join('|'),
        status: { $in: ['pendente', 'processando', 'processando'] },
      });
      if (!pedidoExistente) throw erroCriacao;
      return enviarMensagemTico(sock, jid, {
        text: '⏳ Já existe um pedido de adoção em andamento para este casal. Conclua ou cancele o pedido atual antes de iniciar outro.',
      }, { quoted: msg });
    }
    return enviarMensagemTico(sock, jid, {
      text:
        '🏡 *ADOÇÃO SOLICITADA*\n\n' +
        (usuarioMarcado
          ? '🧑 Pessoa marcada: @' + usuarioMarcado.id.split('@')[0] + '\n'
          : '👶 Criança: *' + pedido.nome + '* (' + pedido.sexo + ')\n') +
        '⌛ Prazo para concluir: *15 minutos*.\n\n' +
        '@' + parceiroId.split('@')[0] + ', aprove com *' +
        comandoDoGrupo(msg, 'adotarfilho', 'aceitar') +
        '* ou recuse com *' +
        comandoDoGrupo(msg, 'adotarfilho', 'recusar') + '*.' +
        (usuarioMarcado
          ? '\n\nDepois da aprovação do casal, @' + usuarioMarcado.id.split('@')[0] +
            ' poderá aceitar com *' + comandoDoGrupo(msg, 'adotarfilho', 'aceitar') +
            '* ou recusar com *' + comandoDoGrupo(msg, 'adotarfilho', 'recusar') + '*.'
          : '') +
        '\n\nQuem iniciou o pedido pode cancelá-lo com *' +
        comandoDoGrupo(msg, 'adotarfilho', 'cancelar') + '*.',
      mentions: [parceiroId, usuarioId, ...(usuarioMarcado ? [usuarioMarcado.id] : [])],
    }, { quoted: msg });
  } catch (erro) {
    console.error('[handleAdotarFilho] Erro:', erro?.stack || erro?.message || erro);
    const erroUsuario = String(erro?.message || '');
    const mensagemConhecida = /no máximo\s+\d+\s+caracteres|Marque exatamente uma pessoa|A pessoa marcada precisa|Você não pode pedir ao próprio casal|Esta pessoa já faz parte|Não consegui identificar a pessoa marcada/i.test(erroUsuario);
    const mensagem = mensagemConhecida
      ? '⚠️ ' + erroUsuario
      : '⚠️ Ocorreu uma falha ao processar a adoção. Tente novamente; se o problema persistir, avise um administrador.';
    return enviarMensagemTico(sock, jid, { text: mensagem }, { quoted: msg }).catch(() => {});
  }
}

// ─── !filho ───────────────────────────────────────────────────────────────────
// Funciona independente de relacionamento ativo — guarda compartilhada
// só vale enquanto o casal estiver separado.
async function handleVerFilho(sock, msg, jid) {
  try {
    const userIds = await resolverIdentidadesRemetente(msg, sock);
    const filhos = await Filho.find(filtroFilhosPorPai(jid, userIds)).sort({ nascidoEm: 1 });
    const familiaAdotiva = await Filho.find({
      idGrupo: jid,
      adotadoUsuarioId: { $in: userIds },
    }).sort({ adotadoEm: 1 });

    if (!filhos.length && !familiaAdotiva.length) {
      return enviarMensagemTico(sock, jid, {
        text:
          '👶 Você ainda não tem filhos registrados.\n\n' +
          'Use *' + comandoDoGrupo(msg, 'tentarfilho') +
          '* para tentar ter um filho biológico ou *' +
          comandoDoGrupo(msg, 'adotarfilho', '@pessoa') +
          '* para iniciar uma adoção em casal.',
      }, { quoted: msg });
    }

    const mencoes = [];
    let texto = filhos.length
      ? '👶 *SEUS FILHOS (' + filhos.length + ')*\n\n'
      : '';

    for (let i = 0; i < filhos.length; i++) {
      const filho = filhos[i];
      const emoji = obterEmojiSexo(filho.sexo);
      const idade = filho.adotadoUsuarioId ? 'integrante do grupo' : formatarIdade(filho.nascidoEm);
      const guarda = await atualizarGuarda(filho, sock);

      if (filho.adotadoUsuarioId) mencoes.push(filho.adotadoUsuarioId);

      let guardaStr;
      if (guarda === null) {
        guardaStr = 'compartilhada (casal junto)';
      } else if (identidadesSeSobrepoem(userIds, [guarda])) {
        guardaStr = 'com você hoje';
      } else {
        guardaStr = 'com o outro responsável hoje';
      }

      const doente = filho.doente
        ? '\n\n⚠️ *ESTÁ DOENTE*\nUse *' + comandoDoGrupo(msg, 'remediofil') + '* para tratar.'
        : '';

      texto +=
        '*' + (i + 1) + '. ' + emoji + ' ' + filho.nome + ' — ' + idade + '*\n\n' +
        '✨ Personalidade: ' + filho.personalidade + '\n\n' +
        '📊 *ATRIBUTOS*\n' +
        '😊 Felicidade: ' + statusBar(filho.felicidade) + '\n' +
        '🍽️ Fome: ' + statusBar(filho.fome) + '\n' +
        '😴 Sono: ' + statusBar(filho.sono) + '\n' +
        '🎈 Alegria: ' + statusBar(filho.alegria) + '\n\n' +
        '🏠 Guarda: *' + guardaStr + '*' +
        (filho.adotadoUsuarioId
          ? '\n👤 Pessoa adotada: @' + filho.adotadoUsuarioId.split('@')[0]
          : '') +
        doente +
        '\n\n━━━━━━━━━━━━━━━━━━━━━━━━\n\n';
    }

    if (familiaAdotiva.length) {
      if (texto) texto += '\n\n';
      texto += '🏡 *SUA FAMÍLIA ADOTIVA*\n\n';

      for (const familia of familiaAdotiva) {
        mencoes.push(familia.jidA, familia.jidB);
        texto +=
          '🧑 Você faz parte da família de *' + familia.nome + '*.\n\n' +
          '👨‍👩‍👧 *Seus pais adotivos*\n' +
          '• @' + familia.jidA.split('@')[0] + '\n' +
          '• @' + familia.jidB.split('@')[0] + '\n\n';
      }
    }

    if (filhos.length) {
      texto += '_Use *' + comandoDoGrupo(msg, 'renomearfilho') +
        '* para ajustar o nome de exibição de um filho._';
    }

    return enviarMensagemTico(sock, jid, {
      text: texto.trim(),
      mentions: [...new Set(mencoes.filter(Boolean))],
    }, { quoted: msg });
  } catch (e) {
    console.error('[handleVerFilho] Erro:', e.message);
    return enviarMensagemTico(sock, jid, {
      text: '⚠️ Não foi possível consultar a família agora. Tente novamente.',
    }, { quoted: msg }).catch(() => {});
  }
}

// ─── !familia ──────────────────────────────────────────────────────────────────
// Resume o núcleo familiar, incluindo filhos de relacionamentos anteriores
// e famílias adotivas das quais o participante faz parte.
function chaveNucleoFamiliar(jidA, jidB) {
  const ids = [normalizarJidUsuario(jidA), normalizarJidUsuario(jidB)].filter(Boolean);
  return ids.length === 2 && ids[0] !== ids[1] ? ids.sort().join('|') : null;
}

function adicionarNucleoFamiliar(nucleos, jidA, jidB, tipo) {
  const chave = chaveNucleoFamiliar(jidA, jidB);
  if (!chave) return null;

  let nucleo = nucleos.get(chave);
  if (!nucleo) {
    const [primeiro, segundo] = chave.split('|');
    nucleo = { jidA: primeiro, jidB: segundo, atual: false, adotivo: false };
    nucleos.set(chave, nucleo);
  }

  if (tipo === 'atual') nucleo.atual = true;
  if (tipo === 'adotivo') nucleo.adotivo = true;
  return nucleo;
}

async function handleFamilia(sock, msg, jid) {
  if (!String(jid || '').endsWith('@g.us')) {
    return enviarMensagemTico(sock, jid, {
      text: '👨‍👩‍👧‍👦 O comando *!familia* deve ser usado dentro do grupo em que a família está registada.',
    }, { quoted: msg });
  }

  try {
    const userIds = await resolverIdentidadesRemetente(msg, sock);
    const casalAtual = await buscarCasalPorIdentidades(userIds, sock, jid);

    const filhosDoParticipante = await Filho.find(
      filtroFilhosPorPai(jid, userIds)
    ).sort({ nascidoEm: 1 });

    const filhosDoCasalAtual = casalAtual
      ? await Filho.find(filtroFilhos(jid, casalAtual.usuarioIds, casalAtual.parceiroIds))
        .sort({ nascidoEm: 1 })
      : [];

    const familiasAdotivas = await Filho.find({
      idGrupo: jid,
      adotadoUsuarioId: { $in: userIds },
    }).sort({ adotadoEm: 1 });

    const todosFilhos = new Map();
    const adicionarFilhos = lista => {
      for (const filho of lista || []) {
        const chave = filho?._id?.toString() ||
          [filho?.idGrupo, filho?.jidA, filho?.jidB, filho?.nome, filho?.nascidoEm].join('|');
        if (chave && !todosFilhos.has(chave)) todosFilhos.set(chave, filho);
      }
    };

    adicionarFilhos(filhosDoParticipante);
    adicionarFilhos(filhosDoCasalAtual);

    // Quem foi adotado também vê os pais e os irmãos do mesmo núcleo.
    for (const familia of familiasAdotivas) {
      const irmaos = await Filho.find(
        filtroFilhos(jid, [familia.jidA], [familia.jidB])
      ).sort({ nascidoEm: 1 });
      adicionarFilhos(irmaos);
    }

    const filhos = [...todosFilhos.values()].sort((a, b) =>
      new Date(a.nascidoEm || 0).getTime() - new Date(b.nascidoEm || 0).getTime()
    );

    const nucleos = new Map();
    if (casalAtual) {
      adicionarNucleoFamiliar(
        nucleos,
        casalAtual.usuario.idWhatsApp,
        casalAtual.parceiro.idWhatsApp,
        'atual'
      );
    }

    for (const filho of filhos) {
      adicionarNucleoFamiliar(
        nucleos,
        filho.jidA,
        filho.jidB,
        filho.adotado ? 'adotivo' : 'responsaveis'
      );
    }

    for (const familia of familiasAdotivas) {
      adicionarNucleoFamiliar(nucleos, familia.jidA, familia.jidB, 'adotivo');
    }

    const metadadosGrupo = await sock.groupMetadata(jid);
    const indiceParticipantes = new Map();
    for (const participante of metadadosGrupo?.participants || []) {
      const identidades = getParticipantJids(participante);
      const jidMencao = identidades.find(id => id.endsWith('@s.whatsapp.net')) || identidades[0];
      if (!jidMencao) continue;
      for (const identidade of identidades) indiceParticipantes.set(identidade, jidMencao);
    }

    const resolverMencaoGrupo = async identidade => {
      const identidades = await resolverIdentidadesJid([identidade], sock);
      for (const id of identidades) {
        const jidMencao = indiceParticipantes.get(id);
        if (jidMencao) return jidMencao;
      }
      return null;
    };

    const mencoes = new Set();
    const linhas = ['👨‍👩‍👧‍👦 *SUA FAMÍLIA*'];

    if (nucleos.size) {
      linhas.push('', '👥 *RESPONSÁVEIS E VÍNCULOS*');
      for (const nucleo of nucleos.values()) {
        const [mencaoA, mencaoB] = await Promise.all([
          resolverMencaoGrupo(nucleo.jidA),
          resolverMencaoGrupo(nucleo.jidB),
        ]);
        if (mencaoA) mencoes.add(mencaoA);
        if (mencaoB) mencoes.add(mencaoB);

        const jidAExibicao = mencaoA || nucleo.jidA;
        const jidBExibicao = mencaoB || nucleo.jidB;
        const nomeVinculo = nucleo.atual
          ? (casalAtual?.usuario?.casadoTipo === 'casamento' ? 'Casamento ativo' : 'Namoro ativo')
          : nucleo.adotivo
            ? 'Família adotiva'
            : 'Responsáveis pelos filhos';

        linhas.push(
          '┋• ' + nomeVinculo + ': @' + jidAExibicao.split('@')[0] +
          ' + @' + jidBExibicao.split('@')[0]
        );
      }
    } else {
      linhas.push(
        '',
        '┋• Ainda não há um casal ou núcleo familiar registado neste grupo.',
        '┋• Use *' + comandoDoGrupo(msg, 'namorar', '@pessoa') + '*, *' +
          comandoDoGrupo(msg, 'casar', '@pessoa') + '* ou inicie uma família adoptiva.'
      );
    }

    linhas.push('', '👶 *FILHOS (' + filhos.length + ')*');
    if (!filhos.length) {
      linhas.push('┋• Ainda não há filhos registados neste núcleo familiar.');
      linhas.push('┋• Para ter um filho biológico, use *' + comandoDoGrupo(msg, 'tentarfilho') + '*.');
      linhas.push('┋• Para iniciar uma adopção, use *' + comandoDoGrupo(msg, 'adotarfilho', '@pessoa') + '*.');
    } else {
      for (const filho of filhos) {
        const idade = filho.adotadoUsuarioId
          ? 'integrante do grupo'
          : formatarIdade(filho.nascidoEm);
        const origem = filho.adotado ? 'adotivo' : 'biológico';
        const estado = filho.doente ? ' • ⚠️ doente' : '';
        const jidAdotadoNoGrupo = filho.adotadoUsuarioId
          ? await resolverMencaoGrupo(filho.adotadoUsuarioId)
          : null;
        const identificacaoAdotado = jidAdotadoNoGrupo
          ? ' — @' + jidAdotadoNoGrupo.split('@')[0]
          : '';
        if (jidAdotadoNoGrupo) mencoes.add(jidAdotadoNoGrupo);

        linhas.push(
          '┋• ' + obterEmojiSexo(filho.sexo) + ' *' + filho.nome + '* — ' + idade +
          ' (' + origem + ')' + estado + identificacaoAdotado
        );
        linhas.push('┋  ✨ Personalidade: ' + (filho.personalidade || 'não definida'));
      }
    }

    linhas.push(
      '',
      '┋• Para ver os atributos e detalhes dos filhos, use *' + comandoDoGrupo(msg, 'filho') + '*.'
    );

    return enviarMensagemTico(sock, jid, {
      text: linhas.join('\n'),
      mentions: [...mencoes],
    }, { quoted: msg });
  } catch (error) {
    console.error('[handleFamilia] Erro:', error.message);
    return enviarMensagemTico(sock, jid, {
      text: '⚠️ Não foi possível consultar a família agora. Tente novamente.',
    }, { quoted: msg }).catch(() => {});
  }
}

// ─── !cuidarfilho ─────────────────────────────────────────────────────────────
// Funciona independente de relacionamento ativo. Se o casal está junto,
// guarda é livre (null) e qualquer um dos pais pode cuidar. Se separados,
// só quem está com a guarda no dia pode cuidar.
async function handleCuidarFilho(sock, msg, jid) {
  try {
    const userIds = await resolverIdentidadesRemetente(msg, sock);
    const filhos = await Filho.find(filtroFilhosPorPai(jid, userIds)).sort({ nascidoEm: 1 });

    if (filhos.length === 0) {
      return enviarMensagemTico(sock, jid, { text: '👶 *NENHUM FILHO REGISTRADO*\n\nVocê ainda não tem filhos para renomear.' }, { quoted: msg });
    }

    const agora = Date.now();
    let texto = `💝 *CUIDANDO DOS FILHOS*\n\n`;
    let algumCuidado = false;
    let algumIndisponivel = false;

    for (const filho of filhos) {
      const guarda = await atualizarGuarda(filho, sock);

      // guarda === null → casal junto, guarda livre, qualquer um cuida.
      // guarda !== null → separados, só quem está com a guarda cuida.
      if (guarda !== null && !identidadesSeSobrepoem(userIds, [guarda])) {
        texto += `👶 *${filho.nome}* está com o outro responsável hoje.\n\n` + `🏠 A guarda será alternada conforme a regra diária do casal.\n\n━━━━━━━━━━━━━━━━━━━━━━━━\n\n`;
        algumIndisponivel = true;
        continue;
      }

      // Cooldown
      if (filho.ultimoCuidado && agora - new Date(filho.ultimoCuidado).getTime() < COOLDOWN_CUIDAR) {
        const restante = COOLDOWN_CUIDAR - (agora - new Date(filho.ultimoCuidado).getTime());
        texto += `⏳ *${filho.nome}* já recebeu os cuidados de hoje.\n\n` + `Você poderá cuidar novamente em *${formatarTempo(restante)}*.\n\n━━━━━━━━━━━━━━━━━━━━━━━━\n\n`;
        algumIndisponivel = true;
        continue;
      }

      // Cuida
      filho.felicidade = Math.min(100, filho.felicidade + 20);
      filho.fome       = Math.min(100, filho.fome       + 25);
      filho.sono       = Math.min(100, filho.sono       + 20);
      filho.alegria    = Math.min(100, filho.alegria    + 20);
      filho.ultimoCuidado = new Date();
      await filho.save();

      algumCuidado = true;
      const emoji = obterEmojiSexo(filho.sexo);

      texto +=
        `${emoji} *${filho.nome}* recebeu seus cuidados!\n\n` +
        `📊 *ATRIBUTOS ATUAIS*\n` +
        `😊 Felicidade: ${statusBar(filho.felicidade)}\n` +
        `🍽️ Fome: ${statusBar(filho.fome)}\n` +
        `😴 Sono: ${statusBar(filho.sono)}\n` +
        `🎈 Alegria: ${statusBar(filho.alegria)}\n\n` +
        `━━━━━━━━━━━━━━━━━━━━━━━━\n\n`;
    }

    if (!algumCuidado && !algumIndisponivel) {
      texto += 'ℹ️ *NENHUM CUIDADO DISPONÍVEL*\n\nTodos os filhos já receberam cuidados ou estão sob a guarda do outro responsável.';
    }

    return enviarMensagemTico(sock, jid, { text: texto.trim() }, { quoted: msg });
  } catch (e) {
    console.error('[handleCuidarFilho] Erro:', e.message);
    return enviarMensagemTico(sock, jid, { text: '⚠️ Erro ao cuidar dos filhos. Tente novamente.' }, { quoted: msg }).catch(() => {});
  }
}

// ─── !remediofil ─────────────────────────────────────────────────────────────
// Funciona independente de relacionamento ativo.
async function handleRemedioFilho(sock, msg, jid) {
  const userId = msg.key.participant || msg.key.remoteJid;

  try {
    const userIds = await resolverIdentidadesRemetente(msg, sock);
    const filhoDoente = await Filho.findOne({
      ...filtroFilhosPorPai(jid, userIds),
      doente: true,
    });

    if (!filhoDoente) {
      return enviarMensagemTico(sock, jid, { text: '✅ *TUDO CERTO!*\n\nNenhum dos seus filhos está doente no momento.' }, { quoted: msg });
    }

    // Conta vinculada ao app: a Prata do grupo não vale mais (o saldo vive no app).
    const userIdCarteira = await resolverJidCarteira(userId, jid);
    // Débito atômico — evita corrida com outros comandos de gold
    const carteiraAtualizada = await CarteiraGrupo.findOneAndUpdate(
      { idWhatsApp: userIdCarteira, idGrupo: jid, gold: { $gte: CUSTO_REMEDIO } },
      { $inc: { gold: -CUSTO_REMEDIO } },
      { returnDocument: 'after' }
    );

    if (!carteiraAtualizada) {
      const carteira = await CarteiraGrupo.findOne({ idWhatsApp: userIdCarteira, idGrupo: jid }).lean();
      return enviarMensagemTico(sock, jid, {
        text: `💰 *SALDO INSUFICIENTE*\n\nValor do remédio: *${formatarSaldo(CUSTO_REMEDIO, carteira)}*\n\nSeu saldo atual: *${formatarSaldo(carteira?.gold ?? 0, carteira)}*.`,
      }, { quoted: msg });
    }

    filhoDoente.doente     = false;
    filhoDoente.felicidade = 60;
    filhoDoente.fome       = 60;
    filhoDoente.sono       = 60;
    filhoDoente.alegria    = 60;

    try {
      await filhoDoente.save();
    } catch (e) {
      // Reverte o débito se não conseguir salvar o filho
      await alterarGold(userIdCarteira, jid, CUSTO_REMEDIO, 'Estorno do remédio para filho');
      throw e;
    }

    const emoji = obterEmojiSexo(filhoDoente.sexo);

    return enviarMensagemTico(sock, jid, {
      text:
        `💊 *${filhoDoente.nome}* foi curado(a)!\n\n` +
        `${emoji} Ele(a) já está se sentindo melhor.\n\n` +
        `💰 *RESUMO DA COMPRA*\n` +
        `Valor pago: *${formatarSaldo(CUSTO_REMEDIO, carteiraAtualizada)}*\n\n` +
        `📊 *ATRIBUTOS RECUPERADOS*\n` +
        `😊 Felicidade: ${statusBar(60)}\n` +
        `🍽️ Fome: ${statusBar(60)}\n` +
        `😴 Sono: ${statusBar(60)}\n` +
        `🎈 Alegria: ${statusBar(60)}`,
    }, { quoted: msg });

  } catch (e) {
    console.error('[handleRemedioFilho] Erro:', e.message);
    return enviarMensagemTico(sock, jid, { text: '⚠️ *NÃO FOI POSSÍVEL COMPRAR O REMÉDIO*\n\nNenhuma alteração foi concluída. Tente novamente.' }, { quoted: msg }).catch(() => {});
  }
}

// ─── !renomearfilho ───────────────────────────────────────────────────────────
// Funciona independente de relacionamento ativo e independente de guarda —
// dar nome não depende do cooldown de cuidado, então qualquer um dos pais pode.

async function _aplicarRenome(sock, msg, jid, filho, novoNomeRaw) {
  const novoNome = novoNomeRaw.trim();

  if (!novoNome) {
    return enviarMensagemTico(sock, jid, { text: '⚠️ *NOME INVÁLIDO*\n\nDigite um nome para continuar.' }, { quoted: msg });
  }
  if (novoNome.length > RENOMEAR_MAX_LEN) {
    return enviarMensagemTico(sock, jid, {
      text: `⚠️ *NOME MUITO LONGO*\n\nO nome pode ter até *${RENOMEAR_MAX_LEN} caracteres*.`,
    }, { quoted: msg });
  }
  if (/[\n@]/.test(novoNome)) {
    return enviarMensagemTico(sock, jid, {
      text: '⚠️ *NOME INVÁLIDO*\n\nNão use quebras de linha nem o símbolo "@" no nome.',
    }, { quoted: msg });
  }

  const nomeAntigo = filho.nome;
  filho.nome = novoNome;
  await filho.save();

  const emoji = obterEmojiSexo(filho.sexo);
  return enviarMensagemTico(sock, jid, {
    text: `✅ *NOME ATUALIZADO*\n\n${emoji} *${nomeAntigo}* agora se chama *${novoNome}*!`,
  }, { quoted: msg });
}

async function handleRenomearFilho(sock, msg, jid, args) {
  try {
    const userIds = await resolverIdentidadesRemetente(msg, sock);
    const filhos = await Filho.find(filtroFilhosPorPai(jid, userIds)).sort({ nascidoEm: 1 });

    if (filhos.length === 0) {
      return enviarMensagemTico(sock, jid, { text: '👶 *NENHUM FILHO REGISTRADO*\n\nVocê ainda não tem filhos para renomear.' }, { quoted: msg });
    }

    const texto = (args || '').trim();

    // ── Um único filho: !renomearfilho <novo nome> ────────────────────────────
    if (filhos.length === 1) {
      if (!texto) {
        return enviarMensagemTico(sock, jid, {
          text: `✏️ *COMO RENOMEAR*\n\nUse: *${comandoDoGrupo(msg, 'renomearfilho', '<novo nome>')}*\n\nExemplo: *${comandoDoGrupo(msg, 'renomearfilho', 'Enzo')}*`,
        }, { quoted: msg });
      }
      return _aplicarRenome(sock, msg, jid, filhos[0], texto);
    }

    // ── Vários filhos: !renomearfilho <número> <novo nome> ────────────────────
    const match = texto.match(/^(\d+)\s+(.+)$/);
    if (!match) {
      const lista = filhos.map((f, i) => `  *${i + 1}.* ${f.nome}`).join('\n');
      return enviarMensagemTico(sock, jid, {
        text:
          `✏️ *ESCOLHA QUAL FILHO RENOMEAR*\n\n` +
          `Use: *${comandoDoGrupo(msg, 'renomearfilho', '<número> <novo nome>')}*\n\n` +
          `👨‍👩‍👧‍👦 *SEUS FILHOS*\n\n${lista}`,
      }, { quoted: msg });
    }

    const indice    = parseInt(match[1], 10) - 1;
    const filhoAlvo = filhos[indice];

    if (!filhoAlvo) {
      return enviarMensagemTico(sock, jid, {
        text: `❌ *NÚMERO INVÁLIDO*\n\nUse *${comandoDoGrupo(msg, 'filho')}* para consultar novamente a lista numerada.`,
      }, { quoted: msg });
    }

    return _aplicarRenome(sock, msg, jid, filhoAlvo, match[2]);

  } catch (e) {
    console.error('[handleRenomearFilho] Erro:', e.message);
    return enviarMensagemTico(sock, jid, { text: '⚠️ *NÃO FOI POSSÍVEL RENOMEAR*\n\nO nome permaneceu o mesmo. Tente novamente.' }, { quoted: msg }).catch(() => {});
  }
}

// ─── DECAY DOS ATRIBUTOS (a cada 6 horas, via scheduler) ─────────────────────
async function decayFilhos() {
  try {
    const result = await Filho.updateMany({}, [
      {
        $set: {
          felicidade: { $max: [0, { $subtract: ['$felicidade', 10] }] },
          fome:       { $max: [0, { $subtract: ['$fome', 15] }] },
          sono:       { $max: [0, { $subtract: ['$sono', 10] }] },
          alegria:    { $max: [0, { $subtract: ['$alegria', 10] }] },
        },
      },
    ]);

    // Marca como doente quem ficou com felicidade 0
    await Filho.updateMany(
      { felicidade: 0, doente: false },
      { $set: { doente: true } }
    );

    console.log(`[Filhos] Decay aplicado em ${result.modifiedCount} filho(s).`);
  } catch (e) {
    console.error('[Filhos] Erro no decay:', e.message);
  }
}

// ─── SCHEDULER ────────────────────────────────────────────────────────────────
function initFilhosScheduler() {
  // Decay a cada 6 horas
  setInterval(decayFilhos, 6 * 60 * 60 * 1000);
  console.log('[FilhosScheduler] Iniciado.');
}

module.exports = {
  handleTentarFilho,
  handleAdotarFilho,
  handleVerFilho,
  handleFamilia,
  handleCuidarFilho,
  handleRemedioFilho,
  handleRenomearFilho,
  initFilhosScheduler,
  _normalizarListaJids: normalizarListaJids,
  _obterMencoesMensagem: obterMencoesMensagem,
  _obterEmojiSexo: obterEmojiSexo,
  _identidadesSeSobrepoem: identidadesSeSobrepoem,
  _avaliarParticipacaoPedidoAdocao: avaliarParticipacaoPedidoAdocao,
  _obterPrefixoComando: obterPrefixoComando,
  _filtroFilhos: filtroFilhos,
  _filtroFilhosPorPai: filtroFilhosPorPai,
  _selecionarConviteAdocao: selecionarConviteAdocao,
};