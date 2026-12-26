'use strict';

const sharp = require('sharp');
const natalServicePadrao = require('../../services/natal/natal.service');
const natalRendererPadrao = require('../../services/natal/natal.renderer');
const presentesServicePadrao = require('../../services/natal/natal.presentes');
const {
  MAX_PARTICIPANTES_VISIVEIS,
  MAX_FOTO_BYTES,
  MAX_TOTAL_FOTOS_BYTES,
} = require('../../services/natal/natal.renderer');
const { obterFotoPerfil } = require('../utilidade/perfil');
const { resolvePhoneAndJid, isGroupJid } = require('../../utils/identity');
const { isValidGroupPrefix } = require('../../utils/config/prefixos');

const CACHE_FOTOS_TTL_MS = 5 * 60 * 1000;
const CACHE_FOTOS_MAX = 100;
const CACHE_FOTOS = new Map();
const MAX_FOTO_ORIGEM_BYTES = 320 * 1024;
const MAX_FOTO_NATAL_BYTES = Math.min(
  10 * 1024,
  Math.floor(MAX_TOTAL_FOTOS_BYTES / Math.max(1, MAX_PARTICIPANTES_VISIVEIS)),
);
const OPCOES_COMPRESSAO_FOTO = Object.freeze([
  { tamanho: 96, qualidade: 68 },
  { tamanho: 80, qualidade: 60 },
  { tamanho: 72, qualidade: 52 },
]);

async function compactarFotoNatal(buffer) {
  if (
    !Buffer.isBuffer(buffer) ||
    buffer.length < 12 ||
    buffer.length > MAX_FOTO_ORIGEM_BYTES
  ) return null;

  for (const opcao of OPCOES_COMPRESSAO_FOTO) {
    try {
      const compactada = await sharp(buffer, {
        failOn: 'none',
        limitInputPixels: 20_000_000,
      })
        .rotate()
        .resize(opcao.tamanho, opcao.tamanho, {
          fit: 'cover',
          position: 'attention',
          withoutEnlargement: true,
        })
        .flatten({ background: '#ffffff' })
        .jpeg({ quality: opcao.qualidade, mozjpeg: true, chromaSubsampling: '4:2:0' })
        .toBuffer();

      if (
        compactada.length > 0 &&
        compactada.length <= MAX_FOTO_NATAL_BYTES &&
        compactada.length <= MAX_FOTO_BYTES
      ) return compactada;
    } catch {
      // Uma imagem corrompida ou não suportada continua a usar o avatar de iniciais.
      return null;
    }
  }

  return null;
}

function limparCacheFotos(agora = Date.now()) {
  for (const [chave, entrada] of CACHE_FOTOS) {
    if (!entrada || entrada.expiraEm <= agora) CACHE_FOTOS.delete(chave);
  }
  while (CACHE_FOTOS.size > CACHE_FOTOS_MAX) {
    const primeiraChave = CACHE_FOTOS.keys().next().value;
    if (!primeiraChave) break;
    CACHE_FOTOS.delete(primeiraChave);
  }
}

async function mapearComConcorrencia(itens, limite, callback) {
  const resultados = new Array(itens.length);
  let proximoIndice = 0;
  const quantidadeWorkers = Math.min(Math.max(1, limite), itens.length);

  await Promise.all(Array.from({ length: quantidadeWorkers }, async () => {
    while (true) {
      const indice = proximoIndice++;
      if (indice >= itens.length) return;
      resultados[indice] = await callback(itens[indice], indice);
    }
  }));

  return resultados;
}

function eventoNatalAtivo(evento, agora = new Date()) {
  if (!evento || evento.status !== 'ativo') return false;
  const timestampAtual = new Date(agora).getTime();
  const inicio = evento.dataInicio ? new Date(evento.dataInicio).getTime() : 0;
  const fim = evento.dataFim ? new Date(evento.dataFim).getTime() : null;
  if (!Number.isFinite(timestampAtual)) return false;
  if (Number.isFinite(inicio) && inicio > timestampAtual) return false;
  if (fim !== null && (!Number.isFinite(fim) || fim <= timestampAtual)) return false;
  return true;
}

