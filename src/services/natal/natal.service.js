'use strict';

const ExtraStatePadrao = require('../../models/ExtraState');
const {
  normalizarJid,
  normalizarJidUsuario,
  isGroupJid,
  resolvePhoneAndJid,
  resolveIdentityAliases,
  resolveCanonicalUserId,
  validarNomeExibicao,
} = require('../../utils/identity');
const { normalizarData: normalizarDataCentral } = require('../../utils/config/tempo');

const TIPO_EVENTO = 'evento_natal';
const TIPO_PARTICIPANTE = 'participante_natal';
const PREFIXO_EVENTO = 'natal:grupo:v1:';
const PREFIXO_PARTICIPANTE = 'natal:participante:v1:';
const STATUS_EVENTO = new Set(['ativo', 'rascunho', 'encerrado']);

function criarChaveEventoGrupo(idGrupo) {
  return PREFIXO_EVENTO + encodeURIComponent(idGrupo);
}

function criarChaveParticipante(idGrupo, idWhatsApp) {
  return PREFIXO_PARTICIPANTE +
    encodeURIComponent(idGrupo) + ':' +
    encodeURIComponent(idWhatsApp);
}

function normalizarData(valor, fallback = null) {
  if (valor === null || valor === undefined) return fallback;
  try {
    // Mantém a semântica de fallback do serviço, delegando a validação
    // da data ao normalizador oficial partilhado pelo Tico.
    const data = normalizarDataCentral(valor);
    // Preserva o comportamento anterior: nunca partilha a mesma instância
    // Date recebida pelo chamador com o estado persistido do evento.
    return new Date(data.getTime());
  } catch {
    return null;
  }
}

function normalizarNomeParticipante(valor) {
  const nome = String(valor || '')
    .replace(/[\u0000-\u001f\u007f]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, 80);
  return validarNomeExibicao(nome) || '';
}

function foiModificado(resultado) {
  return Number(resultado?.modifiedCount ?? resultado?.nModified ?? 0) > 0;
}

function foiInserido(resultado) {
  return Number(resultado?.upsertedCount ?? (resultado?.upsertedId ? 1 : 0)) > 0;
}

