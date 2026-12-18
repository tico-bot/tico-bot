'use strict';

const { criarContextoParticipantesGrupo } = require('./grupo');
const { formatarIdade, formatarBarraStatus, obterEmojiSexo } = require('./mensagens/filho');
const { comandoDoGrupo } = require('./contexto');

function criarHandlerConsultas(dependencias = {}) {
  const familiaService = dependencias.familiaService;
  const filhoService = dependencias.filhoService;
  const cicloVidaService = dependencias.cicloVidaService;
  const filhoRepository = dependencias.filhoRepository;
  const identidade = dependencias.identidade;
  const enviar = dependencias.enviarMensagemTico;
  const obterRelacionamentos = dependencias.obterRelacionamentos || (() => new Map());
  const criarContextoGrupo = dependencias.criarContextoGrupo || criarContextoParticipantesGrupo;

  if (!familiaService || !filhoService || !cicloVidaService ||
      !filhoRepository || !identidade || typeof enviar !== 'function') {
    throw new TypeError('HandlerConsultas precisa dos serviços de família, filho e ciclo de vida.');
  }

  async function obterVisao(msg, jid) {
    const relacionamentos = obterRelacionamentos();
    const visao = await familiaService.obterVisaoDoParticipante({
      idGrupo: jid,
      msg,
      relacionamentos,
    });
    for (const filho of visao.filhos || []) {
      await cicloVidaService.atualizarAtributosFilho(filho).catch(() => {});
      await cicloVidaService.atualizarGuarda(filho, relacionamentos).catch(() => {});
    }
    return visao;
  }

  async function handleVerFilho(sock, msg, jid) {
    try {
      const visao = await obterVisao(msg, jid);
      const filhos = visao.filhos || [];
      const grupo = filhos.some(filho => filho.adotadoUsuarioId)
        ? await criarContextoGrupo(sock, jid)
        : null;
      if (!filhos.length) {
        return enviar(sock, jid, {
          text: '👶 *NENHUM FILHO REGISTRADO*\n\nVocê ainda não tem filhos registados neste grupo.\n\nUse *' +
            comandoDoGrupo(msg, 'tentarfilho') + '* para tentar ter um filho biológico ou *' +
            comandoDoGrupo(msg, 'adotarfilho', '@pessoa') + '* para iniciar uma adoção.',
        }, { quoted: msg });
      }

      const mencoes = new Set();
      const linhas = ['👶 *SEUS FILHOS (' + filhos.length + ')*', ''];
      for (let i = 0; i < filhos.length; i++) {
        const filho = filhos[i];
        const idade = filho.adotadoUsuarioId ? 'integrante do grupo' : formatarIdade(filho.idade);
        const guarda = filho.guardaAtual || null;
        const pessoaAdotada = filho.adotadoUsuarioId
          ? await grupo?.resolverJidMencao(filho.adotadoUsuarioId)
          : null;
        if (pessoaAdotada) mencoes.add(pessoaAdotada);
        const doente = filho.doente
          ? '\n\n⚠️ *ESTÁ DOENTE*\nUse *' + comandoDoGrupo(msg, 'remediofil') + '* para tratar.'
          : '';

        linhas.push(
          '*' + (i + 1) + '. ' + obterEmojiSexo(filho.sexo) + ' ' + filho.nome +
            ' — ' + idade + '*',
          '✨ Personalidade: ' + (filho.personalidade || 'não definida'),
          '📊 *ATRIBUTOS*',
          '😊 Felicidade: ' + formatarBarraStatus(filho.felicidade),
          '🍽️ Fome: ' + formatarBarraStatus(filho.fome),
          '😴 Sono: ' + formatarBarraStatus(filho.sono),
          '🎈 Alegria: ' + formatarBarraStatus(filho.alegria),
          '🏠 Guarda: *' + (guarda === null
            ? 'compartilhada (casal junto)'
            : identidade.identidadesSeSobrepoem(visao.identidadesParticipante, [guarda])
              ? 'com você hoje'
              : 'com o outro responsável hoje') + '*' +
            (pessoaAdotada ? '\n👤 Pessoa adoptada: @' + pessoaAdotada.split('@')[0] : '') +
            doente,
          '━━━━━━━━━━━━━━━━━━━━━━━━',
          ''
        );
      }
      linhas.push('_Use *' + comandoDoGrupo(msg, 'renomearfilho') + '* para ajustar o nome de exibição._');
      return enviar(sock, jid, {
        text: linhas.join('\n').trim(),
        mentions: [...mencoes],
      }, { quoted: msg });
    } catch (erro) {
      dependencias.logger?.error?.('[Tico Família][Consulta filho]', erro?.stack || erro?.message || erro);
      return enviar(sock, jid, {
        text: '⚠️ Não foi possível consultar a família agora. Tente novamente.',
      }, { quoted: msg }).catch(() => {});
    }
  }

  async function handleFamilia(sock, msg, jid) {
    try {
      const visao = await obterVisao(msg, jid);
      const grupo = await criarContextoGrupo(sock, jid);
      const mencoes = new Set();
      const linhas = ['👨‍👩‍👧‍👦 *SUA FAMÍLIA*'];

      if (visao.nucleos.length) {
        linhas.push('', '👥 *RESPONSÁVEIS E VÍNCULOS*');
        for (const nucleo of visao.nucleos) {
          const [jidA, jidB] = await Promise.all([
            grupo.resolverJidMencao(nucleo.jidA),
            grupo.resolverJidMencao(nucleo.jidB),
          ]);
          if (jidA) mencoes.add(jidA);
          if (jidB) mencoes.add(jidB);
          const nomeVinculo = nucleo.relacionamentoAtual
            ? (visao.casalAtual?.tipo === 'casamento' ? 'Casamento activo' : 'Relacionamento activo')
            : nucleo.familiaAdotiva ? 'Família adoptiva' : 'Responsáveis pelos filhos';
          const membroA = jidA ? '@' + jidA.split('@')[0] : 'participante fora do grupo';
          const membroB = jidB ? '@' + jidB.split('@')[0] : 'participante fora do grupo';
          linhas.push(nomeVinculo + ': ' + membroA + ' + ' + membroB);
        }
      } else {
        linhas.push('', 'Ainda não há um casal ou núcleo familiar registado neste grupo.');
      }

      linhas.push('', '👶 *FILHOS (' + visao.filhos.length + ')*');
      if (!visao.filhos.length) {
        linhas.push('Ainda não há filhos registados neste núcleo familiar.');
      } else {
        for (const filho of visao.filhos) {
          const jidPessoa = filho.adotadoUsuarioId
            ? await grupo.resolverJidMencao(filho.adotadoUsuarioId)
            : null;
          if (jidPessoa) mencoes.add(jidPessoa);
          const idade = filho.adotadoUsuarioId ? 'integrante do grupo' : formatarIdade(filho.idade);
          const origem = filho.adotado ? 'adoptivo' : 'biológico';
          const estado = filho.doente ? ' • ⚠️ doente' : '';
          linhas.push(
            obterEmojiSexo(filho.sexo) + ' *' + filho.nome + '* — ' + idade +
            ' (' + origem + ')' + estado +
            (jidPessoa ? ' — @' + jidPessoa.split('@')[0] : '')
          );
          linhas.push('✨ Personalidade: ' + (filho.personalidade || 'não definida'));
        }
      }

      linhas.push(
        '',
        'Consultar atributos: *' + comandoDoGrupo(msg, 'filho') + '*.',
        'Cuidar: *' + comandoDoGrupo(msg, 'cuidarfilho') + '*.'
      );
      return enviar(sock, jid, {
        text: linhas.join('\n'),
        mentions: [...mencoes],
      }, { quoted: msg });
    } catch (erro) {
      dependencias.logger?.error?.('[Tico Família][Familia]', erro?.stack || erro?.message || erro);
      return enviar(sock, jid, {
        text: '⚠️ Não foi possível consultar a família agora. Tente novamente.',
      }, { quoted: msg }).catch(() => {});
    }
  }

  async function handleRenomearFilho(sock, msg, jid, args = '') {
    try {
      const identidades = await identidade.resolverIdentidadesRemetente(msg);
      const filhos = await filhoRepository.listarPorResponsavel({
        idGrupo: jid,
        identidades,
        ordem: 'nascimento',
      });
      if (!filhos.length) {
        return enviar(sock, jid, {
          text: '👶 *NENHUM FILHO REGISTRADO*\n\nVocê ainda não tem filhos para renomear.',
        }, { quoted: msg });
      }

      const texto = String(args || '').trim();
      if (filhos.length === 1 && !texto) {
        return enviar(sock, jid, {
          text: '✏️ *COMO RENOMEAR*\n\nUse: *' +
            comandoDoGrupo(msg, 'renomearfilho', '<novo nome>') +
            '*\n\nExemplo: *' + comandoDoGrupo(msg, 'renomearfilho', 'Enzo') + '*',
        }, { quoted: msg });
      }

      let alvo;
      let novoNome;
      if (filhos.length === 1) {
        alvo = filhos[0];
        novoNome = texto;
      } else {
        const match = texto.match(/^(\d+)\s+(.+)$/u);
        if (!match) {
          const lista = filhos.map((filho, i) =>
            '  *' + (i + 1) + '.* ' + filho.nome
          ).join('\n');
          return enviar(sock, jid, {
            text: '✏️ *ESCOLHA QUAL FILHO RENOMEAR*\n\nUse: *' +
              comandoDoGrupo(msg, 'renomearfilho', '<número> <novo nome>') +
              '*\n\n👨‍👩‍👧‍👦 *SEUS FILHOS*\n\n' + lista,
          }, { quoted: msg });
        }
        alvo = filhos[Number(match[1]) - 1];
        novoNome = match[2];
      }
      if (!alvo) {
        return enviar(sock, jid, {
          text: '❌ *NÚMERO INVÁLIDO*\n\nUse *' +
            comandoDoGrupo(msg, 'filho') + '* para consultar novamente a lista.',
        }, { quoted: msg });
      }

      const resultado = await filhoService.renomearFilho({
        idGrupo: jid,
        identidades,
        filhoId: alvo._id,
        novoNome,
      });
      if (resultado.status === 'nome_invalido') {
        const mensagem = resultado.motivo === 'nome-muito-longo'
          ? '⚠️ *NOME MUITO LONGO*\n\nO nome pode ter até 20 caracteres.'
          : '⚠️ *NOME INVÁLIDO*\n\nNão use quebras de linha nem o símbolo "@".';
        return enviar(sock, jid, { text: mensagem }, { quoted: msg });
      }
      if (resultado.status !== 'renomeado') {
        return enviar(sock, jid, {
          text: '⚠️ Não foi possível localizar o filho para renomear.',
        }, { quoted: msg });
      }

      return enviar(sock, jid, {
        text: '✅ *NOME ATUALIZADO*\n\n' +
          obterEmojiSexo(resultado.filho.sexo) + ' *' + alvo.nome +
          '* agora se chama *' + resultado.filho.nome + '*!',
      }, { quoted: msg });
    } catch (erro) {
      dependencias.logger?.error?.('[Tico Família][Renomear]', erro?.stack || erro?.message || erro);
      return enviar(sock, jid, {
        text: '⚠️ *NÃO FOI POSSÍVEL RENOMEAR*\n\nO nome permaneceu o mesmo. Tente novamente.',
      }, { quoted: msg }).catch(() => {});
    }
  }

  return Object.freeze({
    handleVerFilho,
    handleFamilia,
    handleRenomearFilho,
  });
}

module.exports = { criarHandlerConsultas };
