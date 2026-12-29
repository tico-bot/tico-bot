'use strict';

function registerGroupParticipantsUpdateEvent(sock, dependencies = {}) {
  if (!sock?.ev?.on || typeof sock.ev.off !== 'function') {
    throw new TypeError('O socket precisa disponibilizar ev.on() e ev.off().');
  }

  const {
    invalidateGroupMetadataCached,
    atividadeSemanalHandler,
    relacionamentoHandler,
    relacionamentos,
    saveData,
    processarBemVindo,
    getParticipantJids,
    normalizarJidUsuario,
    normalizarJidComDominio,
    resolveIdentityAliases,
    Filho,
    CarteiraGrupo,
    GrupoConfig,
    tratarSaidaPessoaAdotada,
    onAgendaLeave,
    onSeasonLeave,
    onCommunityGameLeave,
    onCommunityBoardLeave,
    onGroupReportLeave,
    logger = console,
  } = dependencies;

  const requiredFunctions = {
    invalidateGroupMetadataCached,
    saveData,
    processarBemVindo,
    getParticipantJids,
    normalizarJidUsuario,
    normalizarJidComDominio,
    resolveIdentityAliases,
  };
  for (const [name, value] of Object.entries(requiredFunctions)) {
    if (typeof value !== 'function') throw new TypeError(name + ' precisa ser uma função.');
  }
  if (!atividadeSemanalHandler || !relacionamentoHandler || !Filho || !CarteiraGrupo || !GrupoConfig) {
    throw new TypeError('Os handlers de actividade/relacionamento e os modelos de grupo/família são obrigatórios.');
  }

  const handleUpdate = async ({ id, participants, action }) => {
    invalidateGroupMetadataCached(id);

    if (action === 'add') {
      for (const participant of participants) {
        await atividadeSemanalHandler.registrarEntradaGrupo(id, participant).catch(error => {
          logger.error('[AtividadeSemanal] Falha ao registar entrada de participante:', error?.message || error);
        });

        const participantIds = getParticipantJids(participant);
        const participantJid = participantIds.find(value => value.endsWith('@s.whatsapp.net'))
          || participantIds[0];
        if (!participantJid) continue;

        try {
          const governance = require('../tico-group-governance');
          if (await governance.has(id, participantIds, 'return')) {
            const metadata = await sock.groupMetadata(id);
            const { participantFor, participantRole } = require('../tico-group-panel-access');
            const target = participantFor(metadata, typeof participant === 'object' ? participant.id || participantJid : participantJid);
            const bot = participantFor(metadata, sock.user.id) || participantFor(metadata, sock.user.lid);
            if (target && bot && participantRole(target, metadata) === 'member' &&
                participantRole(bot, metadata) !== 'member' && target !== bot) {
              const ids = governance.verifiedIds(metadata, target);
              if (await governance.has(id, ids, 'return')) {
                const { applyModerationConsequence } = require('../tico-security/moderation-consequence');
                const result = await applyModerationConsequence({
                  sock, jid: id, msg: { key: { remoteJid: id, participant: participantJid } },
                  mode: 'ban', participantJid: target.id || participantJid, participantAlternateJids: ids,
                  warningText: 'Retorno bloqueado pela administração do grupo.', failureLabel: 'bloqueio de retorno',
                });
                await governance.recordOutcome(id, 'return-removal', result.removed, ids).catch(error =>
                  logger.error('[Moderação] Auditoria indisponível:', error?.message || error));
                if (result.removed) continue;
              }
            }
          }
        } catch (error) {
          logger.error('[Moderação] Falha ao verificar bloqueio de retorno:', error?.message || error);
        }

        const displayName = typeof participant === 'object'
          ? (participant.notify || participant.name || participant.verifiedName)
          : undefined;
        await processarBemVindo(sock, id, participantJid, displayName, participantIds);
      }
      return;
    }

    if (action !== 'remove' && action !== 'leave') return;

    const botIds = new Set([
      normalizarJidUsuario(sock.user?.id),
      normalizarJidComDominio(sock.user?.lid, 'lid'),
    ].filter(Boolean));
    const botLeft = participants.some(participant =>
      getParticipantJids(participant).some(participantId => botIds.has(participantId))
    );

    if(typeof onAgendaLeave==='function'||typeof onSeasonLeave==='function'||typeof onCommunityGameLeave==='function'||typeof onCommunityBoardLeave==='function'||typeof onGroupReportLeave==='function')try{
      const ids=botLeft?[]:await resolveIdentityAliases(participants.flatMap(getParticipantJids),{verifiedOnly:true});
      if(typeof onAgendaLeave==='function')await onAgendaLeave(id,ids,{botLeft}).catch(error=>logger.error('[Agenda] Falha ao atualizar presenças:',error?.code||error?.name));
      if(typeof onSeasonLeave==='function')await onSeasonLeave(id,ids,{botLeft}).catch(error=>logger.error('[Temporadas] Falha ao atualizar participantes:',error?.code||error?.name));
      if(typeof onCommunityGameLeave==='function')await onCommunityGameLeave(id,ids,{botLeft}).catch(error=>logger.error('[Jogos comunitários] Falha ao atualizar participantes:',error?.code||error?.name));
      if(typeof onCommunityBoardLeave==='function')await onCommunityBoardLeave(id,ids,{botLeft}).catch(error=>logger.error('[Mural] Falha ao atualizar participantes:',error?.code||error?.name));
      if(typeof onGroupReportLeave==='function')await onGroupReportLeave(id,ids,{botLeft}).catch(error=>logger.error('[Relatórios] Falha ao atualizar participantes:',error?.code||error?.name));
    }catch(error){logger.error('[Grupo] Falha ao verificar identidades de saída:',error?.code||error?.name);}
    if (botLeft) {
      logger.log(`🚪 Bot foi removido ou saiu do grupo ${id}. Limpando dados do ranking e integrantes do grupo...`);
      await atividadeSemanalHandler.limparGrupoAtividade(id).catch(error => {
        logger.error('[AtividadeSemanal] Falha ao limpar dados do grupo:', error?.message || error);
      });
      await CarteiraGrupo.deleteMany({ idGrupo: id });
      await GrupoConfig.deleteOne({ idGrupo: id });
      return;
    }

    const relationshipsClosed = await relacionamentoHandler.handleGroupParticipantLeave(
      sock, id, participants, action, relacionamentos
    );
    if (relationshipsClosed > 0) {
      saveData();
      logger.log('[relacionamento] Encerrados automaticamente ' + relationshipsClosed + ' vínculo(s) após saída de participante.');
    }

    // Expande somente aliases PN/LID confirmados e variantes brasileiras.
    const targetJids = [...new Set(participants.flatMap(getParticipantJids))];
    await atividadeSemanalHandler.registrarSaidaGrupo(id, participants).catch(error => {
      logger.error('[AtividadeSemanal] Falha ao registar saída de participante:', error?.message || error);
    });
    const resolvedJids = await resolveIdentityAliases(targetJids, { includeBrazilianVariants: true });

    if (resolvedJids.length) {
      let filhosRemovidos = [];
      let quantidadeRemovida = 0;

      if (typeof tratarSaidaPessoaAdotada === 'function') {
        const resultadoFamilia = await tratarSaidaPessoaAdotada({
          idGrupo: id,
          identidades: resolvedJids,
        });
        filhosRemovidos = Array.isArray(resultadoFamilia?.filhos)
          ? resultadoFamilia.filhos
          : [];
        quantidadeRemovida = Number(
          resultadoFamilia?.quantidadeRemovida || filhosRemovidos.length
        );
      } else {
        // Compatibilidade para consumidores antigos do Runtime durante a migração.
        const filhosAdotivos = await Filho.find({
          idGrupo: id,
          adotado: true,
          adotadoUsuarioId: { $in: resolvedJids },
        }).select('_id nome').lean();

        if (filhosAdotivos.length) {
          const idsFilhosRemovidos = filhosAdotivos.map(filho => filho._id);
          const resultadoRemocaoFamilia = await Filho.deleteMany({
            _id: { $in: idsFilhosRemovidos },
            idGrupo: id,
            adotado: true,
          });
          quantidadeRemovida = Number(resultadoRemocaoFamilia?.deletedCount || 0);
          filhosRemovidos = filhosAdotivos.slice(0, quantidadeRemovida);
        }
      }

      if (quantidadeRemovida > 0) {
        logger.log(
          '[família] Removidos ' + quantidadeRemovida +
          ' vínculo(s) de adoção após a saída de participante do grupo ' + id + '.'
        );

        for (const filho of filhosRemovidos.slice(0, quantidadeRemovida)) {
          const nome = String(filho.nome || 'Um integrante')
            .replace(/[\r\n]+/gu, ' ')
            .trim()
            .slice(0, 40) || 'Um integrante';
          await sock.sendMessage(id, {
            text:
              '🏠 *VÍNCULO DA FAMÍLIA ENCERRADO*\n\n' +
              '👋 *' + nome + '* saiu do grupo.\n\n' +
              'O vínculo de filho adotivo foi removido desta família. ' +
              'Os demais responsáveis e filhos permanecem registados.',
          }).catch(error => {
            logger.error('[família] Não foi possível avisar sobre a saída do filho adotivo:', error?.message || error);
          });
        }
      }
    }

    const deleted = await CarteiraGrupo.deleteMany({
      idGrupo: id,
      idWhatsApp: { $in: resolvedJids },
    });

    if (deleted.deletedCount > 0) {
      logger.log(`👤 Removidos ${deleted.deletedCount} integrante(s) que saíram do grupo ${id} do ranking.`);
    }
  };

  sock.ev.on('group-participants.update', handleUpdate);

  let disposed = false;
  return () => {
    if (disposed) return false;
    disposed = true;
    sock.ev.off('group-participants.update', handleUpdate);
    return true;
  };
}

module.exports = {
  registerGroupParticipantsUpdateEvent,
};
