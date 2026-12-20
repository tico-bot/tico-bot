'use strict';

/**
 * Pipeline único de Slow Mode, Anti-Flood genérico e Anti-Flood da Atividade
 * Semanal. A Atividade Semanal pode continuar a contar sem activar punições.
 */
async function processGroupRateLimitPipeline({
  sock,
  msg,
  jid,
  senderJid,
  senderAlternateJids = [],
  botJid,
  content,
  author,
  isCommand = false,
  messageCountable = false,
  cfgGrupo = null,
  antiFloodPolicy,
  verificarSlowMode,
  verificarAntiFlood,
  reivindicarAcaoAntiFlood,
  processarMensagemAtividade,
  isAdmin,
  normalizarJid,
  avaliarResultadoRemocaoGrupo,
  logError = () => {},
}) {
  if (!jid?.endsWith('@g.us') || !senderJid) return false;

  const atividadeAtiva = cfgGrupo?.atividadeSemanalAtiva === true;
  const antiFloodAtivo = cfgGrupo?.antiFloodAtivo === true;

  // A restrição de reincidência pertence apenas ao Anti-Flood genérico.
  if (antiFloodAtivo && !atividadeAtiva && messageCountable && !isCommand) {
    try {
      const temRestricao = antiFloodPolicy.temRestricao(
        jid, senderJid, senderAlternateJids,
      );
      const ehAdmin = temRestricao
        ? await isAdmin(sock, jid, senderJid, senderAlternateJids).catch(() => true)
        : true;

      if (temRestricao && !ehAdmin) {
        const restricao = antiFloodPolicy.verificarRestricao(
          jid, senderJid, senderAlternateJids,
        );
        if (restricao.ativo) {
          if (restricao.remover) {
            try {
              const resposta = await sock.groupParticipantsUpdate(jid, [senderJid], 'remove');
              const resultado = avaliarResultadoRemocaoGrupo(
                resposta, senderJid, normalizarJid,
              );
              if (resultado.confirmado) {
                antiFloodPolicy.limpar(jid, senderJid, senderAlternateJids);
                await sock.sendMessage(jid, {
                  text:
                    '╔══════════════════════╗\n' +
                    '       🔥 Tico 🔥\n' +
                    '╚══════════════════════╝\n\n' +
                    '🚫 *PARTICIPANTE REMOVIDO*\n' +
                    '━━━━━━━━━━━━━━━━━━━━━━━━\n\n' +
                    '*' + author + '* continuou a enviar mensagens durante a restrição temporária do Anti-Flood.',
                }).catch(() => {});
              } else {
                await sock.sendMessage(jid, {
                  text: '⚠️ O Anti-Flood detectou reincidência de *' + author +
                    '*, mas o WhatsApp não confirmou a remoção. Verifique as permissões do Tico.',
                }).catch(() => {});
              }
            } catch (error) {
              console.error('[AntiFlood] Falha ao remover participante após reincidência:', error?.message || error);
              await sock.sendMessage(jid, {
                text: '⚠️ O Anti-Flood detectou reincidência de *' + author +
                  '*, mas não conseguiu concluir a remoção. Verifique se o Tico é administrador.',
              }).catch(() => {});
            }
            return true;
          }

          try {
            await sock.sendMessage(jid, { delete: msg.key });
          } catch (error) {
            console.warn('[AntiFlood] Não consegui apagar mensagem durante a restrição:', error?.message || error);
            if (restricao.tentativas === 1) {
              await sock.sendMessage(jid, {
                text: '⚠️ O Anti-Flood está a restringir temporariamente este participante, mas o Tico precisa ser administrador para apagar as mensagens.',
              }).catch(() => {});
            }
          }
          return true;
        }
      }
    } catch (error) {
      logError('AntiFlood', error, 'Falha ao aplicar restrição temporária');
    }
  }

  // Slow Mode é independente do estado geral do bot e do Anti-Flood.
  if (!isCommand) {
    try {
      const permitido = await verificarSlowMode(
        sock, jid, senderJid, botJid, senderAlternateJids,
      );
      if (!permitido) return true;
    } catch (error) {
      // Indisponibilidade temporária do banco não deve paralisar o grupo.
      logError('SlowMode', error, 'Falha ao consultar o intervalo; mensagem liberada em modo seguro');
    }
  }

  if (!messageCountable) return false;

  // A actividade semanal contabiliza mesmo com Anti-Flood desligado.
  // Os seus limites de flood só são aplicados quando o Anti-Flood está activo.
  if (atividadeAtiva) {
    try {
      const resultado = await processarMensagemAtividade({
        sock,
        jid,
        senderJid,
        alternateJids: senderAlternateJids,
        content,
        author,
        enabled: true,
      });
      return resultado?.violacao === true;
    } catch (error) {
      logError('AtividadeAntiFlood', error, 'Falha ao fiscalizar actividade semanal');
      return false;
    }
  }

  if (!antiFloodAtivo || isCommand) return false;

  try {
    const tipoMensagem = antiFloodPolicy.classificarTipoMensagem(content);
    const flood = await verificarAntiFlood(
      sock, jid, senderJid, botJid, senderAlternateJids, tipoMensagem,
    );
    if (!flood) return false;

    // Só uma instância tenta remover o mesmo participante durante o cooldown.
    const podeRemover = await reivindicarAcaoAntiFlood(
      jid, senderJid, senderAlternateJids,
    );
    if (!podeRemover) {
      await sock.sendMessage(jid, { delete: msg.key }).catch(() => {});
      return true;
    }

    const sancao = antiFloodPolicy.registrarViolacao(
      jid, senderJid, senderAlternateJids,
    );
    if (sancao.acao === 'aviso') {
      await sock.sendMessage(jid, {
        text:
          '╔══════════════════════╗\n' +
          '       🔥 Tico 🔥\n' +
          '╚══════════════════════╝\n\n' +
          '⚠️ *AVISO DE ANTI-FLOOD*\n' +
          '━━━━━━━━━━━━━━━━━━━━━━━━\n\n' +
          '*' + author + '*, estás a enviar mensagens demasiado depressa. Reduz o ritmo para evitar uma restrição temporária.',
        mentions: [senderJid],
      }).catch(() => {});
      return true;
    }

    if (sancao.acao === 'restricao') {
      await sock.sendMessage(jid, {
        text:
          '╔══════════════════════╗\n' +
          '       🔥 Tico 🔥\n' +
          '╚══════════════════════╝\n\n' +
          '🔇 *RESTRIÇÃO TEMPORÁRIA*\n' +
          '━━━━━━━━━━━━━━━━━━━━━━━━\n\n' +
          '*' + author + '* voltou a exceder o limite. As próximas mensagens serão apagadas durante 60 segundos. Se insistir, poderá ser removido do grupo.',
        mentions: [senderJid],
      }).catch(() => {});
      return true;
    }

    if (sancao.acao !== 'remocao') return true;

    try {
      const resposta = await sock.groupParticipantsUpdate(jid, [senderJid], 'remove');
      const resultado = avaliarResultadoRemocaoGrupo(
        resposta, senderJid, normalizarJid,
      );
      if (!resultado.confirmado) {
        const status = resultado.status == null
          ? 'sem confirmação do WhatsApp'
          : 'status ' + resultado.status;
        await sock.sendMessage(jid, {
          text:
            '╔══════════════════════╗\n' +
            '       🔥 Tico 🔥\n' +
            '╚══════════════════════╝\n\n' +
            '⚠️ *ANTI-FLOOD: REMOÇÃO NÃO CONFIRMADA*\n' +
            '━━━━━━━━━━━━━━━━━━━━━━━━\n\n' +
            'Detectei excesso de mensagens de *' + author +
            '*, mas o WhatsApp não confirmou a remoção (' + status + ').\n\n' +
            '🔧 Confira se o Tico é administrador e possui permissão para remover participantes.',
        }).catch(() => {});
        return true;
      }

      await sock.sendMessage(jid, {
        text:
          '╔══════════════════════╗\n' +
          '       🔥 Tico 🔥\n' +
          '╚══════════════════════╝\n\n' +
          '🚫 *PARTICIPANTE REMOVIDO*\n' +
          '━━━━━━━━━━━━━━━━━━━━━━━━\n\n' +
          '*' + author + '* ultrapassou o limite de mensagens do Anti-Flood.',
      }).catch(() => {});
      return true;
    } catch (error) {
      console.error('[AntiFlood] Não consegui remover participante:', error?.message || error);
      await sock.sendMessage(jid, {
        text: '⚠️ *Anti-Flood detectou excesso de mensagens*, mas não conseguiu concluir a remoção.\n' +
          'Verifique se o Tico é administrador e possui permissão para remover participantes.',
      }).catch(() => {});
      return true;
    }
  } catch (error) {
    // Falha na consulta de configuração/permissões não deve derrubar o roteador.
    console.error('[AntiFlood] Erro ao verificar:', error?.message || error);
    return false;
  }
}

module.exports = {
  processGroupRateLimitPipeline,
};
