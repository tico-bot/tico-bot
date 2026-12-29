'use strict';

const catalogo = require('../../../config/tico-creatures');
const { resolverContextoExplorador, montarFichaIndividual } = require('./consultas');
const { criarServicoEquipaTecnicas } = require('../../../utils/games/tico-creatures/equipa-tecnicas');
const { obterAtivacaoGrupo } = require('../../../utils/games/tico-creatures/ativacao');
const { formatarCartaoCriatura, formatarFeedbackCriatura, textoSeguro, enviarFichaComArte } = require('./mensagens');

const servicoPadrao = criarServicoEquipaTecnicas({
  isEnabled: groupId => obterAtivacaoGrupo('team', groupId),
});

function prefixoSeguro() {
  return '!';
}

function interpretarIndice(valor) {
  const texto = String(valor ?? '').trim();
  if (!/^\d{1,5}$/u.test(texto)) return null;
  const indice = Number(texto);
  return Number.isSafeInteger(indice) && indice >= 1 ? indice : null;
}

function analisarAcaoEquipa(argumento) {
  const partes = String(argumento || '').trim().split(/\s+/u).filter(Boolean);
  if (!partes.length) return { acao: 'LISTAR' };
  const acao = partes[0].toLocaleLowerCase('pt-BR');
  if (['add', 'adicionar'].includes(acao) && partes.length === 2) {
    const indice = interpretarIndice(partes[1]);
    return indice ? { acao: 'ADICIONAR', indice } : null;
  }
  if (['rm', 'remover'].includes(acao) && partes.length === 2) {
    const indice = interpretarIndice(partes[1]);
    return indice ? { acao: 'REMOVER', indice } : null;
  }
  return null;
}

function analisarTecnicas(argumento) {
  const correspondencia = String(argumento || '').trim()
    .match(/^(\d{1,5})(?:\s+(equipar|retirar)\s+(\d{1,2}))?$/iu);
  if (!correspondencia) return null;
  const indiceCriatura = interpretarIndice(correspondencia[1]);
  const indiceTecnica = correspondencia[3] ? interpretarIndice(correspondencia[3]) : null;
  if (!indiceCriatura || (correspondencia[3] && !indiceTecnica)) return null;
  return {
    indiceCriatura,
    acao: correspondencia[2] ? correspondencia[2].toLocaleUpperCase('pt-BR') : 'LISTAR',
    indiceTecnica,
  };
}

function obterAtivacaoEquipaPadrao(groupId, options) {
  return obterAtivacaoGrupo('team', groupId, options);
}

