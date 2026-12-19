'use strict';

const { commandCard } = require('./consultas');
const { TICO_VIP_COMUNIDADE_COMMANDS } = require('../../config/tico-vip-comunidade');
const { normalizarGroupId } = require('../../services/tico-vip-comunidade/mensagens-programadas');
const { normalizarJidUsuario } = require('../../utils/identity/jid');
const { SEMANA } = require('../../utils/config/tempo');
const {
  getLifetimeCommunityGrantForGroup,
} = require('../../config/tico-vip-comunidade-vitalicio');

const DAY_ALIASES = Object.freeze({
  dom: 0, domingo: 0,
  seg: 1, segunda: 1, 'segunda-feira': 1,
  ter: 2, terca: 2, terça: 2, 'terca-feira': 2, 'terça-feira': 2,
  qua: 3, quarta: 3, 'quarta-feira': 3,
  qui: 4, quinta: 4, 'quinta-feira': 4,
  sex: 5, sexta: 5, 'sexta-feira': 5,
  sab: 6, sábado: 6, sabado: 6,
});

function parseDaysToken(value) {
  const parts = String(value || '').toLowerCase().split(',');
  if (!parts.length || parts.some(part => !Object.hasOwn(DAY_ALIASES, part))) return null;
  return [...new Set(parts.map(part => DAY_ALIASES[part]))].sort((a, b) => a - b);
}

function parseScheduleDefinition(args, offset = 0) {
  const tokens = Array.isArray(args) ? args : [];
  let weekdays = [];
  let index = offset;

  if (tokens[index] && (tokens[index].includes(',') || Object.hasOwn(DAY_ALIASES, tokens[index].toLowerCase()))) {
    weekdays = parseDaysToken(tokens[index]);
    if (!weekdays) return { ok: false, reason: 'INVALID_DAYS' };
    index += 1;
  }

  const time = tokens[index];
  const message = tokens.slice(index + 1).join(' ').trim();
  if (!time || !message) return { ok: false, reason: 'MISSING_FIELDS' };
  return { ok: true, time, weekdays, message };
}

function formatWeekdays(days) {
  if (!Array.isArray(days) || days.length === 0) return 'Todos os dias';
  return days.map(day => SEMANA[day] || '?').join(', ');
}

function formatSchedule(schedule) {
  return [
    '*' + schedule.scheduleId + '*',
    'Horário: *' + schedule.time + '* (' + (schedule.timeZone || 'America/Sao_Paulo') + ')',
    'Dias: *' + formatWeekdays(schedule.weekdays) + '*',
    'Estado: *' + (schedule.status === 'paused' ? 'Pausada' : 'Ativa') + '*',
    'Mensagem: ' + schedule.message,
  ];
}

function reasonLines(reason) {
  const messages = {
    INVALID_GROUP: 'Use o comando dentro de um grupo vinculado à assinatura.',
    IDENTITY_REQUIRED: 'Não consegui confirmar a identidade do titular da assinatura.',
    NOT_OWNER: 'Somente o titular da concessão vitalícia pode gerir os agendamentos.',
    INSTANCE_NOT_FOUND: 'Esta instância não possui uma assinatura comunitária.',
    SUBSCRIPTION_INACTIVE: 'A assinatura está vencida ou inativa.',
    DEDICATED_NUMBER_REQUIRED: 'O número dedicado ainda não foi configurado.',
    GROUP_NOT_LINKED: 'Este grupo não está vinculado à assinatura desta instância.',
    INVALID_SCHEDULE_ID: 'O identificador informado não é válido.',
    SCHEDULE_NOT_FOUND: 'Não encontrei esta mensagem programada neste grupo.',
    INVALID_SCHEDULE_DATA: 'Confira o horário e a mensagem. O texto deve ter entre 1 e 1000 caracteres.',
    SCHEDULE_LIMIT_REACHED: 'Este grupo já atingiu o limite de 10 mensagens programadas ativas.',
    INVALID_STATUS_TRANSITION: 'A mensagem já está nesse estado ou não permite essa alteração.',
  };
  return [messages[reason] || 'Não foi possível concluir a operação.'];
}

