'use strict';

const { formatarDuracao } = require('../../utils/tempo');
const { formatarSaldo } = require('../../utils/carteira');
const { formatarBarraStatus, obterEmojiSexo } = require('./mensagens/filho');

function criarHandlerCuidados(dependencias = {}) {
  const cuidadosService = dependencias.cuidadosService;
  const saudeService = dependencias.saudeService;
  const enviar = dependencias.enviarMensagemTico;

  if (!cuidadosService || !saudeService || typeof enviar !== 'function') {
    throw new TypeError('HandlerCuidados precisa dos serviços de cuidados e saúde.');
  }

  async function handleCuidarFilho(sock, msg, jid) {
    try {
      const resultado = await cuidadosService.cuidarFilhos({
        idGrupo: jid,
        msg,
        relacionamentos: dependencias.obterRelacionamentos?.() || new Map(),
      });
      if (resultado.status === 'nenhum_filho') {
        return enviar(sock, jid, {
          text: '👶 *NENHUM FILHO REGISTRADO*\n\nVocê ainda não tem filhos para cuidar.',
        }, { quoted: msg });
      }
      if (resultado.status === 'participante_nao_identificado') {
        return enviar(sock, jid, {
          text: '⚠️ Não consegui identificar o participante.',
        }, { quoted: msg });
      }

      let algumCuidado = false;
      let algumIndisponivel = false;
      let texto = '💝 *CUIDANDO DOS FILHOS*\n\n';
      for (const item of resultado.resultados) {
        const filho = item.filho || {};
        if (item.status === 'cuidado_aplicado') {
          algumCuidado = true;
          texto += obterEmojiSexo(filho.sexo) + ' *' + filho.nome + '* recebeu seus cuidados!\n\n' +
            '📊 *ATRIBUTOS ACTUAIS*\n' +
            '😊 Felicidade: ' + formatarBarraStatus(filho.felicidade) + '\n' +
            '🍽️ Fome: ' + formatarBarraStatus(filho.fome) + '\n' +
            '😴 Sono: ' + formatarBarraStatus(filho.sono) + '\n' +
            '🎈 Alegria: ' + formatarBarraStatus(filho.alegria) +
            '\n\n━━━━━━━━━━━━━━━━━━━━━━━━\n\n';
        } else if (item.status === 'guarda_de_outro_responsavel') {
          algumIndisponivel = true;
          texto += '👶 *' + filho.nome + '* está com o outro responsável hoje.\n' +
            '🏠 A guarda será alternada conforme a regra diária do casal.\n\n━━━━━━━━━━━━━━━━━━━━━━━━\n\n';
        } else if (item.status === 'cooldown') {
          algumIndisponivel = true;
          texto += '⏳ *' + filho.nome + '* já recebeu os cuidados recentemente.\n\n' +
            'Você poderá cuidar novamente em *' + formatarDuracao(item.restanteMs) +
            '*.\n\n━━━━━━━━━━━━━━━━━━━━━━━━\n\n';
        } else if (item.status === 'falha') {
          algumIndisponivel = true;
          texto += '⚠️ Não foi possível cuidar de um dos filhos agora.\n\n━━━━━━━━━━━━━━━━━━━━━━━━\n\n';
        }
      }

      if (!algumCuidado && !algumIndisponivel) {
        texto += 'ℹ️ *NENHUM CUIDADO DISPONÍVEL*\n\nTodos os filhos já receberam cuidados ou estão sob a guarda do outro responsável.';
      }
      return enviar(sock, jid, { text: texto.trim() }, { quoted: msg });
    } catch (erro) {
      dependencias.logger?.error?.('[Tico Família][Cuidado]', erro?.stack || erro?.message || erro);
      return enviar(sock, jid, {
        text: '⚠️ Erro ao cuidar dos filhos. Tente novamente.',
      }, { quoted: msg }).catch(() => {});
    }
  }

  async function handleRemedioFilho(sock, msg, jid) {
    try {
      const resultado = await saudeService.comprarRemedio({
        idGrupo: jid,
        msg,
      });
      if (resultado.status === 'nenhum_filho_doente') {
        return enviar(sock, jid, {
          text: '✅ *TUDO CERTO!*\n\nNenhum dos seus filhos está doente no momento.',
        }, { quoted: msg });
      }
      if (resultado.status === 'saldo_insuficiente') {
        const saldoAtual = Number(resultado.carteira?.gold ?? resultado.carteira?.saldo);
        const linhaSaldo = Number.isFinite(saldoAtual)
          ? '\n\nSeu saldo atual: *' + formatarSaldo(saldoAtual) + '*.'
          : '\n\nNão foi possível consultar seu saldo actual.';
        return enviar(sock, jid, {
          text: '💰 *SALDO INSUFICIENTE*\n\nValor do remédio: *' +
            formatarSaldo(resultado.custo) + '*.' + linhaSaldo,
        }, { quoted: msg });
      }
      if (resultado.status !== 'curado') {
        return enviar(sock, jid, {
          text: '⚠️ Não foi possível comprar o remédio. Tente novamente.',
        }, { quoted: msg });
      }

      const filho = resultado.filho;
      return enviar(sock, jid, {
        text: '💊 *' + filho.nome + '* foi curado(a)!\n\n' +
          obterEmojiSexo(filho.sexo) + ' Ele(a) já está se sentindo melhor.\n\n' +
          '💰 *RESUMO DA COMPRA*\nValor pago: *' +
          formatarSaldo(resultado.custo) + '*\n\n' +
          '📊 *ATRIBUTOS RECUPERADOS*\n' +
          '😊 Felicidade: ' + formatarBarraStatus(filho.felicidade) + '\n' +
          '🍽️ Fome: ' + formatarBarraStatus(filho.fome) + '\n' +
          '😴 Sono: ' + formatarBarraStatus(filho.sono) + '\n' +
          '🎈 Alegria: ' + formatarBarraStatus(filho.alegria),
      }, { quoted: msg });
    } catch (erro) {
      dependencias.logger?.error?.('[Tico Família][Remédio]', erro?.stack || erro?.message || erro);
      const critica = erro?.code === 'MEDICINE_REFUND_FAILED';
      return enviar(sock, jid, {
        text: critica
          ? '⚠️ *FALHA CRÍTICA NO ESTORNO*\n\nO remédio não foi concluído e o débito precisa de conferência administrativa.'
          : '⚠️ *NÃO FOI POSSÍVEL COMPRAR O REMÉDIO*\n\nNenhuma alteração foi confirmada. Tente novamente.',
      }, { quoted: msg }).catch(() => {});
    }
  }

  return Object.freeze({
    handleCuidarFilho,
    handleRemedioFilho,
  });
}

module.exports = { criarHandlerCuidados };