function criarHandlersEquipaTecnicas({
  servico = servicoPadrao,
  consultas,
  resolverContexto = resolverContextoExplorador,
  isEnabled = obterAtivacaoEquipaPadrao,
} = {}) {
  async function obterContexto(msg, jid, dependencias) {
    return resolverContexto(msg, jid, dependencias.identityContext || null);
  }

  async function obterCriatura(contexto, indice) {
    const resultado = await (consultas || require('./consultas').criarConsultas())
      .consultarCriaturaPorIndice(contexto.ownerKey, contexto.groupId, indice);
    return resultado.criatura || null;
  }

  async function responder(sock, jid, msg, texto) {
    return sock.sendMessage(jid, { text: texto }, { quoted: msg });
  }

  async function validarContexto(sock, msg, jid, dependencias) {
    const contexto = await obterContexto(msg, jid, dependencias);
    if (!contexto) {
      await responder(sock, jid, msg, formatarFeedbackCriatura(
        'A equipa e as técnicas são vinculadas à coleção do grupo. Envie o comando dentro de um grupo.',
        'aviso'
      ));
      return null;
    }
    if ((await isEnabled(contexto.groupId)) !== true) {
      await responder(sock, jid, msg, formatarFeedbackCriatura(
        'A gestão de equipa e técnicas ainda não foi activada neste grupo.',
        'info'
      ));
      return null;
    }
    return contexto;
  }

  async function handleEquipe(sock, msg, jid, argumento = '', prefixo = '!', dependencias = {}) {
    try {
      const contexto = await validarContexto(sock, msg, jid, dependencias);
      if (!contexto) return;
      const pedido = analisarAcaoEquipa(argumento);
      if (!pedido) {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'Use !equipe, !equipe add <número> ou !equipe rm <número>.',
          'aviso'
        ));
      }

      if (pedido.acao === 'LISTAR') {
        const resultado = await servico.consultarEquipe(contexto);
        if (resultado.status !== 'OK') {
          return responder(sock, jid, msg, formatarFeedbackCriatura(
            'Não consegui consultar a equipa agora.', 'erro'
          ));
        }
        const linhas = [
          '⚔️ *Membros:* ' + resultado.team.length + '/3',
          '✦ *Companheiro:* ' + (resultado.companionCreatureId
            ? 'seleccionado na equipa'
            : 'ainda não definido'),
          '',
        ];
        if (!resultado.team.length) {
          linhas.push('A equipa ainda está vazia.', 'Adicione uma criatura com !equipe add <número>.');
        } else {
          resultado.team.forEach((criatura, indice) => {
            const especie = catalogo.obterEspeciePorId(criatura.speciesId);
            const nome = textoSeguro(criatura.nickname || especie?.name || 'Criatura', 35);
            const marcas = [];
            if (criatura.creatureId === resultado.companionCreatureId) marcas.push('✦ Companheiro');
            linhas.push(
              (indice + 1) + '. *' + nome + '* — Nv. ' + (Number(criatura.level) || 1) +
              (marcas.length ? ' · ' + marcas.join('') : '')
            );
          });
          linhas.push('', 'Use !equipe add <número> ou !equipe rm <número> para alterar a equipa.');
          linhas.push('Use !companheiro <número> para escolher o companheiro principal.');
        }
        return responder(sock, jid, msg, formatarCartaoCriatura('⚔️ EQUIPA DO EXPLORADOR', linhas));
      }

      const criatura = await obterCriatura(contexto, pedido.indice);
      if (!criatura) {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'Não encontrei essa criatura na sua coleção deste grupo.', 'aviso'
        ));
      }

      const args = { ...contexto, creatureId: criatura.creatureId };
      const resultado = pedido.acao === 'ADICIONAR'
        ? await servico.adicionarCriatura(args)
        : await servico.removerCriatura(args);
      const mensagens = {
        ADDED: 'A criatura entrou na equipa.',
        ALREADY_IN_TEAM: 'Esta criatura já faz parte da equipa.',
        TEAM_FULL: 'A equipa já tem três criaturas. Retire um membro antes de adicionar outro.',
        REMOVED: 'A criatura foi retirada da equipa. O indivíduo continua na sua coleção.',
        NOT_IN_TEAM: 'Esta criatura não faz parte da equipa.',
        CONFLICT_RETRY: 'A equipa mudou ao mesmo tempo. Consulte !equipe e repita a operação.',
        CREATURE_NOT_FOUND: 'Não encontrei essa criatura na sua coleção.',
      };
      const sucesso = ['ADDED', 'REMOVED', 'ALREADY_IN_TEAM'].includes(resultado.status);
      return responder(sock, jid, msg, formatarFeedbackCriatura(
        mensagens[resultado.status] || 'Não consegui alterar a equipa.',
        sucesso ? 'sucesso' : 'aviso'
      ));
    } catch (error) {
      console.error('[TicoCreatures] Falha ao gerir equipa:', error?.message || error);
      return responder(sock, jid, msg, formatarFeedbackCriatura(
        'Ocorreu uma falha ao gerir a equipa. A coleção de criaturas não foi apagada nem duplicada.',
        'erro'
      ));
    }
  }

  async function handleCompanheiro(sock, msg, jid, argumento = '', prefixo = '!', dependencias = {}) {
    try {
      const contexto = await validarContexto(sock, msg, jid, dependencias);
      if (!contexto) return;
      if (!String(argumento || '').trim()) {
        const info = await servico.consultarEquipe(contexto);
        const criatura = (info.team || []).find(item => item.creatureId === info.companionCreatureId);
        const especie = criatura && catalogo.obterEspeciePorId(criatura.speciesId);
        if (!especie) return responder(sock,jid,msg,formatarFeedbackCriatura('Você ainda não tem um companheiro principal. Use !equipe add <número> e depois !companheiro <número>.','info'));
        return (dependencias.enviarFicha || enviarFichaComArte)(sock,jid,msg,especie.speciesId,montarFichaIndividual(criatura,especie,{companheiro:true}),{formId:criatura.currentFormId});
      }
      const indice = interpretarIndice(argumento);
      if (!indice) {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'Use !companheiro <número> para escolher uma criatura que já esteja na equipa.',
          'aviso'
        ));
      }
      const criatura = await obterCriatura(contexto, indice);
      if (!criatura) {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'Não encontrei essa criatura na sua coleção deste grupo.', 'aviso'
        ));
      }
      const resultado = await servico.definirCompanheiro({
        ...contexto,
        creatureId: criatura.creatureId,
      });
      const mensagens = {
        COMPANION_SET: 'O companheiro principal foi actualizado.',
        ALREADY_COMPANION: 'Esta criatura já é o seu companheiro principal.',
        NOT_IN_TEAM: 'Primeiro adicione a criatura à equipa com !equipe add ' + indice + '.',
        CONFLICT_RETRY: 'A equipa mudou ao mesmo tempo. Consulte !equipe e repita a operação.',
      };
      const sucesso = ['COMPANION_SET', 'ALREADY_COMPANION'].includes(resultado.status);
      return responder(sock, jid, msg, formatarFeedbackCriatura(
        mensagens[resultado.status] || 'Não consegui alterar o companheiro.',
        sucesso ? 'sucesso' : 'aviso'
      ));
    } catch (error) {
      console.error('[TicoCreatures] Falha ao definir companheiro:', error?.message || error);
      return responder(sock, jid, msg, formatarFeedbackCriatura(
        'Não consegui actualizar o companheiro agora.', 'erro'
      ));
    }
  }

  async function handleTecnicas(sock, msg, jid, argumento = '', prefixo = '!', dependencias = {}) {
    try {
      const contexto = await validarContexto(sock, msg, jid, dependencias);
      if (!contexto) return;
      const pedido = analisarTecnicas(argumento);
      if (!pedido) {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'Use !tecnicas <criatura>, !tecnicas <criatura> equipar <técnica> ou !tecnicas <criatura> retirar <técnica>.',
          'aviso'
        ));
      }
      const criatura = await obterCriatura(contexto, pedido.indiceCriatura);
      if (!criatura) {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'Não encontrei essa criatura na sua coleção deste grupo.', 'aviso'
        ));
      }

      const args = { ...contexto, creatureId: criatura.creatureId };
      const lista = await servico.consultarTecnicas(args);
      if (lista.status !== 'OK') {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'Não consegui consultar as técnicas desta criatura.', 'erro'
        ));
      }

      if (pedido.acao === 'LISTAR') {
        const linhas = [
          '🐾 *Criatura:* ' + textoSeguro(criatura.nickname || catalogo.obterEspeciePorId(criatura.speciesId)?.name, 40),
          '◇ *Espaços desbloqueados:* ' + lista.slots,
          '⚔️ *Técnicas equipadas:* ' + lista.equippedCount + '/' + lista.slots,
          '',
        ];
        if (!lista.tecnicas.length) {
          linhas.push('Esta criatura ainda não possui técnicas aprendidas.');
        } else {
          lista.tecnicas.forEach((tecnica, indice) => {
            linhas.push(
              (indice + 1) + '. ' + (tecnica.equipped ? '✅' : '▫️') + ' *' +
              textoSeguro(tecnica.name, 40) + '* · ' + textoSeguro(tecnica.affinity, 20)
            );
            linhas.push('   ' + textoSeguro(tecnica.description, 100));
          });
          linhas.push('', 'Use !tecnicas ' + pedido.indiceCriatura + ' equipar <número> ou retirar <número>.');
        }
        return responder(sock, jid, msg, formatarCartaoCriatura('✦ TÉCNICAS DA CRIATURA', linhas));
      }

      const tecnica = lista.tecnicas[pedido.indiceTecnica - 1];
      if (!tecnica) {
        return responder(sock, jid, msg, formatarFeedbackCriatura(
          'Não existe uma técnica aprendida com esse número. Consulte !tecnicas ' + pedido.indiceCriatura + '.',
          'aviso'
        ));
      }

      const resultado = pedido.acao === 'EQUIPAR'
        ? await servico.equiparTecnica({ ...args, techniqueId: tecnica.moveId })
        : await servico.desequiparTecnica({ ...args, techniqueId: tecnica.moveId });
      const mensagens = {
        EQUIPPED: 'A técnica ' + tecnica.name + ' foi equipada.',
        UNEQUIPPED: 'A técnica ' + tecnica.name + ' foi retirada dos espaços equipados.',
        ALREADY_EQUIPPED: 'Esta técnica já está equipada.',
        NOT_EQUIPPED: 'Esta técnica não está equipada.',
        SLOT_LIMIT: 'A criatura já ocupou todos os espaços desbloqueados (' + resultado.slots + ').',
        NOT_LEARNED: 'A criatura ainda não aprendeu esta técnica.',
        TECHNIQUE_NOT_FOUND: 'A técnica não existe no catálogo.',
        SPECIES_NOT_COMPATIBLE: 'Esta técnica não é compatível com a espécie.',
        CONFLICT_RETRY: 'A progressão mudou ao mesmo tempo. Consulte as técnicas e repita a operação.',
      };
      const sucesso = ['EQUIPPED', 'UNEQUIPPED', 'ALREADY_EQUIPPED', 'NOT_EQUIPPED'].includes(resultado.status);
      return responder(sock, jid, msg, formatarFeedbackCriatura(
        mensagens[resultado.status] || 'Não consegui actualizar as técnicas.',
        sucesso ? 'sucesso' : 'aviso'
      ));
    } catch (error) {
      console.error('[TicoCreatures] Falha ao gerir técnicas:', error?.message || error);
      return responder(sock, jid, msg, formatarFeedbackCriatura(
        'Não consegui actualizar as técnicas agora. Nenhuma técnica incompatível foi aplicada.',
        'erro'
      ));
    }
  }

  return { handleEquipe, handleCompanheiro, handleTecnicas };
}

const handlers = criarHandlersEquipaTecnicas();

module.exports = {
  interpretarIndice,
  analisarAcaoEquipa,
  analisarTecnicas,
  obterAtivacaoEquipaPadrao,
  criarHandlersEquipaTecnicas,
  ...handlers,
};