function parsearDataIsoComFuso(valor) {
  const texto = String(valor || '').trim();
  const correspondencia = texto.match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(Z|([+-])(\d{2}):(\d{2}))$/iu,
  );
  if (!correspondencia) return null;

  const [, ano, mes, dia, hora, minuto, segundo = '00', zona, sinal, offsetHora, offsetMinuto] = correspondencia;
  const dataCalendario = new Date(ano + '-' + mes + '-' + dia + 'T00:00:00.000Z');
  if (
    Number.isNaN(dataCalendario.getTime()) ||
    dataCalendario.toISOString().slice(0, 10) !== ano + '-' + mes + '-' + dia
  ) return null;

  if (
    Number(hora) > 23 ||
    Number(minuto) > 59 ||
    Number(segundo) > 59
  ) return null;

  if (zona.toUpperCase() !== 'Z') {
    const horasDeslocamento = Number(offsetHora);
    const minutosDeslocamento = Number(offsetMinuto);
    if (
      horasDeslocamento > 14 ||
      minutosDeslocamento > 59 ||
      (horasDeslocamento === 14 && minutosDeslocamento !== 0) ||
      (sinal !== '+' && sinal !== '-')
    ) return null;
  }

  const data = new Date(texto);
  return Number.isNaN(data.getTime()) ? null : data;
}

function formatarDataUtc(valor) {
  const data = valor ? new Date(valor) : null;
  return data && !Number.isNaN(data.getTime()) ? data.toISOString() : 'não definida';
}

