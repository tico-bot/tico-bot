'use strict';

const ExtraState = require('../../models/ExtraState');
const { normalizarJidUsuario } = require('../../utils/identity');
const { avaliarResultadoRemocaoGrupo } = require('../../utils/group-rate-limits');
const { verifiedAliasesByTarget } = require('../../utils/groups/participant-operation-result');
const { sendNativeFlowList } = require('../utilidade/play-interactive');
const {
  escolherIdentidade,
  identidadesDoParticipante,
  participanteEhAdmin,
  formatarNumero,
  montarCartao,
  enviarCartao,
  carregarParticipantesAtuais,
} = require('./atividade-semanal.servico');

const TEMPO_RECUPERACAO_APROVACAO_MS = 5 * 60_000;
const TAMANHO_LOTE_AVISO = 15;
const TAMANHO_LOTE_INTERATIVO = 5;

function obterAdministradoresMarcaveis(metadata) {
  const dono = normalizarJidUsuario(metadata?.owner);
  const administradores = (metadata?.participants || [])
    .filter(participante => participanteEhAdmin(participante) ||
      (dono && identidadesDoParticipante(participante).map(normalizarJidUsuario).includes(dono)))
    .map(participante => escolherIdentidade(identidadesDoParticipante(participante)))
    .filter(Boolean);
  if (dono) administradores.push(dono);
  return [...new Set(administradores)];
}

function montarLinhasParticipantes(lote, meta) {
  return lote.map(item =>
    '┋' + item.numero + ' - *' + item.nome + '* — *' +
    formatarNumero(item.mensagens) + '/' + formatarNumero(meta) + '* mensagens',
  );
}

async function enviarListasInterativas(sock, idGrupo, semanaId, meta, pendencias) {
  let enviadas = 0;
  for (let inicio = 0; inicio < pendencias.length; inicio += TAMANHO_LOTE_INTERATIVO) {
    const lote = pendencias.slice(inicio, inicio + TAMANHO_LOTE_INTERATIVO);
    const rows = lote.flatMap(item => [
      {
        title: ('Remover ' + item.numero + ' - ' + item.nome).slice(0, 24),
        description: formatarNumero(item.mensagens) + '/' + formatarNumero(meta) + ' mensagens',
        id: 'tico:atividade:remover:' + item.numero,
      },
      {
        title: ('Manter ' + item.numero + ' - ' + item.nome).slice(0, 24),
        description: formatarNumero(item.mensagens) + '/' + formatarNumero(meta) + ' mensagens',
        id: 'tico:atividade:manter:' + item.numero,
      },
    ]);
    const enviado = await sendNativeFlowList(sock, idGrupo, {
      title: 'Tico · Revisão semanal',
      subtitle: 'Semana ' + semanaId,
      bodyText: 'Escolha a decisão para cada participante. A remoção só ocorre após a escolha explícita de um administrador.',
      footer: 'Tico · Revisão da meta semanal',
      buttonTitle: 'Escolher decisão',
      sections: [{ title: 'Decisões do grupo', rows }],
    });
    if (!enviado) return false;
    enviadas += 1;
  }
  return enviadas > 0;
}

async function enviarMenusInterativosPendentes(sock, idGrupo, semanaId, meta, pendencias) {
  return enviarListasInterativas(sock, idGrupo, semanaId, meta, pendencias);
}

