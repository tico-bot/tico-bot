'use strict';

const { formatarDuracao } = require('../../utils/tempo');
const { formatarBarraStatus, obterEmojiSexo } = require('./mensagens/filho');
const { comandoDoGrupo } = require('./contexto');
const { ITENS_LOJA } = require('../../config/economia');

const ATRIBUTOS = Object.freeze({
  fome: { nome: 'Fome', emoji: '🍽️' },
  sono: { nome: 'Sono', emoji: '😴' },
  felicidade: { nome: 'Felicidade', emoji: '😊' },
  alegria: { nome: 'Alegria', emoji: '🎈' },
});

function removerPrefixo(caption, comando) {
  const texto = String(caption || '').trim();
  return texto.replace(new RegExp('^[!.,/]' + comando + '\s*', 'iu'), '').trim();
}

function limparNome(valor) {
  return String(valor || '').trim().replace(/^["']|["']$/gu, '').trim();
}

function extrairNomeEItem(argumentos) {
  const texto = String(argumentos || '').trim();
  const citado = texto.match(/^"([^"]+)"\s+([^\s]+)$/u);
  if (citado) return { nomeFilho: limparNome(citado[1]), item: citado[2] };
  const partes = texto.split(/\s+/u).filter(Boolean);
  if (partes.length < 2) return { nomeFilho: '', item: '' };
  const item = partes.pop();
  return { nomeFilho: limparNome(partes.join(' ')), item };
}

function criarHandlerCuidados(dependencias = {}) {
  const cuidadosService = dependencias.cuidadosService;
  const saudeService = dependencias.saudeService;
  const enviar = dependencias.enviarMensagemTico;

  if (!cuidadosService || !saudeService || typeof enviar !== 'function') {
    throw new TypeError('HandlerCuidados precisa dos serviços de cuidados e saúde.');
  }

  async function enviarAjuda(sock, msg, jid, comando, exemplo) {
    return enviar(sock, jid, {
      text: '👶 *IDENTIFIQUE O FILHO PELO NOME*\n\nUse: *' +
        comandoDoGrupo(msg, comando, '<nome do filho>' + (exemplo ? ' ' + exemplo : '')) +
        '*\n\nConsulte os nomes com *' + comandoDoGrupo(msg, 'filho') + '*.',
    }, { quoted: msg });
  }

  function montarLinhaAtributo(filho, atributo) {
    const regra = ATRIBUTOS[atributo];
    return regra.emoji + ' ' + regra.nome + ': ' + formatarBarraStatus(filho[atributo]);
  }

  function montarLinhaItem(acao, item) {
    if (!item) return '';
    const nome = ITENS_LOJA[item]?.nome || item;
    const rotulo = acao === 'alimentar' ? '🍽️ Alimento escolhido' : '🧸 Brinquedo utilizado';
    return rotulo + ': *' + nome + '*\n';
  }

  async function executarAcao(sock, msg, jid, acao, caption) {
    const comando = {
      alimentar: 'alimentarfilho',
      dormir: 'dormirfilho',
      carinho: 'carinhofilho',
      brincar: 'brincarfilho',
    }[acao];
    const argumentos = removerPrefixo(caption, comando);
    const requerBrinquedo = acao === 'brincar';
    const { nomeFilho, item } = requerBrinquedo
      ? extrairNomeEItem(argumentos)
      : { nomeFilho: limparNome(argumentos), item: null };

    if (!nomeFilho || (requerBrinquedo && !item)) {
      return enviarAjuda(
        sock,
        msg,
        jid,
        comando,
        requerBrinquedo ? '<brinquedo>' : ''
      );
    }

    try {
      const metodo = {
        alimentar: 'alimentarFilho',
        dormir: 'dormirFilho',
        carinho: 'demonstrarCarinho',
        brincar: 'brincarComFilho',
      }[acao];
      const resultado = await cuidadosService[metodo]({
        idGrupo: jid,
        msg,
        nomeFilho,
        item,
        relacionamentos: dependencias.obterRelacionamentos?.() || new Map(),
      });

      if (resultado.status === 'participante_nao_identificado') {
        return enviar(sock, jid, { text: '⚠️ Não consegui identificar o responsável.' }, { quoted: msg });
      }
      if (resultado.status === 'nome_obrigatorio') {
        return enviarAjuda(sock, msg, jid, comando, requerBrinquedo ? '<brinquedo>' : '');
      }
      if (resultado.status === 'filho_nao_encontrado') {
        return enviar(sock, jid, {
          text: '🔎 Não encontrei um filho chamado *' + nomeFilho +
            '* na sua família. Consulte *' + comandoDoGrupo(msg, 'filho') + '* e confira a grafia.',
        }, { quoted: msg });
      }
      if (resultado.status === 'nome_ambiguo') {
        const opcoes = resultado.filhos.map(filho =>
          '• ' + filho.nome
        ).join('\n');
        return enviar(sock, jid, {
          text: '⚠️ *NOME REPETIDO*\n\nHá mais de um filho com esse nome. Copie o nome completo de uma das opções abaixo, incluindo os detalhes entre parênteses.\n\n' + opcoes,
        }, { quoted: msg });
      }
      if (resultado.status === 'guarda_de_outro_responsavel') {
        return enviar(sock, jid, {
          text: '🏠 *' + (resultado.filho?.nome || nomeFilho) +
            '* está sob a guarda do outro responsável neste momento. Só ele pode realizar este cuidado.',
        }, { quoted: msg });
      }
      if (resultado.status === 'atributo_cheio') {
        return enviar(sock, jid, {
          text: '✅ *' + (resultado.filho?.nome || nomeFilho) +
            '* não precisa desta acção agora. O atributo já está em 100%.',
        }, { quoted: msg });
      }
      if (resultado.status === 'item_invalido') {
        return enviar(sock, jid, {
          text: '📦 Item não reconhecido. Consulte *' + comandoDoGrupo(msg, 'lojafamilia') +
            '* para ver os artigos disponíveis.',
        }, { quoted: msg });
      }
      if (resultado.status === 'item_indisponivel') {
        const texto = acao === 'alimentar'
          ? '🍽️ Você não possui alimentos no inventário familiar. Compre algum na *' +
            comandoDoGrupo(msg, 'lojafamilia') + '* e tente novamente.'
          : '🛒 Você não possui *' + item + '* no inventário familiar. Compre-o com *' +
            comandoDoGrupo(msg, 'buy', item) + '* e consulte *' + comandoDoGrupo(msg, 'inventario') + '*.';
        return enviar(sock, jid, { text: texto }, { quoted: msg });
      }
      if (resultado.status === 'descanso_em_andamento') {
        return enviar(sock, jid, {
          text: '😴 *' + (resultado.filho?.nome || nomeFilho) +
            '* já está a descansar. O descanso termina em *' +
            formatarDuracao(resultado.restanteMs) + '*.',
        }, { quoted: msg });
      }
      if (resultado.status === 'cooldown') {
        return enviar(sock, jid, {
          text: '⏳ *' + (resultado.filho?.nome || nomeFilho) +
            '* já recebeu este cuidado recentemente. Tente novamente mais tarde.',
        }, { quoted: msg });
      }
      if (resultado.status !== 'acao_concluida' && resultado.status !== 'descanso_iniciado') {
        return enviar(sock, jid, {
          text: '⚠️ Não foi possível concluir a acção para *' + nomeFilho + '*. Tente novamente.',
        }, { quoted: msg });
      }

      const filho = resultado.filho;
      if (resultado.status === 'descanso_iniciado') {
        return enviar(sock, jid, {
          text: '🌙 *' + filho.nome + ' FOI DORMIR*\n\n' +
            obterEmojiSexo(filho.sexo) + ' O descanso durará duas horas.\n' +
            '😴 Sono actual: ' + formatarBarraStatus(filho.sono) + '\n' +
            '⏰ Ao terminar, receberá até +40 pontos de sono.',
        }, { quoted: msg });
      }

      const atributo = resultado.atributo;
      const mensagens = {
        alimentar: '🍲 *' + filho.nome + ' FOI ALIMENTADO(A)*',
        carinho: '💗 *VOCÊ DEU CARINHO A ' + filho.nome.toLocaleUpperCase('pt-BR') + '*',
        brincar: '🧸 *' + filho.nome + ' BRINCOU*',
      };
      return enviar(sock, jid, {
        text: mensagens[acao] + '\n\n' +
          montarLinhaAtributo(filho, atributo) + '\n' +
          montarLinhaItem(acao, resultado.item) +
          '➕ Recuperação: *+' + resultado.ganhoAplicado + '* pontos.',
      }, { quoted: msg });
    } catch (erro) {
      dependencias.logger?.error?.('[Tico Família][' + acao + ']', erro?.stack || erro?.message || erro);
      const critico = erro?.code === 'CARE_ITEM_REFUND_FAILED';
      return enviar(sock, jid, {
        text: critico
          ? '🚨 *FALHA CRÍTICA AO DEVOLVER O ITEM*\n\nA acção falhou e o inventário precisa de conferência administrativa.'
          : '⚠️ Não foi possível concluir esta acção. Nenhuma alteração foi confirmada.',
      }, { quoted: msg }).catch(() => {});
    }
  }

  async function handleRemedioFilho(sock, msg, jid, caption = '') {
    const nomeFilho = limparNome(removerPrefixo(caption, 'remediofil'));
    if (!nomeFilho) return enviarAjuda(sock, msg, jid, 'remediofil', '');
    try {
      const resultado = await saudeService.comprarRemedio({
        idGrupo: jid,
        msg,
        nomeFilho,
      });
      if (resultado.status === 'filho_nao_encontrado') {
        return enviar(sock, jid, { text: '🔎 Não encontrei o filho *' + nomeFilho + '*.' }, { quoted: msg });
      }
      if (resultado.status === 'nome_ambiguo') {
        const opcoes = resultado.filhos.map(filho =>
          '• ' + filho.nomeParaSelecao
        ).join('\n');
        return enviar(sock, jid, {
          text: '⚠️ Há mais de um filho chamado *' + nomeFilho +
            '*. Copie o nome completo de uma das opções abaixo para identificar a criança certa.\n\n' + opcoes,
        }, { quoted: msg });
      }
      if (resultado.status === 'filho_nao_doente') {
        return enviar(sock, jid, {
          text: '✅ *' + nomeFilho + '* não está doente. Não é necessário comprar remédio.',
        }, { quoted: msg });
      }
      if (resultado.status === 'nenhum_filho_doente') {
        return enviar(sock, jid, {
          text: '✅ *TUDO CERTO!*\n\nNenhum filho seu está doente.',
        }, { quoted: msg });
      }
      if (resultado.status === 'saldo_insuficiente') {
        return enviar(sock, jid, {
          text: '💰 *SALDO INSUFICIENTE*\n\nO remédio custa *' +
            resultado.custo + ' Pratas*. Saldo actual: *' +
            Number(resultado.carteira?.gold ?? 0) + ' Pratas*.',
        }, { quoted: msg });
      }
      if (resultado.status !== 'curado') {
        return enviar(sock, jid, { text: '⚠️ Não foi possível comprar o remédio.' }, { quoted: msg });
      }
      const filho = resultado.filho;
      return enviar(sock, jid, {
        text: '💊 *' + filho.nome + ' FOI TRATADO(A)*\n\n' +
          '😊 Felicidade: ' + formatarBarraStatus(filho.felicidade) + '\n' +
          '🍽️ Fome: ' + formatarBarraStatus(filho.fome) + '\n' +
          '😴 Sono: ' + formatarBarraStatus(filho.sono) + '\n' +
          '🎈 Alegria: ' + formatarBarraStatus(filho.alegria) + '\n\n' +
          '💰 Custo: *' + resultado.custo + ' Pratas*.',
      }, { quoted: msg });
    } catch (erro) {
      dependencias.logger?.error?.('[Tico Família][Remédio]', erro?.stack || erro?.message || erro);
      return enviar(sock, jid, {
        text: erro?.code === 'MEDICINE_REFUND_FAILED'
          ? '🚨 O remédio falhou e o débito precisa de conferência administrativa.'
          : '⚠️ Não foi possível comprar o remédio. Nenhuma alteração foi confirmada.',
      }, { quoted: msg }).catch(() => {});
    }
  }

  return Object.freeze({
    handleAlimentarFilho: (sock, msg, jid, caption) => executarAcao(sock, msg, jid, 'alimentar', caption),
    handleDormirFilho: (sock, msg, jid, caption) => executarAcao(sock, msg, jid, 'dormir', caption),
    handleCarinhoFilho: (sock, msg, jid, caption) => executarAcao(sock, msg, jid, 'carinho', caption),
    handleBrincarFilho: (sock, msg, jid, caption) => executarAcao(sock, msg, jid, 'brincar', caption),
    handleRemedioFilho,
  });
}

module.exports = {
  removerPrefixo,
  extrairNomeEItem,
  criarHandlerCuidados,
};
