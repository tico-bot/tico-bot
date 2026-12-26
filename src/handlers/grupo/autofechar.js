'use strict';

const GrupoConfig = require('../../models/GrupoConfig');
const { formatarCartaoTicoOrnamentado } = require('../../utils/mensagens');
const { TZ, agoraLocal, adicionarDiasDataLocal } = require('../../utils/tempo');

const FUSO_HORARIO = TZ;
const INTERVALO_AGENDADOR_MS = 15_000;

let timerAutoFechar = null;
let socketAutoFechar = null;
let cicloEmExecucao = false;
let minutoTentativas = null;
const tentativasDoMinuto = new Set();

function obterDataHoraLocal(data = new Date()) {
  const partes = agoraLocal(data);
  return {
    dia: partes.iso,
    hora: String(partes.hora).padStart(2, '0') + ':' + String(partes.minuto).padStart(2, '0'),
  };
}

function obterProximaMudancaAutomatica({ acaoAtual, diaAtual, horaAtual, horaFechar, horaAbrir }) {
  const proximaAcao = acaoAtual === 'fechar' ? 'abrir' : 'fechar';
  const horario = proximaAcao === 'abrir' ? horaAbrir : horaFechar;
  const horariosValidos = [horaAtual, horario].every(valor =>
    /^(?:[01]\d|2[0-3]):[0-5]\d$/u.test(String(valor || ''))
  );

  if (!diaAtual || !horariosValidos || horaAtual === horario) return null;

  const minutos = valor => {
    const [horas, minutosAtuais] = valor.split(':').map(Number);
    return horas * 60 + minutosAtuais;
  };
  const dia = minutos(horario) <= minutos(horaAtual)
    ? adicionarDiasDataLocal(diaAtual, 1)
    : diaAtual;

  return { acao: proximaAcao, horario, dia };
}

function criarLinhasProximaMudanca(proxima) {
  if (!proxima) return [];
  const rotulo = proxima.acao === 'abrir'
    ? '🔓 *Próxima abertura:*'
    : '🔒 *Próximo fecho:*';

  return [
    `${rotulo} ${proxima.horario}`,
    `📅 *Data prevista:* ${proxima.dia}`,
  ];
}

function formatarCartaoAgendamento(titulo, linhas) {
  return formatarCartaoTicoOrnamentado(titulo, linhas, {
    ornamento: '┉┉┉┉┉⋆｡𖦹°⭒✦⭒°𖦹｡⋆┉┉┉┉┉',
  });
}

async function executarAcao(sock, grupo, acao, dia, hora) {
  const fechar = acao === 'fechar';
  const campoDia = fechar ? 'autoFecharUltimoFechoDia' : 'autoFecharUltimaAberturaDia';
  const horario = fechar ? grupo.horaFechar : grupo.horaAbrir;
  const chaveTentativa = `${grupo.idGrupo}:${acao}:${dia}:${hora}`;

  if (!grupo.idGrupo || !horario || grupo[campoDia] === dia || tentativasDoMinuto.has(chaveTentativa)) {
    return false;
  }

  tentativasDoMinuto.add(chaveTentativa);
  try {
    await sock.groupSettingUpdate(grupo.idGrupo, fechar ? 'announcement' : 'not_announcement');
    await GrupoConfig.updateOne(
      { idGrupo: grupo.idGrupo },
      { $set: { [campoDia]: dia } },
    );

    const titulo = fechar ? '🌙 GRUPO FECHADO' : '☀️ GRUPO ABERTO';
    const descricao = fechar
      ? 'O grupo foi fechado automaticamente conforme o horário programado.'
      : 'O grupo foi aberto automaticamente conforme o horário programado.';
    const proximaMudanca = obterProximaMudancaAutomatica({
      acaoAtual: acao,
      diaAtual: dia,
      horaAtual: hora,
      horaFechar: grupo.horaFechar,
      horaAbrir: grupo.horaAbrir,
    });
    const texto = formatarCartaoAgendamento(titulo, [
      fechar ? '🔒 Apenas administradores podem enviar mensagens.' : '🔓 Todos podem enviar mensagens.',
      `🕒 *Horário:* ${horario}`,
      `📅 *Data:* ${dia}`,
      ...(proximaMudanca ? ['', ...criarLinhasProximaMudanca(proximaMudanca)] : []),
      '',
      descricao,
    ]);
    await sock.sendMessage(grupo.idGrupo, { text: texto });
    console.log(`[AutoFechar] Grupo ${grupo.idGrupo}: ${acao} automático às ${horario} (${dia}).`);
    return true;
  } catch (error) {
    console.error(`[AutoFechar] Falha ao ${acao} o grupo ${grupo.idGrupo}:`, error?.message || error);
    return false;
  }
}

async function executarCicloAutoFechar(sock = socketAutoFechar, agora = new Date()) {
  if (cicloEmExecucao || !sock?.user) return { ignorado: true };

  const { dia, hora } = obterDataHoraLocal(agora);
  const minutoAtual = `${dia}:${hora}`;
  if (minutoTentativas !== minutoAtual) {
    minutoTentativas = minutoAtual;
    tentativasDoMinuto.clear();
  }

  cicloEmExecucao = true;
  try {
    const grupos = await GrupoConfig.find({ autoFecharAtivo: true })
      .select('idGrupo horaFechar horaAbrir autoFecharUltimoFechoDia autoFecharUltimaAberturaDia')
      .lean();

    let executados = 0;
    for (const grupo of grupos || []) {
      if (grupo?.horaFechar === hora && await executarAcao(sock, grupo, 'fechar', dia, hora)) {
        executados += 1;
      }
      if (grupo?.horaAbrir === hora && await executarAcao(sock, grupo, 'abrir', dia, hora)) {
        executados += 1;
      }
    }
    return { dia, hora, executados, gruposVerificados: grupos?.length || 0 };
  } catch (error) {
    console.error('[AutoFechar] Falha ao consultar horários:', error?.message || error);
    return { erro: error?.message || 'falha ao consultar horários' };
  } finally {
    cicloEmExecucao = false;
  }
}

function iniciarAgendadorAutoFechar(sock) {
  if (sock) socketAutoFechar = sock;
  if (timerAutoFechar) return;

  timerAutoFechar = setInterval(() => {
    executarCicloAutoFechar().catch(error => {
      console.error('[AutoFechar] Erro no ciclo agendado:', error?.message || error);
    });
  }, INTERVALO_AGENDADOR_MS);
  timerAutoFechar.unref?.();

  executarCicloAutoFechar().catch(error => {
    console.error('[AutoFechar] Erro no ciclo inicial:', error?.message || error);
  });
  console.log(`[AutoFechar] Agendador iniciado (fuso ${FUSO_HORARIO}; verificação a cada ${INTERVALO_AGENDADOR_MS / 1000}s).`);
}

function pararAgendadorAutoFechar() {
  if (timerAutoFechar) clearInterval(timerAutoFechar);
  timerAutoFechar = null;
  socketAutoFechar = null;
  cicloEmExecucao = false;
  minutoTentativas = null;
  tentativasDoMinuto.clear();
}

module.exports = {
  FUSO_HORARIO,
  obterDataHoraLocal,
  obterProximaMudancaAutomatica,
  criarLinhasProximaMudanca,
  executarCicloAutoFechar,
  iniciarAgendadorAutoFechar,
  pararAgendadorAutoFechar,
};