async function sendResult(sock, jid, msg, title, lines, icon = '🗓️') {
  await sock.sendMessage(jid, {
    text: commandCard(title, lines, icon),
  }, { quoted: msg });
}

function createScheduledMessageHandler({
  manager = require('../../services/tico-vip-comunidade/mensagens-programadas-runtime'),
  isAdmin = require('../grupo/helpers').isAdmin,
  role = process.env.TICO_INSTANCE_ROLE || 'primary',
  logger = console,
} = {}) {
  async function handle(sock, msg, command, context = {}) {
    const { jid, senderJid, alternateJids = [], identity, instanceId } = context;
    const activeRole = context.role || role;
    const activeManager = context.manager || manager;
    const checkAdmin = context.isAdmin || isAdmin;
    const groupId = normalizarGroupId(jid);

    if (!groupId) {
      await sendResult(sock, jid, msg, 'MENSAGENS PROGRAMADAS', [
        'Os comandos devem ser enviados dentro do grupo que receberá a mensagem.',
        'Cada grupo administra somente os próprios agendamentos.',
      ], '🔒');
      return true;
    }

    const roleName = String(activeRole).trim().toLowerCase();
    const lifetimeGrant = getLifetimeCommunityGrantForGroup(groupId);
    const primaryGrantGroup = Boolean(lifetimeGrant && roleName === 'primary');
    const paidSecondaryInstance = roleName === 'secondary' && Boolean(instanceId);
    if (!primaryGrantGroup && !paidSecondaryInstance) {
      await sendResult(sock, jid, msg, 'AGENDAMENTOS NÃO DISPONÍVEIS', [
        'Para este grupo, não há concessão vitalícia habilitada. Outros grupos precisam de uma assinatura comunitária e número dedicado.',
      ], '🔒');
      return true;
    }

    if (!await checkAdmin(sock, groupId, senderJid, alternateJids).catch(() => false)) {
      await sendResult(sock, jid, msg, 'SOMENTE ADMINISTRADORES', [
        'Somente um administrador do grupo que também seja titular da concessão ou assinatura pode gerir os agendamentos.',
      ], '🔒');
      return true;
    }

    const action = command.name;
    const args = command.args || [];
    const common = { groupId, identity };

    try {
      if (action === TICO_VIP_COMUNIDADE_COMMANDS.messages.add) {
        const definition = parseScheduleDefinition(args);
        if (!definition.ok) {
          await sendResult(sock, jid, msg, 'CRIAR MENSAGEM PROGRAMADA', [
            'Diária: *' + command.prefix + 'msgadd 08:00 Bom dia, pessoal!*',
            'Semanal: *' + command.prefix + 'msgadd seg,qua,sex 19:30 Lembrete importante*',
            'Dias: dom, seg, ter, qua, qui, sex, sab.',
          ], '📝');
          return true;
        }
        const result = await activeManager.createSchedule({
          ...common,
          createdBy: normalizarJidUsuario(senderJid),
          time: definition.time,
          weekdays: definition.weekdays,
          message: definition.message,
        });
        if (!result.ok) {
          await sendResult(sock, jid, msg, 'NÃO FOI POSSÍVEL PROGRAMAR', reasonLines(result.reason), '⚠️');
          return true;
        }
        await sendResult(sock, jid, msg, 'MENSAGEM PROGRAMADA', [
          'Identificador: *' + result.schedule.scheduleId + '*',
          'Horário: *' + result.schedule.time + '* (' + result.schedule.timeZone + ')',
          'Dias: *' + formatWeekdays(result.schedule.weekdays) + '*',
          'O envio começará no próximo horário correspondente.',
          'Use *' + command.prefix + 'msglista* para consultar os agendamentos deste grupo.',
        ], '✅');
        return true;
      }

      if (action === TICO_VIP_COMUNIDADE_COMMANDS.messages.list) {
        const result = await activeManager.listSchedules(common);
        if (!result.ok) {
          await sendResult(sock, jid, msg, 'NÃO FOI POSSÍVEL LISTAR', reasonLines(result.reason), '⚠️');
          return true;
        }
        const lines = result.schedules.length
          ? result.schedules.flatMap(schedule => formatSchedule(schedule).concat(['────────────']))
          : ['Este grupo ainda não possui mensagens programadas.'];
        await sendResult(sock, jid, msg, 'AGENDAMENTOS DESTE GRUPO', lines, '🗓️');
        return true;
      }

      if (action === TICO_VIP_COMUNIDADE_COMMANDS.messages.view) {
        const result = await activeManager.getSchedule({ ...common, scheduleId: args[0] });
        await sendResult(sock, jid, msg, result.ok ? 'MENSAGEM PROGRAMADA' : 'AGENDAMENTO NÃO ENCONTRADO',
          result.ok ? formatSchedule(result.schedule) : reasonLines(result.reason),
          result.ok ? '📄' : '⚠️');
        return true;
      }

      if (action === TICO_VIP_COMUNIDADE_COMMANDS.messages.edit) {
        const definition = parseScheduleDefinition(args, 1);
        if (!args[0] || !definition.ok) {
          await sendResult(sock, jid, msg, 'EDITAR MENSAGEM PROGRAMADA', [
            'Diária: *' + command.prefix + 'msgedit MSG-XXXXXXXX 08:00 Novo texto*',
            'Semanal: *' + command.prefix + 'msgedit MSG-XXXXXXXX seg,qua 18:00 Novo texto*',
          ], '📝');
          return true;
        }
        const result = await activeManager.editSchedule({
          ...common,
          scheduleId: args[0],
          time: definition.time,
          weekdays: definition.weekdays,
          message: definition.message,
        });
        await sendResult(sock, jid, msg, result.ok ? 'AGENDAMENTO ATUALIZADO' : 'NÃO FOI POSSÍVEL EDITAR',
          result.ok ? formatSchedule(result.schedule) : reasonLines(result.reason),
          result.ok ? '✅' : '⚠️');
        return true;
      }

      const transitions = {
        [TICO_VIP_COMUNIDADE_COMMANDS.messages.cancel]: 'cancel',
        [TICO_VIP_COMUNIDADE_COMMANDS.messages.pause]: 'pause',
        [TICO_VIP_COMUNIDADE_COMMANDS.messages.resume]: 'resume',
      };
      if (transitions[action]) {
        if (args.length !== 1) {
          await sendResult(sock, jid, msg, 'IDENTIFICADOR NECESSÁRIO', [
            'Informe o identificador exibido em *' + command.prefix + 'msglista*.',
            'Exemplo: *' + command.prefix + action + ' MSG-XXXXXXXX*',
          ], '📌');
          return true;
        }
        const result = await activeManager.changeScheduleStatus({
          ...common,
          scheduleId: args[0],
          action: transitions[action],
        });
        await sendResult(sock, jid, msg,
          result.ok ? 'AGENDAMENTO ATUALIZADO' : 'NÃO FOI POSSÍVEL ALTERAR',
          result.ok ? formatSchedule(result.schedule) : reasonLines(result.reason),
          result.ok ? '✅' : '⚠️');
        return true;
      }
    } catch (error) {
      logger?.error?.('[Tico VIP Comunidade][Mensagens programadas] Erro:', error?.stack || error?.message || error);
      await sendResult(sock, jid, msg, 'ERRO AO PROCESSAR AGENDAMENTO', [
        'O Tico não conseguiu concluir esta operação.',
        'Nenhuma outra assinatura ou grupo foi consultado.',
      ], '⚠️');
    }
    return false;
  }

  return { handle };
}

const handlerPadrao = createScheduledMessageHandler();

module.exports = {
  DAY_ALIASES,
  parseDaysToken,
  parseScheduleDefinition,
  formatWeekdays,
  formatSchedule,
  reasonLines,
  createScheduledMessageHandler,
  handleScheduledMessageCommand: (...args) => handlerPadrao.handle(...args),
};