async function enviarPedidoDecisao(sock, idGrupo, metadata, semanaId, meta, pendencias, modoInterface = 'tradicional') {
  const administradores = obterAdministradoresMarcaveis(metadata);
  const marcacoes = administradores.map(jid => '@' + jid.split('@')[0]);
  const textoAdministradores = marcacoes.length
    ? marcacoes.join(' ')
    : 'Não foi possível identificar os administradores para marcação individual.';
  const linhasCabecalho = [
    'A semana *' + semanaId + '* foi encerrada.',
    '┋• Meta mínima: *' + formatarNumero(meta) + ' mensagens válidas*',
    '┋• Participantes abaixo da meta: *' + formatarNumero(pendencias.length) + '*',
    '┋',
    '┋✧ DECISÃO DOS ADMINISTRADORES ✧',
    'Confiram a numeração e decidam individualmente:',
    '┋• */remover NÚMERO* — aprovar a remoção.',
    '┋• */manter NÚMERO* — manter a pessoa no grupo.',
    '┋• */atvpendente* — consultar os números ainda em aberto.',
    '┋',
    'Nenhuma remoção por meta semanal será feita sem aprovação explícita.',
    'Administradores:',
    textoAdministradores,
  ];
  await sock.sendMessage(idGrupo, {
    text: montarCartao('⚖️ REVISÃO SEMANAL — DECISÃO DOS ADMS', linhasCabecalho),
    mentions: administradores,
  });

  for (let inicio = 0; inicio < pendencias.length; inicio += TAMANHO_LOTE_AVISO) {
    const lote = pendencias.slice(inicio, inicio + TAMANHO_LOTE_AVISO);
    const linhas = montarLinhasParticipantes(lote, meta);
    await sock.sendMessage(idGrupo, {
      text: montarCartao('📋 PARTICIPANTES ABAIXO DA META', linhas),
    });
  }

  if (modoInterface === 'interativo') {
    try {
      const enviado = await enviarListasInterativas(sock, idGrupo, semanaId, meta, pendencias);
      if (!enviado) throw new Error('O socket não disponibiliza o envio Native Flow.');
    } catch (error) {
      console.warn('[AtividadeSemanal] Lista interactiva indisponível; mantendo decisões por texto:', error?.message || error);
      await sock.sendMessage(idGrupo, {
        text: montarCartao('ℹ️ DECISÃO INTERATIVA INDISPONÍVEL', [
          'Não foi possível abrir as opções interativas neste momento.',
          '┋• A lista numerada continua válida.',
          '┋• Use */remover NÚMERO* ou */manter NÚMERO* para decidir.',
        ]),
      });
    }
  }
}

async function marcarDecisaoConcluida(chaveEstado) {
  const estado = await ExtraState.findById(chaveEstado).lean();
  const valor = estado?.value;
  if (!valor || valor.status !== 'aguardando_decisao') return false;
  const aindaPendente = (valor.pendencias || []).some(item =>
    item.status === 'pendente' || item.status === 'aprovando',
  );
  if (aindaPendente) return false;
  await ExtraState.updateOne(
    { _id: chaveEstado, 'value.status': 'aguardando_decisao' },
    { $set: { 'value.status': 'concluido', 'value.concluidoEm': new Date() } },
  );
  return true;
}

async function actualizarPendencia(chaveEstado, numero, statusEsperado, campos) {
  const actualizacoes = Object.fromEntries(
    Object.entries(campos).map(([campo, valor]) => [
      'value.pendencias.$[pendencia].' + campo,
      valor,
    ]),
  );
  const resultado = await ExtraState.updateOne(
    {
      _id: chaveEstado,
      'value.status': 'aguardando_decisao',
      value: { $exists: true },
      'value.pendencias': { $elemMatch: { numero, status: statusEsperado } },
    },
    { $set: actualizacoes },
    { arrayFilters: [{ 'pendencia.numero': numero, 'pendencia.status': statusEsperado }] },
  );
  return Number(resultado?.modifiedCount ?? resultado?.nModified ?? 0) > 0;
}

async function carregarPedidoPorNumero(idGrupo, numero) {
  const estado = await ExtraState.findOne({
    'value.idGrupo': idGrupo,
    'value.status': 'aguardando_decisao',
    'value.pendencias.numero': numero,
  }).lean();
  if (!estado?.value || !Array.isArray(estado.value.pendencias)) return null;
  const pendencia = estado.value.pendencias.find(item => item.numero === numero);
  return pendencia ? { chaveEstado: estado._id, estado: estado.value, pendencia } : null;
}

