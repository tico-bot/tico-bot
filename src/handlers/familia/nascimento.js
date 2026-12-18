'use strict';

const { formatarDuracao } = require('../../utils/tempo');
const { obterEmojiSexo } = require('./mensagens/filho');

function criarHandlerNascimento(dependencias = {}) {
  const servico = dependencias.nascimentoService;
  const enviar = dependencias.enviarMensagemTico;
  const obterRelacionamentos = dependencias.obterRelacionamentos || (() => new Map());

  if (!servico || typeof servico.tentarNascimento !== 'function' || typeof enviar !== 'function') {
    throw new TypeError('HandlerNascimento precisa do service e do sender central.');
  }

  async function handleTentarFilho(sock, msg, jid) {
    try {
      const resultado = await servico.tentarNascimento({
        idGrupo: jid,
        msg,
        relacionamentos: obterRelacionamentos(),
      });

      if (resultado.status === 'relacionamento_necessario') {
        return enviar(sock, jid, {
          text: '❌ *RELACIONAMENTO NECESSÁRIO*\n\nPara tentar ter um filho, os dois responsáveis precisam estar num relacionamento activo registado neste grupo.',
        }, { quoted: msg });
      }
      if (resultado.status === 'participante_nao_autorizado') {
        return enviar(sock, jid, {
          text: '❌ Apenas um dos dois responsáveis pode iniciar esta tentativa.',
        }, { quoted: msg });
      }
      if (resultado.status === 'cooldown') {
        return enviar(sock, jid, {
          text: '⏳ *AGUARDE UM POUCO*\n\nVocê poderá tentar novamente em *' +
            formatarDuracao(resultado.restanteMs) + '*.',
        }, { quoted: msg });
      }
      if (resultado.status === 'limite_atingido') {
        return enviar(sock, jid, {
          text: '👨‍👩‍👧 *LIMITE DA FAMÍLIA ATINGIDO*\n\nEste casal já possui o máximo de *' +
            resultado.maximo + '* filhos registados.',
        }, { quoted: msg });
      }
      if (resultado.status === 'reserva_indisponivel') {
        return enviar(sock, jid, {
          text: '⏳ Não consegui reservar a tentativa com segurança. Tente novamente.',
        }, { quoted: msg });
      }
      if (resultado.status === 'tentativa_sem_sucesso') {
        const frases = [
          'Dessa vez não deu certo. O destino ainda está a preparar a família. 💫',
          'Quase lá! Mas ainda não foi desta vez. ❤️',
          'A tentativa não resultou. Não desanime! 🌱',
        ];
        return enviar(sock, jid, {
          text: '🥺 *DESSA VEZ NÃO DEU CERTO*\n\n' +
            frases[resultado.variacaoMensagem || 0] +
            '\n\nTente novamente quando o tempo de espera terminar.',
        }, { quoted: msg });
      }
      if (resultado.status !== 'nascido') {
        return enviar(sock, jid, {
          text: '⚠️ Não foi possível concluir a tentativa agora. Tente novamente.',
        }, { quoted: msg });
      }

      const filho = resultado.filho;
      const licencas = resultado.licencas || [];
      let texto = '👶 *BEBÉ NASCEU!*\n\n' +
        obterEmojiSexo(filho.sexo) + ' *' + filho.nome + '* chegou à família!\n' +
        '✨ Personalidade: *' + filho.personalidade + '*\n\n' +
        'Os dois responsáveis agora podem consultar a família com *!familia*.';

      if (licencas.length) {
        texto += '\n\n👶 *' + licencas.length +
          '* responsável(is) empregado(s) recebeu(ram) licença parental.';
      } else if (resultado.erroEfeitoSecundario) {
        texto += '\n\n⚠️ O nascimento foi confirmado, mas houve uma falha ao registar a licença parental. A família não foi revertida.';
      }

      return enviar(sock, jid, {
        text: texto,
        mentions: [filho.jidA, filho.jidB],
      }, { quoted: msg });
    } catch (erro) {
      dependencias.logger?.error?.('[Tico Família][Nascimento]', erro?.stack || erro?.message || erro);
      return enviar(sock, jid, {
        text: '⚠️ Não foi possível concluir a tentativa agora. Tente novamente.',
      }, { quoted: msg }).catch(() => {});
    }
  }

  return Object.freeze({ handleTentarFilho });
}

module.exports = { criarHandlerNascimento };