function criarServicoNatal({
  ExtraState = ExtraStatePadrao,
  normalizarJidFn = normalizarJid,
  normalizarJidUsuarioFn = normalizarJidUsuario,
  isGroupJidFn = isGroupJid,
  resolvePhoneAndJidFn = resolvePhoneAndJid,
  resolveIdentityAliasesFn = resolveIdentityAliases,
  resolveCanonicalUserIdFn = resolveCanonicalUserId,
  now = () => new Date(),
  logger = console,
} = {}) {
  if (!ExtraState) throw new TypeError('O serviço de Natal precisa do modelo ExtraState.');

  function validarGrupo(idGrupo) {
    const normalizado = normalizarJidFn(idGrupo);
    return normalizado && isGroupJidFn(normalizado) ? normalizado : null;
  }

  async function resolverIdentidade(idWhatsApp, aliases = []) {
    const principal = normalizarJidUsuarioFn(idWhatsApp);
    if (!principal) return null;

    const entradas = [...new Set([
      principal,
      ...(Array.isArray(aliases) ? aliases : [aliases])
        .map(normalizarJidUsuarioFn)
        .filter(Boolean),
    ])];

    let aliasesResolvidos = entradas;
    try {
      const encontrados = await resolveIdentityAliasesFn(entradas);
      if (Array.isArray(encontrados)) {
        aliasesResolvidos = encontrados.map(normalizarJidUsuarioFn).filter(Boolean);
      }
    } catch {
      // A identidade principal validada continua utilizável sem a expansão de aliases.
    }

    let info = null;
    try {
      info = await resolvePhoneAndJidFn(principal);
    } catch {
      // Mantém o JID normalizado recebido quando a consulta PN/LID falhar.
    }

    const identidadeBase = normalizarJidUsuarioFn(info?.resolvedJid) ||
      normalizarJidUsuarioFn(info?.pnJid) ||
      principal;
    const canonico = normalizarJidUsuarioFn(
      await resolveCanonicalUserIdFn(identidadeBase),
    ) || identidadeBase;

    return {
      idWhatsApp: canonico,
      identidades: [...new Set([
        ...entradas,
        ...aliasesResolvidos,
        normalizarJidUsuarioFn(info?.resolvedJid),
        normalizarJidUsuarioFn(info?.pnJid),
        normalizarJidUsuarioFn(info?.lidJid),
        canonico,
      ].filter(Boolean))],
    };
  }

  async function finalizarEventoInterno(grupo, motivo, encerradoEm) {
    const chave = criarChaveEventoGrupo(grupo);
    const dataEncerramento = normalizarData(encerradoEm, normalizarData(now()));

    // Compare-and-set: se uma participação incrementar o contador durante o
    // encerramento, a tentativa falha e é repetida com o total mais recente.
    for (let tentativa = 0; tentativa < 3; tentativa += 1) {
      const documentoAtual = await ExtraState.findById(chave).lean();
      const eventoAtual = documentoAtual?.value?.tipo === TIPO_EVENTO
        ? documentoAtual.value
        : null;
      if (!eventoAtual) return { ok: false, motivo: 'EVENTO_NAO_ENCONTRADO' };
      if (eventoAtual.status === 'encerrado') {
        return { ok: true, encerrado: false, jaEncerrado: true, evento: eventoAtual };
      }
      if (eventoAtual.status !== 'ativo') {
        return { ok: false, motivo: 'STATUS_INVALIDO', evento: eventoAtual };
      }

      const fimAtual = normalizarData(eventoAtual.dataFim);
      if (
        motivo === 'prazo' &&
        (!fimAtual || fimAtual.getTime() > dataEncerramento.getTime())
      ) {
        return { ok: false, motivo: 'PRAZO_ATUALIZADO', evento: eventoAtual };
      }

      const totalEnfeitesFinal = Number.isSafeInteger(Number(eventoAtual.totalEnfeites)) &&
        Number(eventoAtual.totalEnfeites) >= 0
        ? Number(eventoAtual.totalEnfeites)
        : 0;
      const filtroEncerramento = {
        _id: chave,
        'value.tipo': TIPO_EVENTO,
        'value.status': 'ativo',
        'value.totalEnfeites': totalEnfeitesFinal,
      };
      if (motivo === 'prazo') {
        filtroEncerramento['value.dataFim'] = { $lte: dataEncerramento };
      }
      const resultado = await ExtraState.updateOne(
        filtroEncerramento,
        {
          $set: {
            'value.status': 'encerrado',
            'value.encerradoEm': dataEncerramento,
            'value.motivoEncerramento': motivo,
            'value.totalEnfeitesFinal': totalEnfeitesFinal,
            'value.atualizadoEm': dataEncerramento,
          },
        },
      );

      if (foiModificado(resultado)) {
        const documentoFinal = await ExtraState.findById(chave).lean();
        return {
          ok: Boolean(documentoFinal?.value?.status === 'encerrado'),
          encerrado: true,
          jaEncerrado: false,
          evento: documentoFinal?.value || null,
        };
      }
    }

    const documentoFinal = await ExtraState.findById(chave).lean();
    const eventoFinal = documentoFinal?.value?.tipo === TIPO_EVENTO ? documentoFinal.value : null;
    if (eventoFinal?.status === 'encerrado') {
      return { ok: true, encerrado: false, jaEncerrado: true, evento: eventoFinal };
    }
    return { ok: false, motivo: 'CONFLITO_ENCERRAMENTO', evento: eventoFinal };
  }

  async function obterEventoGrupo(idGrupo) {
    const grupo = validarGrupo(idGrupo);
    if (!grupo) return null;

    const documento = await ExtraState.findById(criarChaveEventoGrupo(grupo)).lean();
    if (documento?.value?.tipo !== TIPO_EVENTO || documento.value.idGrupo !== grupo) return null;

    const evento = documento.value;
    const agora = normalizarData(now());
    const fim = normalizarData(evento.dataFim);
    if (evento.status === 'ativo' && agora && fim && fim.getTime() <= agora.getTime()) {
      const fechamento = await finalizarEventoInterno(grupo, 'prazo', agora);
      return fechamento.evento || evento;
    }

    return evento;
  }

  async function criarEventoGrupo({
    idGrupo,
    dataInicio,
    dataFim = null,
    status = 'ativo',
  } = {}) {
    const grupo = validarGrupo(idGrupo);
    if (!grupo) return { ok: false, motivo: 'GRUPO_INVALIDO' };
    if (!STATUS_EVENTO.has(status)) return { ok: false, motivo: 'STATUS_INVALIDO' };

    const agora = normalizarData(now());
    const inicio = normalizarData(dataInicio, agora);
    const fim = normalizarData(dataFim);
    if (!agora || !inicio || (dataFim !== null && dataFim !== undefined && !fim)) {
      return { ok: false, motivo: 'DATA_INVALIDA' };
    }
    if (fim && fim <= inicio) return { ok: false, motivo: 'PERIODO_INVALIDO' };

    const eventoInicial = {
      tipo: TIPO_EVENTO,
      versao: 1,
      idGrupo: grupo,
      status,
      dataInicio: inicio,
      dataFim: fim,
      totalEnfeites: 0,
      criadoEm: agora,
      atualizadoEm: agora,
    };

    let resultado = null;
    try {
      resultado = await ExtraState.updateOne(
        { _id: criarChaveEventoGrupo(grupo) },
        { $setOnInsert: { value: eventoInicial } },
        { upsert: true },
      );
    } catch (error) {
      // Duas pessoas podem abrir a árvore ao mesmo tempo. Se a outra
      // requisição gravou o mesmo _id primeiro, basta recuperar o evento
      // já criado; qualquer outro erro continua a ser propagado.
      if (error?.code !== 11000) throw error;
    }

    const evento = await obterEventoGrupo(grupo);
    if (!evento) return { ok: false, motivo: 'FALHA_AO_CRIAR_EVENTO' };
    return { ok: true, criado: foiInserido(resultado), evento };
  }

  async function atualizarPeriodoEventoGrupo({
    idGrupo,
    dataInicio,
    dataFim = null,
  } = {}) {
    const grupo = validarGrupo(idGrupo);
    if (!grupo) return { ok: false, motivo: 'GRUPO_INVALIDO' };

    const agora = normalizarData(now());
    const inicio = normalizarData(dataInicio);
    const fim = normalizarData(dataFim);
    if (!agora || !inicio || (dataFim !== null && dataFim !== undefined && !fim)) {
      return { ok: false, motivo: 'DATA_INVALIDA' };
    }
    if (fim && fim.getTime() <= inicio.getTime()) {
      return { ok: false, motivo: 'PERIODO_INVALIDO' };
    }
    if (fim && fim.getTime() <= agora.getTime()) {
      return { ok: false, motivo: 'DATA_FIM_PASSADA' };
    }

    const evento = await obterEventoGrupo(grupo);
    if (!evento) {
      return criarEventoGrupo({
        idGrupo: grupo,
        dataInicio: inicio,
        dataFim: fim,
        status: 'ativo',
      });
    }
    if (evento.status !== 'ativo') {
      return { ok: false, motivo: 'EVENTO_ENCERRADO', evento };
    }

    const participantes = await listarEnfeites(grupo);
    const inicioAtual = normalizarData(evento.dataInicio);
    const fimAtual = normalizarData(evento.dataFim);
    const inicioAlterado = !inicioAtual || inicioAtual.getTime() !== inicio.getTime();
    const fimAlterado = (fimAtual?.getTime() ?? null) !== (fim?.getTime() ?? null);
    if (participantes.length > 0 && inicioAlterado) {
      return { ok: false, motivo: 'EVENTO_JA_INICIADO', evento };
    }

    const filtroAtualizacao = {
      _id: criarChaveEventoGrupo(grupo),
      'value.tipo': TIPO_EVENTO,
      'value.status': 'ativo',
    };
    // Protege a alteração do início contra uma entrada simultânea na árvore.
    if (inicioAlterado) filtroAtualizacao['value.totalEnfeites'] = 0;

    const resultado = await ExtraState.updateOne(
      filtroAtualizacao,
      {
        $set: {
          'value.dataInicio': inicio,
          'value.dataFim': fim,
          'value.atualizadoEm': agora,
        },
      },
    );

    const eventoAtual = await obterEventoGrupo(grupo);
    if (!eventoAtual || eventoAtual.status !== 'ativo') {
      return { ok: false, motivo: 'EVENTO_ENCERRADO', evento: eventoAtual };
    }
    if (!foiModificado(resultado) && (inicioAlterado || fimAlterado)) {
      return { ok: false, motivo: 'EVENTO_ALTERADO_SIMULTANEAMENTE', evento: eventoAtual };
    }
    return { ok: true, criado: false, evento: eventoAtual };
  }

  async function encerrarEventoGrupo({ idGrupo, motivo = 'manual' } = {}) {
    const grupo = validarGrupo(idGrupo);
    if (!grupo) return { ok: false, motivo: 'GRUPO_INVALIDO' };

    const evento = await obterEventoGrupo(grupo);
    if (!evento) return { ok: false, motivo: 'EVENTO_NAO_ENCONTRADO' };
    if (evento.status === 'encerrado') {
      return { ok: true, encerrado: false, jaEncerrado: true, evento };
    }
    if (evento.status !== 'ativo') {
      return { ok: false, motivo: 'STATUS_INVALIDO', evento };
    }

    const agora = normalizarData(now());
    if (!agora) return { ok: false, motivo: 'DATA_INVALIDA' };
    return finalizarEventoInterno(grupo, motivo === 'prazo' ? 'prazo' : 'manual', agora);
  }

  function eventoAceitaParticipacao(evento, agora) {
    if (!evento || evento.tipo !== TIPO_EVENTO || evento.status !== 'ativo') return false;
    const inicio = normalizarData(evento.dataInicio);
    const fim = normalizarData(evento.dataFim);
    if (inicio && inicio.getTime() > agora.getTime()) return false;
    return !fim || fim.getTime() > agora.getTime();
  }

  async function buscarParticipantePorIdentidades(grupo, identidades) {
    if (typeof ExtraState.findOne !== 'function' || !identidades.length) return null;
    const consulta = ExtraState.findOne({
      'value.tipo': TIPO_PARTICIPANTE,
      'value.idGrupo': grupo,
      'value.status': 'ativo',
      'value.identidades': { $in: identidades },
    });
    return consulta?.lean ? consulta.lean() : consulta;
  }

  async function registrarEnfeite({
    idGrupo,
    idWhatsApp,
    nome = '',
    aliases = [],
  } = {}) {
    const grupo = validarGrupo(idGrupo);
    if (!grupo) return { ok: false, motivo: 'GRUPO_INVALIDO' };

    const identidade = await resolverIdentidade(idWhatsApp, aliases);
    if (!identidade) return { ok: false, motivo: 'USUARIO_INVALIDO' };

    const agora = normalizarData(now());
    if (!agora) return { ok: false, motivo: 'DATA_INVALIDA' };

    const evento = await obterEventoGrupo(grupo);
    if (!eventoAceitaParticipacao(evento, agora)) {
      const inicio = normalizarData(evento?.dataInicio);
      return {
        ok: false,
        motivo: evento?.status === 'ativo' && inicio && inicio.getTime() > agora.getTime()
          ? 'EVENTO_NAO_INICIADO'
          : 'EVENTO_ENCERRADO',
        evento,
      };
    }

    const participanteExistente = await buscarParticipantePorIdentidades(
      grupo,
      identidade.identidades,
    );
    if (participanteExistente?.value) {
      return {
        ok: true,
        criado: false,
        jaParticipava: true,
        participante: participanteExistente.value,
        evento,
      };
    }

    const participante = {
      tipo: TIPO_PARTICIPANTE,
      versao: 1,
      idGrupo: grupo,
      idWhatsApp: identidade.idWhatsApp,
      identidades: identidade.identidades,
      nome: normalizarNomeParticipante(nome) || null,
      status: 'ativo',
      participouEm: agora,
    };
    const chaveParticipante = criarChaveParticipante(grupo, identidade.idWhatsApp);

    let resultado;
    try {
      resultado = await ExtraState.updateOne(
        { _id: chaveParticipante },
        { $setOnInsert: { value: participante } },
        { upsert: true },
      );
    } catch (error) {
      if (error?.code === 11000) {
        const existente = await ExtraState.findById(chaveParticipante).lean();
        return {
          ok: true,
          criado: false,
          jaParticipava: true,
          participante: existente?.value || participante,
          evento,
        };
      }
      throw error;
    }

    if (!foiInserido(resultado)) {
      const existente = await ExtraState.findById(chaveParticipante).lean();
      return {
        ok: true,
        criado: false,
        jaParticipava: true,
        participante: existente?.value || participante,
        evento,
      };
    }

    // Só incrementa se o evento ainda estiver aberto. Isto fecha a janela
    // entre a consulta inicial e a gravação do participante.
    const actualizacaoEvento = await ExtraState.updateOne(
      {
        _id: criarChaveEventoGrupo(grupo),
        'value.tipo': TIPO_EVENTO,
        'value.status': 'ativo',
        'value.dataInicio': { $lte: agora },
        $or: [
          { 'value.dataFim': null },
          { 'value.dataFim': { $exists: false } },
          { 'value.dataFim': { $gt: agora } },
        ],
      },
      {
        $inc: { 'value.totalEnfeites': 1 },
        $set: { 'value.atualizadoEm': agora },
      },
    );

    if (!foiModificado(actualizacaoEvento)) {
      try {
        await ExtraState.deleteOne({ _id: chaveParticipante });
      } catch (error) {
        logger?.error?.('[Natal] Não foi possível remover uma participação fora do período:', error?.message || error);
      }
      const eventoActual = await obterEventoGrupo(grupo);
      const inicioActual = normalizarData(eventoActual?.dataInicio);
      return {
        ok: false,
        motivo: eventoActual?.status === 'ativo' && inicioActual && inicioActual.getTime() > agora.getTime()
          ? 'EVENTO_NAO_INICIADO'
          : 'EVENTO_ENCERRADO',
        evento: eventoActual,
      };
    }

    const eventoActual = await obterEventoGrupo(grupo);
    return {
      ok: true,
      criado: true,
      jaParticipava: false,
      participante,
      evento: eventoActual,
    };
  }

  async function obterEnfeite({ idGrupo, idWhatsApp, aliases = [] } = {}) {
    const grupo = validarGrupo(idGrupo);
    if (!grupo) return null;
    const identidade = await resolverIdentidade(idWhatsApp, aliases);
    if (!identidade) return null;

    const participante = await buscarParticipantePorIdentidades(
      grupo,
      identidade.identidades,
    );
    if (participante?.value) return participante.value;

    const documento = await ExtraState.findById(
      criarChaveParticipante(grupo, identidade.idWhatsApp),
    ).lean();
    return documento?.value?.tipo === TIPO_PARTICIPANTE ? documento.value : null;
  }

  async function listarEnfeites(idGrupo) {
    const grupo = validarGrupo(idGrupo);
    if (!grupo) return [];

    const consulta = ExtraState.find({
      'value.tipo': TIPO_PARTICIPANTE,
      'value.idGrupo': grupo,
      'value.status': 'ativo',
    });
    const ordenada = consulta?.sort
      ? consulta.sort({ 'value.participouEm': 1 })
      : consulta;
    const documentos = ordenada?.lean ? await ordenada.lean() : await ordenada;
    return (Array.isArray(documentos) ? documentos : [])
      .map(documento => documento?.value)
      .filter(Boolean);
  }

  async function encerrarEventosVencidos(limite = 50) {
    if (typeof ExtraState.find !== 'function') return { encontrados: 0, encerrados: 0 };
    const agora = normalizarData(now());
    if (!agora) return { encontrados: 0, encerrados: 0 };
    const quantidade = Math.min(200, Math.max(1, Number(limite) || 50));
    let consulta = ExtraState.find({
      'value.tipo': TIPO_EVENTO,
      'value.status': 'ativo',
      'value.dataFim': { $lte: agora },
    });
    if (consulta?.sort) consulta = consulta.sort({ 'value.dataFim': 1 });
    if (consulta?.limit) consulta = consulta.limit(quantidade);
    const documentos = consulta?.lean ? await consulta.lean() : await consulta;
    const eventos = (Array.isArray(documentos) ? documentos : [])
      .map(documento => documento?.value)
      .filter(evento => evento?.tipo === TIPO_EVENTO && evento?.idGrupo);

    let encerrados = 0;
    for (const evento of eventos) {
      const resultado = await finalizarEventoInterno(evento.idGrupo, 'prazo', agora);
      if (resultado?.ok && resultado.encerrado) encerrados += 1;
    }
    return { encontrados: eventos.length, encerrados };
  }

  async function listarAnunciosEncerramentoPendentes(limite = 50) {
    if (typeof ExtraState.find !== 'function') return [];
    const quantidade = Math.min(200, Math.max(1, Number(limite) || 50));
    let consulta = ExtraState.find({
      'value.tipo': TIPO_EVENTO,
      'value.status': 'encerrado',
      'value.motivoEncerramento': 'prazo',
      $or: [
        { 'value.anuncioEncerramentoEnviadoEm': null },
        { 'value.anuncioEncerramentoEnviadoEm': { $exists: false } },
      ],
    });
    if (consulta?.sort) consulta = consulta.sort({ 'value.encerradoEm': 1 });
    if (consulta?.limit) consulta = consulta.limit(quantidade);
    const documentos = consulta?.lean ? await consulta.lean() : await consulta;
    return (Array.isArray(documentos) ? documentos : [])
      .map(documento => documento?.value)
      .filter(evento => evento?.tipo === TIPO_EVENTO && evento?.idGrupo);
  }

  async function marcarAnuncioEncerramentoEnviado(idGrupo) {
    const grupo = validarGrupo(idGrupo);
    if (!grupo) return { ok: false, motivo: 'GRUPO_INVALIDO' };
    const agora = normalizarData(now());
    if (!agora) return { ok: false, motivo: 'DATA_INVALIDA' };

    const resultado = await ExtraState.updateOne(
      {
        _id: criarChaveEventoGrupo(grupo),
        'value.tipo': TIPO_EVENTO,
        'value.status': 'encerrado',
        'value.motivoEncerramento': 'prazo',
        $or: [
          { 'value.anuncioEncerramentoEnviadoEm': null },
          { 'value.anuncioEncerramentoEnviadoEm': { $exists: false } },
        ],
      },
      {
        $set: {
          'value.anuncioEncerramentoEnviadoEm': agora,
          'value.atualizadoEm': agora,
        },
      },
    );

    if (foiModificado(resultado)) {
      return { ok: true, marcado: true, enviadoEm: agora };
    }
    const evento = await obterEventoGrupo(grupo);
    const jaMarcado = Boolean(evento?.anuncioEncerramentoEnviadoEm);
    return {
      ok: jaMarcado,
      marcado: false,
      jaMarcado,
      evento,
    };
  }

  return {
    criarEventoGrupo,
    atualizarPeriodoEventoGrupo,
    encerrarEventoGrupo,
    obterEventoGrupo,
    registrarEnfeite,
    obterEnfeite,
    listarEnfeites,
    encerrarEventosVencidos,
    listarAnunciosEncerramentoPendentes,
    marcarAnuncioEncerramentoEnviado,
    criarChaveEventoGrupo,
    criarChaveParticipante,
  };
}

const servico = criarServicoNatal();

module.exports = {
  TIPO_EVENTO,
  TIPO_PARTICIPANTE,
  PREFIXO_EVENTO,
  PREFIXO_PARTICIPANTE,
  criarChaveEventoGrupo,
  criarChaveParticipante,
  criarServicoNatal,
  ...servico,
};