function criarHandlerNatal({
  natalService = natalServicePadrao,
  natalRenderer = natalRendererPadrao,
  presentesService = presentesServicePadrao,
  obterFotoPerfilFn = obterFotoPerfil,
  resolverTelefoneFn = resolvePhoneAndJid,
  now = () => new Date(),
  logger = console,
} = {}) {
  if (!natalService || typeof natalService.obterEventoGrupo !== 'function') {
    throw new TypeError('O handler de Natal precisa do serviço de eventos.');
  }
  if (!natalRenderer || typeof natalRenderer.enviarArvore !== 'function') {
    throw new TypeError('O handler de Natal precisa do renderizador.');
  }
  if (!presentesService || typeof presentesService.resgatarPresente !== 'function') {
    throw new TypeError('O handler de Natal precisa do serviço de presentes.');
  }

  async function garantirEvento(idGrupo) {
    let evento = await natalService.obterEventoGrupo(idGrupo);
    if (evento) return evento;

    const criacao = await natalService.criarEventoGrupo({
      idGrupo,
      dataInicio: now(),
      status: 'ativo',
    });

    if (!criacao?.ok || !criacao.evento) {
      evento = await natalService.obterEventoGrupo(idGrupo);
      if (evento) return evento;
      throw new Error('Não foi possível inicializar o evento de Natal.');
    }

    return criacao.evento;
  }

  async function obterFotoParticipante(sock, participante) {
    const id = String(participante?.idWhatsApp || '').trim();
    if (!id) return null;

    const agora = Date.now();
    limparCacheFotos(agora);
    const cache = CACHE_FOTOS.get(id);
    if (cache && cache.expiraEm > agora) return cache.fotoBuffer;

    let fotoBuffer = null;
    try {
      const info = await resolverTelefoneFn(id, sock);
      const userInfo = {
        ...(info && typeof info === 'object' ? info : {}),
        jid: id,
      };
      const foto = await obterFotoPerfilFn(sock, userInfo, id, undefined, ['image', 'preview']);
      if (Buffer.isBuffer(foto?.buffer)) {
        fotoBuffer = await compactarFotoNatal(foto.buffer);
      }
    } catch (error) {
      logger?.warn?.('[Natal] Não foi possível obter a fotografia de um participante:', error?.message || error);
    }

    CACHE_FOTOS.set(id, {
      fotoBuffer,
      expiraEm: agora + CACHE_FOTOS_TTL_MS,
    });
    limparCacheFotos(agora);
    return fotoBuffer;
  }

  async function obterParticipantesComFotos(sock, idGrupo, participantesBase = null) {
    const participantes = Array.isArray(participantesBase)
      ? participantesBase
      : await natalService.listarEnfeites(idGrupo);
    const visiveis = participantes.slice(0, MAX_PARTICIPANTES_VISIVEIS);

    const participantesComFotos = await mapearComConcorrencia(visiveis, 4, async participante => {
      const fotoBuffer = await obterFotoParticipante(sock, participante);
      return {
        ...participante,
        fotoBuffer,
      };
    });

    return {
      participantes: participantesComFotos,
      totalEnfeites: Math.max(
        Number(participantes.length) || 0,
        Number((await natalService.obterEventoGrupo(idGrupo))?.totalEnfeites) || 0,
      ),
    };
  }

  async function obterNomeGrupo(sock, idGrupo) {
    try {
      const metadata = await sock.groupMetadata(idGrupo);
      return String(metadata?.subject || metadata?.name || 'NOSSO GRUPO');
    } catch (error) {
      logger?.warn?.('[Natal] Não foi possível consultar o nome do grupo:', error?.message || error);
      return 'NOSSO GRUPO';
    }
  }

  async function enviarArvoreAtualizada(sock, msg, idGrupo, legenda) {
    const evento = await garantirEvento(idGrupo);
    const [participantes, grupoNome] = await Promise.all([
      natalService.listarEnfeites(idGrupo),
      obterNomeGrupo(sock, idGrupo),
    ]);
    const totalEnfeites = Math.max(
      Number(participantes.length) || 0,
      Number(evento?.totalEnfeites) || 0,
    );

    return natalRenderer.enviarArvore(
      sock,
      idGrupo,
      {
        evento,
        grupoNome,
        participantes,
        totalEnfeites,
      },
      {
        quoted: msg,
        caption: legenda,
        // As fotos só são consultadas se a assinatura da árvore mudou.
        // Sem novos participantes, o renderer envia o PNG anterior.
        resolverParticipantes: () => obterParticipantesComFotos(sock, idGrupo, participantes),
      },
    );
  }

  async function responderTexto(sock, msg, idGrupo, texto) {
    return sock.sendMessage(idGrupo, { text: texto }, msg ? { quoted: msg } : undefined);
  }

  async function validarContextoGrupo(sock, msg, idGrupo, remetente) {
    if (!isGroupJid(idGrupo)) {
      await responderTexto(sock, msg, idGrupo, '🎄 Este evento funciona dentro dos grupos. Usa o comando numa conversa de grupo.');
      return false;
    }
    if (!remetente) {
      await responderTexto(sock, msg, idGrupo, '⚠️ Não consegui identificar a tua conta do WhatsApp. Tenta novamente.');
      return false;
    }
    return true;
  }

  async function handleArvore(sock, msg, idGrupo, remetente) {
    if (!await validarContextoGrupo(sock, msg, idGrupo, remetente)) return false;

    try {
      const evento = await garantirEvento(idGrupo);
      const legenda = evento?.status === 'encerrado'
        ? '🎄 ÁRVORE DE NATAL FINALIZADA! Esta é a imagem definitiva do grupo.'
        : [
          '🎄 *ÁRVORE DE NATAL DO TICO*',
          '✨ Uma árvore colectiva, feita por todos nós!',
          'Cada participante deixa sua marca e ajuda a tornar este Natal ainda mais especial.',
          '',
          '🎅 *COMANDOS DO EVENTO*',
          '🌲 `!arvore` — Ver a árvore de Natal.',
          '✨ `!enfeite` — Adicionar seu enfeite.',
          '🎁 `!presente` — Resgatar seu presente.',
          '',
          '🎄 *Vamos encher nossa árvore de alegria!* ❤️',
        ].join('\n');
      await enviarArvoreAtualizada(sock, msg, idGrupo, legenda);
      if (evento?.status === 'encerrado' && evento?.motivoEncerramento === 'prazo') {
        try {
          await natalService.marcarAnuncioEncerramentoEnviado?.(idGrupo);
        } catch (errorMarcacao) {
          logger?.warn?.('[Natal] Não foi possível marcar o aviso de encerramento:', errorMarcacao?.message || errorMarcacao);
        }
      }
      return true;
    } catch (error) {
      logger?.error?.('[Natal] Falha ao apresentar a árvore:', error?.message || error);
      await responderTexto(
        sock,
        msg,
        idGrupo,
        '⚠️ Não consegui gerar a árvore de Natal agora. Tenta novamente em instantes.',
      );
      return false;
    }
  }

  async function handleArvoreAdministrativo(
    sock,
    msg,
    idGrupo,
    remetente,
    argumentos,
    isAdmin = false,
    prefixo = '!',
  ) {
    if (!await validarContextoGrupo(sock, msg, idGrupo, remetente)) return false;
    if (!isAdmin) {
      await responderTexto(sock, msg, idGrupo, '⛔ Apenas administradores do grupo podem gerir o período da árvore de Natal.');
      return false;
    }

    const [acao, ...parametros] = String(argumentos || '').trim().split(/\s+/u);
    const subcomando = String(acao || '').toLowerCase();
    const prefixoValido = isValidGroupPrefix(prefixo) ? prefixo : '!';
    const comandoArvore = prefixoValido + 'arvore';

    try {
      if (subcomando === 'periodo') {
        if (parametros.length !== 2 || typeof natalService.atualizarPeriodoEventoGrupo !== 'function') {
          await responderTexto(
            sock,
            msg,
            idGrupo,
            [
              '⚙️ *DEFINIR PERÍODO DA ÁRVORE*',
              'Usa: *' + comandoArvore + ' periodo <início ISO> <fim ISO>*',
              'Exemplo: *' + comandoArvore + ' periodo 2027-01-01T00:00:00-04:00 2027-01-02T00:00:00-04:00*',
              'As duas datas precisam incluir o fuso horário (Z ou ±HH:MM).',
            ].join('\n'),
          );
          return false;
        }

        const dataInicio = parsearDataIsoComFuso(parametros[0]);
        const dataFim = parsearDataIsoComFuso(parametros[1]);
        if (!dataInicio || !dataFim) {
          await responderTexto(sock, msg, idGrupo, '⚠️ Data inválida. Usa o formato ISO 8601 com fuso horário, por exemplo: *2027-01-01T00:00:00-04:00*.');
          return false;
        }

        const resultado = await natalService.atualizarPeriodoEventoGrupo({
          idGrupo,
          dataInicio,
          dataFim,
        });
        if (!resultado?.ok) {
          const mensagens = {
            PERIODO_INVALIDO: 'A data final precisa ser posterior à data inicial.',
            DATA_FIM_PASSADA: 'A data final precisa estar no futuro.',
            EVENTO_JA_INICIADO: 'A árvore já tem participantes; não é possível alterar a data de início. Ainda podes ajustar a data final mantendo o início actual.',
            EVENTO_ALTERADO_SIMULTANEAMENTE: 'Uma participação ocorreu enquanto o período era alterado. Consulta ' + comandoArvore + ' status e tenta novamente com o início actual.',
            EVENTO_ENCERRADO: 'Este evento já foi encerrado e não pode ser reaberto.',
          };
          await responderTexto(
            sock,
            msg,
            idGrupo,
            '⚠️ ' + (mensagens[resultado?.motivo] || 'Não foi possível actualizar o período da árvore.'),
          );
          return false;
        }

        await responderTexto(
          sock,
          msg,
          idGrupo,
          [
            '✅ *PERÍODO DA ÁRVORE ACTUALIZADO!*',
            'Início: *' + formatarDataUtc(resultado.evento?.dataInicio) + '* (UTC)',
            'Fim: *' + formatarDataUtc(resultado.evento?.dataFim) + '* (UTC)',
            'A participação será bloqueada automaticamente após a data final.',
          ].join('\n'),
        );
        return true;
      }

      if (subcomando === 'encerrar') {
        if (parametros.length || typeof natalService.encerrarEventoGrupo !== 'function') {
          await responderTexto(sock, msg, idGrupo, 'Usa apenas *' + comandoArvore + ' encerrar* para finalizar a árvore.');
          return false;
        }

        const resultado = await natalService.encerrarEventoGrupo({ idGrupo, motivo: 'manual' });
        if (!resultado?.ok) {
          const mensagem = resultado?.motivo === 'EVENTO_NAO_ENCONTRADO'
            ? 'Ainda não existe uma árvore iniciada neste grupo.'
            : 'Não consegui encerrar a árvore agora.';
          await responderTexto(sock, msg, idGrupo, '⚠️ ' + mensagem);
          return false;
        }

        const total = Number(resultado.evento?.totalEnfeitesFinal ?? resultado.evento?.totalEnfeites) || 0;
        await enviarArvoreAtualizada(
          sock,
          msg,
          idGrupo,
          '🎄 ÁRVORE DE NATAL FINALIZADA! Participaram ' + total + ' pessoa(s). Obrigado por construírem esta árvore juntos.',
        );
        return true;
      }

      if (subcomando === 'status') {
        if (parametros.length) {
          await responderTexto(sock, msg, idGrupo, 'Usa apenas *' + comandoArvore + ' status* para consultar o período.');
          return false;
        }
        const evento = await natalService.obterEventoGrupo(idGrupo);
        if (!evento) {
          await responderTexto(sock, msg, idGrupo, '🎄 Ainda não existe um período de Natal configurado neste grupo.');
          return true;
        }
        const agendada = evento.status === 'ativo' && new Date(evento.dataInicio).getTime() > new Date(now()).getTime();
        const estado = evento.status === 'encerrado' ? 'ENCERRADA' : (agendada ? 'AGENDADA' : 'ACTIVA');
        const total = Number(evento.totalEnfeitesFinal ?? evento.totalEnfeites) || 0;
        await responderTexto(
          sock,
          msg,
          idGrupo,
          [
            '🎄 *ESTADO DA ÁRVORE DE NATAL*',
            'Estado: *' + estado + '*',
            'Início: *' + formatarDataUtc(evento.dataInicio) + '* (UTC)',
            'Fim: *' + formatarDataUtc(evento.dataFim) + '* (UTC)',
            'Participações: *' + total + '*',
            evento.status === 'encerrado' ? 'Encerramento: *' + formatarDataUtc(evento.encerradoEm) + '* (UTC)' : '',
          ].filter(Boolean).join('\n'),
        );
        return true;
      }

      await responderTexto(
        sock,
        msg,
        idGrupo,
        [
          '⚙️ *GESTÃO DA ÁRVORE DE NATAL*',
          '*' + comandoArvore + '* — ver a árvore',
          '*' + comandoArvore + ' status* — consultar o período',
          '*' + comandoArvore + ' periodo <início ISO> <fim ISO>* — definir as datas',
          '*' + comandoArvore + ' encerrar* — finalizar a árvore',
        ].join('\n'),
      );
      return false;
    } catch (error) {
      logger?.error?.('[Natal] Falha na gestão administrativa da árvore:', error?.message || error);
      await responderTexto(sock, msg, idGrupo, '⚠️ Não consegui concluir esta operação administrativa. Tenta novamente em instantes.');
      return false;
    }
  }

  async function handleEnfeite(sock, msg, idGrupo, remetente, aliases = [], nome = '') {
    if (!await validarContextoGrupo(sock, msg, idGrupo, remetente)) return false;

    try {
      await garantirEvento(idGrupo);
      const resultado = await natalService.registrarEnfeite({
        idGrupo,
        idWhatsApp: remetente,
        aliases,
        nome: nome || msg?.pushName || 'Participante',
      });

      if (!resultado?.ok) {
        const mensagem = resultado?.motivo === 'EVENTO_ENCERRADO'
          ? '🎄 O período de participação nesta árvore já foi encerrado.'
          : (resultado?.motivo === 'EVENTO_NAO_INICIADO'
            ? '🎄 A participação nesta árvore ainda não começou. Consulta o período com um administrador.'
            : '⚠️ Não consegui registar o teu enfeite. Tenta novamente.');
        await responderTexto(sock, msg, idGrupo, mensagem);
        return false;
      }

      const legenda = resultado.criado
        ? '🎄 O teu enfeite foi adicionado à árvore! Obrigado por participar.'
        : '🎄 Já fazes parte da árvore! A tua participação continua registada.';

      await enviarArvoreAtualizada(sock, msg, idGrupo, legenda);
      return true;
    } catch (error) {
      logger?.error?.('[Natal] Falha ao adicionar enfeite:', error?.message || error);
      await responderTexto(
        sock,
        msg,
        idGrupo,
        '⚠️ Não consegui adicionar o teu enfeite agora. Tenta novamente em instantes.',
      );
      return false;
    }
  }

  async function processarAnunciosEncerramentoPendentes(sock, limite = 50) {
    if (!sock || typeof sock.sendMessage !== 'function') {
      return { ignorado: true, motivo: 'SOCKET_INVALIDO', encontrados: 0, enviados: 0, falhas: 0 };
    }
    if (
      typeof natalService.encerrarEventosVencidos !== 'function' ||
      typeof natalService.listarAnunciosEncerramentoPendentes !== 'function' ||
      typeof natalService.marcarAnuncioEncerramentoEnviado !== 'function'
    ) {
      return { ignorado: true, motivo: 'SERVICO_INCOMPLETO', encontrados: 0, enviados: 0, falhas: 0 };
    }

    const resumoFechamento = await natalService.encerrarEventosVencidos(limite);
    const pendentes = await natalService.listarAnunciosEncerramentoPendentes(limite);
    let enviados = 0;
    let falhas = 0;

    for (const evento of pendentes) {
      const idGrupo = String(evento?.idGrupo || '');
      if (!isGroupJid(idGrupo)) {
        falhas += 1;
        continue;
      }

      try {
        const total = Number(evento.totalEnfeitesFinal ?? evento.totalEnfeites) || 0;
        await enviarArvoreAtualizada(
          sock,
          null,
          idGrupo,
          '🎄 *A ÁRVORE DE NATAL FOI FINALIZADA!*\n' +
            'O período de participação terminou. Participaram ' + total +
            ' pessoa(s). Obrigado por construírem esta árvore juntos! ❤️',
        );

        const marcacao = await natalService.marcarAnuncioEncerramentoEnviado(idGrupo);
        if (!marcacao?.ok) {
          throw new Error('A árvore foi enviada, mas o registo do aviso não pôde ser confirmado.');
        }
        enviados += 1;
      } catch (error) {
        falhas += 1;
        logger?.error?.(
          '[Natal] Falha ao anunciar o encerramento do grupo ' + idGrupo + ':',
          error?.message || error,
        );
      }
    }

    return {
      encontrados: pendentes.length,
      encerrados: Number(resumoFechamento?.encerrados) || 0,
      enviados,
      falhas,
    };
  }

  async function handlePresente(
    sock,
    msg,
    idGrupo,
    remetente,
    aliases = [],
    nome = '',
    prefixo = '!',
    fallbackRelacionamento = null,
  ) {
    let evento = null;
    try {
      evento = await natalService.obterEventoGrupo(idGrupo);
    } catch (error) {
      logger?.warn?.('[Natal] Não foi possível consultar o evento antes do resgate:', error?.message || error);
      await responderTexto(
        sock,
        msg,
        idGrupo,
        '⚠️ Não consegui verificar o evento de Natal agora. O teu presente não foi resgatado. Tenta novamente em instantes.',
      );
      return false;
    }

    if (!eventoNatalAtivo(evento, now())) {
      return typeof fallbackRelacionamento === 'function'
        ? fallbackRelacionamento()
        : false;
    }

    if (!await validarContextoGrupo(sock, msg, idGrupo, remetente)) return false;

    try {
      const participante = await natalService.obterEnfeite({
        idGrupo,
        idWhatsApp: remetente,
        aliases,
      });

      if (!participante) {
        await responderTexto(
          sock,
          msg,
          idGrupo,
          '🎄 Ainda não tens um enfeite nesta árvore. Usa *' + prefixo + 'enfeite* primeiro para participar e depois resgatar o teu presente.',
        );
        return false;
      }

      const resultado = await presentesService.resgatarPresente({
        idGrupo,
        idWhatsApp: participante.idWhatsApp || remetente,
        aliases: participante.identidades || aliases,
        nome: participante.nome || nome || msg?.pushName || 'Participante',
      });

      if (!resultado?.ok || !resultado.recompensa) {
        await responderTexto(
          sock,
          msg,
          idGrupo,
          '⚠️ Não consegui confirmar o teu presente de Natal. Nenhum segundo resgate será iniciado; tenta novamente em instantes.',
        );
        return false;
      }

      const recompensa = resultado.recompensa;
      const texto = resultado.jaResgatado
        ? [
            '🎁 *O TEU PRESENTE JÁ FOI RESGATADO!*',
            '',
            recompensa.emoji + ' *' + recompensa.nome + '*',
            'Este item já foi entregue ao teu inventário. Não será creditado novamente.',
          ].join('\n')
        : [
            '🎄 *FELIZ NATAL!*',
            '',
            '🎁 O Tico preparou um presente surpresa para ti:',
            recompensa.emoji + ' *' + recompensa.nome + '*',
            '',
            '✅ O item foi adicionado ao teu inventário!',
          ].join('\n');

      await responderTexto(sock, msg, idGrupo, texto);
      return true;
    } catch (error) {
      logger?.error?.('[Natal] Falha no resgate do presente:', error?.message || error);
      await responderTexto(
        sock,
        msg,
        idGrupo,
        '⚠️ Não consegui finalizar o teu presente agora. O Tico vai preservar o registo do resgate para evitar uma entrega duplicada. Tenta novamente em instantes.',
      );
      return false;
    }
  }

  async function handleCommand(
    sock,
    msg,
    idGrupo,
    remetente,
    aliases,
    nome,
    comando,
    argumentos = '',
    isAdmin = false,
    prefixo = '!',
  ) {
    if (comando === 'arvore') {
      return String(argumentos || '').trim()
        ? handleArvoreAdministrativo(sock, msg, idGrupo, remetente, argumentos, isAdmin, prefixo)
        : handleArvore(sock, msg, idGrupo, remetente);
    }
    if (comando === 'enfeite') {
      return handleEnfeite(sock, msg, idGrupo, remetente, aliases, nome);
    }
    return false;
  }

  return {
    garantirEvento,
    obterFotoParticipante,
    obterParticipantesComFotos,
    enviarArvoreAtualizada,
    handleArvore,
    handleArvoreAdministrativo,
    handleEnfeite,
    processarAnunciosEncerramentoPendentes,
    handlePresente,
    handleCommand,
  };
}

const handler = criarHandlerNatal();

module.exports = {
  eventoNatalAtivo,
  parsearDataIsoComFuso,
  formatarDataUtc,
  CACHE_FOTOS_TTL_MS,
  CACHE_FOTOS_MAX,
  MAX_FOTO_ORIGEM_BYTES,
  MAX_FOTO_NATAL_BYTES,
  compactarFotoNatal,
  limparCacheFotos,
  mapearComConcorrencia,
  criarHandlerNatal,
  ...handler,
};
