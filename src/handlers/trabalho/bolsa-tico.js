'use strict';

const {
  resolverAutor,
  removerPrefixo,
  responder,
  formatarPrata,
  mensagemErro,
  services,
} = require('./helpers');

const SITUACOES = Object.freeze({
  renda_acima_do_limite: 'suspenso por renda acima do limite',
  CARTEIRA_EXTERNA: 'não elegível: carteira externa',
  FUNDO_INSUFICIENTE: 'aguardando recursos do Fundo Bolsa Tico',
  regra_de_protecao: 'regra de proteção: pagamento reduzido em 50%',
  null: 'aguardando primeira avaliação',
});

function criarHandlerBolsaTico(dependencias = {}) {
  const service = dependencias.service || services.bolsaTico;
  const obterAutor = dependencias.resolverAutor || resolverAutor;
  const responderMensagem = dependencias.responder || responder;

  return async function handleBolsaTico(sock, msg, idGrupo, textoComando = '') {
    try {
      if (typeof idGrupo !== 'string' || !idGrupo.endsWith('@g.us')) {
        return responderMensagem(sock, msg, idGrupo, 'Bolsa Tico', [
          'Este benefício é solicitado e administrado dentro de um grupo.',
        ]);
      }

      const argumentos = removerPrefixo(textoComando, 'bolsa').trim().toLowerCase();
      const acao = argumentos.split(/\s+/)[0] || 'ajuda';
      if (acao === 'solicitar') {
        const autor = await obterAutor(msg);
        const resultado = await service.solicitar(idGrupo, autor.jid);
        const mensagens = {
          MEMBRO_JA_VINCULADO: 'Um integrante desta família já está associado a outro cadastro do Bolsa Tico.',
          CARTEIRA_EXTERNA: 'O Bolsa Tico só pode ser pago em Pratas da carteira interna do Tico; contas vinculadas ficam fora do programa.',
        };
        if (!resultado.ok) {
          return responderMensagem(sock, msg, idGrupo, 'Bolsa Tico', [
            mensagens[resultado.motivo] || 'Não foi possível registar a solicitação.',
          ]);
        }
        return responderMensagem(sock, msg, idGrupo, 'Solicitação do Bolsa Tico registada', [
          'A composição familiar foi registada.',
          'A elegibilidade será avaliada pela média de rendimentos dos últimos sete dias, incluindo a folha do Tico CLT.',
          'Quando elegível e havendo saldo no fundo, o pagamento será diário.',
          'O Bolsa Tico funciona mesmo com o Modo República desligado.',
        ]);
      }

      if (acao === 'status') {
        const autor = await obterAutor(msg);
        const resultado = await service.obterStatus(idGrupo, autor.jid);
        if (!resultado.ok) {
          return responderMensagem(sock, msg, idGrupo, 'Bolsa Tico', [
            'Ainda não existe um cadastro para a sua família. Use /bolsa solicitar.',
          ]);
        }
        const beneficio = resultado.beneficio;
        const situacao = beneficio.motivoSuspensao
          ? (SITUACOES[beneficio.motivoSuspensao] || beneficio.motivoSuspensao)
          : (beneficio.ativo ? 'ativo' : 'suspenso');
        return responderMensagem(sock, msg, idGrupo, 'Bolsa Tico', [
          'Situação: *' + situacao + '*',
          'Valor diário previsto: *' + formatarPrata(resultado.valorDiarioPrevisto) + '*',
          'Adultos no cadastro: *' + resultado.familia.adultos.length + '*',
          'Dependentes: *' + resultado.familia.dependentes.length + '*',
          'Último pagamento: *' + (beneficio.ultimoPagamentoDia || 'nenhum') + '*',
          'Regra de proteção até: *' + (beneficio.protecaoAte || 'não ativa') + '*',
        ]);
      }

      return responderMensagem(sock, msg, idGrupo, 'Bolsa Tico', [
        'Comandos disponíveis:',
        '/bolsa solicitar — registar a família no programa.',
        '/bolsa status — consultar situação e valor previsto.',
      ]);
    } catch (erro) {
      return responderMensagem(sock, msg, idGrupo, 'Bolsa Tico', [mensagemErro(erro)]);
    }
  };
}

const handleBolsaTico = criarHandlerBolsaTico();

module.exports = { criarHandlerBolsaTico, handleBolsaTico };
