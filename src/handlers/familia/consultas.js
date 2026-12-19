'use strict';

const { criarContextoParticipantesGrupo } = require('./grupo');
const { formatarIdade, formatarBarraStatus, obterEmojiSexo } = require('./mensagens/filho');
const { comandoDoGrupo } = require('./contexto');
const { REGRAS_FAMILIA } = require('../../services/familia/config');
const {
  normalizarNomeFilho,
  formatarNomeFilhoParaSelecao,
  selecionarFilhoPorNome,
} = require('../../services/familia/nome-filho');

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
      const contagemNomes = new Map();
      for (const filho of filhos) {
        const chave = normalizarNomeFilho(filho.nome);
        contagemNomes.set(chave, (contagemNomes.get(chave) || 0) + 1);
      }
      const linhas = ['👶 *SEUS FILHOS (' + filhos.length + ')*', ''];
      for (const filho of filhos) {
        const chaveNome = normalizarNomeFilho(filho.nome);
        const nomeExibicao = contagemNomes.get(chaveNome) > 1
          ? formatarNomeFilhoParaSelecao(filho)
          : filho.nome;
        const idade = filho.adotadoUsuarioId ? 'integrante do grupo' : formatarIdade(filho.idade);
        const guarda = filho.guardaAtual || null;
        const pessoaAdotada = filho.adotadoUsuarioId
          ? await grupo?.resolverJidMencao(filho.adotadoUsuarioId)
          : null;
        if (pessoaAdotada) mencoes.add(pessoaAdotada);
        const doente = filho.doente
          ? '\n\n⚠️ *ESTÁ DOENTE*\n💊 Trate com *' +
            comandoDoGrupo(msg, 'remediofil', '"' + nomeExibicao + '"') +
            '* — ' + REGRAS_FAMILIA.CUSTO_REMEDIO.toLocaleString('pt-BR') + ' Pratas.'
          : '';

        linhas.push(
          '*' + obterEmojiSexo(filho.sexo) + ' ' + nomeExibicao +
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
      linhas.push(
        '',
        '_Use sempre o nome da criança para seleccionar o filho. Nomes repetidos mostram origem, sexo, data e código curto para distinguir cada criança._',
        '🍽️ Alimentar (alimento automático): *' + comandoDoGrupo(msg, 'alimentarfilho', '"nome"') + '*',
        '😴 Dormir: *' + comandoDoGrupo(msg, 'dormirfilho', '"nome"') + '*',
        '💗 Carinho: *' + comandoDoGrupo(msg, 'carinhofilho', '"nome"') + '*',
        '🧸 Brincar: *' + comandoDoGrupo(msg, 'brincarfilho', '"nome" <brinquedo>') + '*',
        '🛒 Artigos: *' + comandoDoGrupo(msg, 'lojafamilia') + '*',
        '✏️ Renomear: *' + comandoDoGrupo(msg, 'renomearfilho', '"nome actual" | novo nome') + '*'
      );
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
      const contagemNomes = new Map();
      for (const filho of visao.filhos) {
        const chave = normalizarNomeFilho(filho.nome);
        contagemNomes.set(chave, (contagemNomes.get(chave) || 0) + 1);
      }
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
          const nomeNormalizado = normalizarNomeFilho(filho.nome);
          const nomeExibicao = contagemNomes.get(nomeNormalizado) > 1
            ? formatarNomeFilhoParaSelecao(filho)
            : filho.nome;
          const estado = filho.doente ? ' • ⚠️ doente' : '';
          linhas.push(
            obterEmojiSexo(filho.sexo) + ' *' + nomeExibicao + '* — ' + idade +
            ' (' + origem + ')' + estado +
            (jidPessoa ? ' — @' + jidPessoa.split('@')[0] : '')
          );
          linhas.push('✨ Personalidade: ' + (filho.personalidade || 'não definida'));
          if (filho.doente) {
            linhas.push(
              '💊 Tratar: *' + comandoDoGrupo(msg, 'remediofil', '"' + nomeExibicao + '"') +
                '* — ' + REGRAS_FAMILIA.CUSTO_REMEDIO.toLocaleString('pt-BR') + ' Pratas.'
            );
          }
        }
      }

      linhas.push(
        '',
        'Consultar atributos: *' + comandoDoGrupo(msg, 'filho') + '*.',
        'Alimentar (alimento automático): *' + comandoDoGrupo(msg, 'alimentarfilho', '"nome"') + '*.',
        'Dormir: *' + comandoDoGrupo(msg, 'dormirfilho', '"nome"') + '*.',
        'Carinho: *' + comandoDoGrupo(msg, 'carinhofilho', '"nome"') + '*.',
        'Brincar: *' + comandoDoGrupo(msg, 'brincarfilho', '"nome" <brinquedo>') + '*.'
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

      const partes = String(args || '').split('|');
      if (partes.length !== 2) {
        return enviar(sock, jid, {
          text: '✏️ *COMO RENOMEAR*\n\nUse: *' +
            comandoDoGrupo(msg, 'renomearfilho', '"nome actual" | novo nome') +
            '*\n\nO nome à esquerda identifica a criança. O nome à direita será o novo nome.',
        }, { quoted: msg });
      }

      const nomeAtual = partes[0].trim().replace(/^["']|["']$/gu, '').trim();
      const novoNome = partes[1].trim();
      if (!nomeAtual || !novoNome) {
        return enviar(sock, jid, {
          text: '⚠️ Informe o nome actual e o novo nome, separados por *|*.',
        }, { quoted: msg });
      }

      const selecao = selecionarFilhoPorNome(filhos, nomeAtual);
      if (selecao.status === 'filho_nao_encontrado') {
        return enviar(sock, jid, {
          text: '🔎 Não encontrei um filho chamado *' + nomeAtual + '*. Consulte *' +
            comandoDoGrupo(msg, 'filho') + '*.',
        }, { quoted: msg });
      }
      if (selecao.status === 'nome_ambiguo') {
        const opcoes = selecao.filhos.map(filho =>
          '• ' + filho.nomeParaSelecao
        ).join('\n');
        return enviar(sock, jid, {
          text: '⚠️ *NOME REPETIDO*\n\nHá mais de um filho chamado *' + nomeAtual +
            '*. Copie o nome completo de uma das opções abaixo para renomear a criança certa.\n\n' + opcoes,
        }, { quoted: msg });
      }

      const alvo = selecao.filho;
      const nomeNovoNormalizado = normalizarNomeFilho(novoNome);
      const nomeJaUtilizado = filhos.some(filho =>
        String(filho._id) !== String(alvo._id) &&
        normalizarNomeFilho(filho.nome) === nomeNovoNormalizado
      );
      if (nomeJaUtilizado) {
        return enviar(sock, jid, {
          text: '⚠️ Já existe outro filho chamado *' + novoNome + '*. Escolha um nome único.',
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

  async function handleCuidarFilhosLegado(sock, msg, jid) {
    const linhas = [
      '⚠️ *COMANDO SUBSTITUÍDO*',
      'O comando *' + comandoDoGrupo(msg, 'cuidarfilhos') +
        '* foi substituído por comandos individuais de cuidado.',
      '',
      '🍽️ Alimentar (alimento escolhido automaticamente): *' + comandoDoGrupo(msg, 'alimentarfilho', '"nome"') + '*',
      '😴 Dormir: *' + comandoDoGrupo(msg, 'dormirfilho', '"nome"') + '*',
      '💗 Carinho: *' + comandoDoGrupo(msg, 'carinhofilho', '"nome"') + '*',
      '🧸 Brincar: *' + comandoDoGrupo(msg, 'brincarfilho', '"nome" <brinquedo>') + '*',
      '💊 Remédio: *' + comandoDoGrupo(msg, 'remediofil', '<nome>') + '*',
      '🛒 Comprar alimentos e brinquedos: *' + comandoDoGrupo(msg, 'lojafamilia') + '*',
      '',
      '👶 Consultar filhos e atributos: *' + comandoDoGrupo(msg, 'filho') + '*',
      '👨‍👩‍👧‍👦 Ver a família: *' + comandoDoGrupo(msg, 'familia') + '*',
    ];

    return enviar(sock, jid, {
      text: linhas.join('\\n'),
    }, { quoted: msg });
  }

  return Object.freeze({
    handleVerFilho,
    handleFamilia,
    handleRenomearFilho,
    handleCuidarFilhosLegado,
  });
}

module.exports = { criarHandlerConsultas };