async function decidirRemocaoSemanal(sock, idGrupo, numeroInformado, decisao, administradorJid) {
  const numero = Number(String(numeroInformado || '').trim());
  if (!Number.isSafeInteger(numero) || numero < 1 || numero > 10_000) {
    await enviarCartao(sock, idGrupo, '⚠️ NÚMERO INVÁLIDO', [
      'Informe o número que aparece na lista semanal.',
      '┋• Exemplo: */remover 1* ou */manter 1*.',
    ]);
    return { invalido: true };
  }

  let pedido = await carregarPedidoPorNumero(idGrupo, numero);
  if (!pedido) {
    await enviarCartao(sock, idGrupo, 'ℹ️ PARTICIPANTE NÃO ENCONTRADO', [
      'Não existe uma decisão pendente para o número *' + numero + '* neste grupo.',
      'Use */atvpendente* para consultar a lista actual.',
    ]);
    return { naoEncontrado: true };
  }

  const { chaveEstado } = pedido;
  let { pendencia } = pedido;
  if (pendencia.status === 'aprovando' &&
      Date.now() - new Date(pendencia.decisaoEm || 0).getTime() > TEMPO_RECUPERACAO_APROVACAO_MS) {
    await actualizarPendencia(chaveEstado, numero, 'aprovando', {
      status: 'pendente',
      decisaoEm: null,
      decididoPor: null,
      ultimaFalha: 'A aprovação anterior foi interrompida; a decisão voltou a ficar disponível.',
    });
    pedido = await carregarPedidoPorNumero(idGrupo, numero);
    pendencia = pedido?.pendencia;
  }

  if (!pendencia || pendencia.status !== 'pendente') {
    const estadoDecisao = {
      removido: 'A remoção de *' + pendencia?.nome + '* já foi confirmada.',
      mantido: '*' + pendencia?.nome + '* já foi mantido no grupo por decisão administrativa.',
      ja_ausente: '*' + pendencia?.nome + '* já não está no grupo.',
      protegido: 'A remoção foi bloqueada porque o participante é administrador ou proprietário.',
      aprovando: 'Esta decisão já está a ser processada.',
    };
    await enviarCartao(sock, idGrupo, 'ℹ️ DECISÃO JÁ PROCESSADA', [
      estadoDecisao[pendencia?.status] || 'Este número já não está disponível para decisão.',
    ]);
    return { jaDecidida: true };
  }

  const decisor = normalizarJidUsuario(administradorJid);
  const decisaoEm = new Date();
  const reservado = await actualizarPendencia(chaveEstado, numero, 'pendente', {
    status: decisao === 'remover' ? 'aprovando' : 'mantido',
    decisaoEm,
    decididoPor: decisor,
    ultimaFalha: null,
  });
  if (!reservado) {
    await enviarCartao(sock, idGrupo, '⚠️ DECISÃO EM CONFLITO', [
      'Outro administrador já respondeu ao número *' + numero + '*.',
      'Consulte */atvpendente* para actualizar a lista.',
    ]);
    return { conflito: true };
  }

  if (decisao === 'manter') {
    await marcarDecisaoConcluida(chaveEstado);
    await enviarCartao(sock, idGrupo, '✅ PARTICIPANTE MANTIDO', [
      'A decisão foi registada. *' + pendencia.nome + '* permanecerá no grupo.',
      '┋• Número: *' + numero + '*',
      '┋• Decisão tomada por um administrador.',
    ]);
    return { mantido: true };
  }

  try {
    const { metadata, participantes } = await carregarParticipantesAtuais(sock, idGrupo);
    const identidadesAlvo = new Set((pendencia.identidades || [pendencia.idWhatsApp])
      .map(normalizarJidUsuario).filter(Boolean));
    const participante = participantes.find(item =>
      identidadesDoParticipante(item).map(normalizarJidUsuario)
        .some(identidade => identidadesAlvo.has(identidade)),
    );

    if (!participante) {
      await actualizarPendencia(chaveEstado, numero, 'aprovando', {
        status: 'ja_ausente',
        concluidoEm: new Date(),
        ultimaFalha: null,
      });
      await marcarDecisaoConcluida(chaveEstado);
      await enviarCartao(sock, idGrupo, 'ℹ️ PARTICIPANTE JÁ AUSENTE', [
        '*' + pendencia.nome + '* já não consta na lista actual de participantes.',
        '┋• Número: *' + numero + '*',
      ]);
      return { jaAusente: true };
    }

    const dono = normalizarJidUsuario(metadata?.owner);
    const identidadesAtuais = identidadesDoParticipante(participante).map(normalizarJidUsuario);
    const protegido = participanteEhAdmin(participante) ||
      (dono && identidadesAtuais.includes(dono));
    if (protegido) {
      await actualizarPendencia(chaveEstado, numero, 'aprovando', {
        status: 'protegido',
        concluidoEm: new Date(),
        ultimaFalha: 'O participante tornou-se administrador ou proprietário.',
      });
      await marcarDecisaoConcluida(chaveEstado);
      await enviarCartao(sock, idGrupo, '⛔ REMOÇÃO BLOQUEADA', [
        '*' + pendencia.nome + '* é actualmente administrador ou proprietário do grupo.',
        '┋• A protecção de cargos prevaleceu sobre a aprovação.',
      ]);
      return { protegido: true };
    }

    const identidadesBot = [sock.user?.id, sock.user?.lid].map(normalizarJidUsuario).filter(Boolean);
    const bot = participantes.find(item =>
      identidadesDoParticipante(item).map(normalizarJidUsuario)
        .some(identidade => identidadesBot.includes(identidade)),
    );
    if (!participanteEhAdmin(bot)) {
      await actualizarPendencia(chaveEstado, numero, 'aprovando', {
        status: 'pendente',
        decisaoEm: null,
        decididoPor: null,
        ultimaFalha: 'O Tico precisa de ser administrador para executar a decisão aprovada.',
      });
      await enviarCartao(sock, idGrupo, '⚠️ REMOÇÃO NÃO EXECUTADA', [
        'A decisão de remover foi recebida, mas o Tico não é administrador do grupo.',
        '┋• Promova o Tico a administrador e volte a usar */remover ' + numero + '*.',
        '┋• A decisão continua pendente; ninguém foi removido.',
      ]);
      return { semPermissao: true };
    }

    const jidsAlvo = identidadesDoParticipante(participante);
    const alvo = jidsAlvo.find(id => id.endsWith('@s.whatsapp.net'))
      || jidsAlvo[0]
      || pendencia.idWhatsApp;
    const resposta = await sock.groupParticipantsUpdate(idGrupo, [alvo], 'remove');
    const resultado = avaliarResultadoRemocaoGrupo(resposta, alvo, normalizarJidUsuario, verifiedAliasesByTarget(metadata, [alvo]).get(alvo) || []);
    if (!resultado.confirmado) {
      await actualizarPendencia(chaveEstado, numero, 'aprovando', {
        status: 'pendente',
        decisaoEm: null,
        decididoPor: null,
        ultimaFalha: 'O WhatsApp não confirmou a remoção (status ' + (resultado.status ?? 'desconhecido') + ').',
      });
      await enviarCartao(sock, idGrupo, '⚠️ REMOÇÃO NÃO CONFIRMADA', [
        'O WhatsApp não confirmou a remoção de *' + pendencia.nome + '*.',
        '┋• Nenhuma remoção será anunciada como concluída sem confirmação.',
        '┋• A decisão permanece pendente e pode ser tentada novamente com */remover ' + numero + '*.',
      ]);
      return { falha: true };
    }

    await actualizarPendencia(chaveEstado, numero, 'aprovando', {
      status: 'removido',
      concluidoEm: new Date(),
      ultimaFalha: null,
    });
    await marcarDecisaoConcluida(chaveEstado);
    await enviarCartao(sock, idGrupo, '✅ REMOÇÃO APROVADA E CONFIRMADA', [
      'O WhatsApp confirmou a remoção de *' + pendencia.nome + '*.',
      '┋• Número: *' + numero + '*',
      '┋• Mensagens na semana: *' + formatarNumero(pendencia.mensagens) + '/' +
      formatarNumero(pendencia.meta) + '*',
    ]);
    return { removido: true };
  } catch (error) {
    console.error('[AtividadeSemanal] Falha ao executar decisão de remoção:', error?.stack || error);
    await actualizarPendencia(chaveEstado, numero, 'aprovando', {
      status: 'pendente',
      decisaoEm: null,
      decididoPor: null,
      ultimaFalha: error?.message || 'Falha ao executar a remoção aprovada.',
    });
    await enviarCartao(sock, idGrupo, '⚠️ REMOÇÃO NÃO CONCLUÍDA', [
      'Ocorreu um erro ao executar a decisão. *' + pendencia.nome + '* não foi declarado como removido.',
      '┋• A decisão continua pendente; consulte */atvpendente*.',
    ]);
    return { falha: true };
  }
}

async function listarDecisoesPendentes(idGrupo) {
  const estados = await ExtraState.find({
    'value.idGrupo': idGrupo,
    'value.status': 'aguardando_decisao',
  }).lean();
  return (estados || []).flatMap(estado =>
    (estado.value?.pendencias || [])
      .filter(item => item.status === 'pendente')
      .map(item => ({
        ...item,
        semanaId: estado.value.semanaId,
        meta: estado.value.meta,
      })),
  );
}

module.exports = {
  enviarPedidoDecisao,
  enviarMenusInterativosPendentes,
  decidirRemocaoSemanal,
  listarDecisoesPendentes,
};