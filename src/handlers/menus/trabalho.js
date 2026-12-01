'use strict';

const { obterPrefixo, enviarMenu } = require('./helpers');
const { montarCartaoTico } = require('../diversao/tico-ui');

async function handleMenuWork(sock, msg, jid, getPrefix) {
  const P = obterPrefixo(jid, getPrefix);
  const menu = [
    '💼 *CENTRAL DE TRABALHO*',
    '',
    '📋 *CARREIRA & VAGAS*',
    '  ▸ ' + P + 'procuraremprego — consultar vagas disponíveis (alias: buscaemprego)',
    '  ▸ ' + P + 'procuraremprego <número> — escolher uma das vagas (alias: escolheremprego)',
    '  ▸ ' + P + 'emprego — consultar cargo, salário e progresso (alias: meuemprego)',
    '  ▸ ' + P + 'promocao — verificar se já pode avançar de categoria (alias: promcao)',
    '  ▸ ' + P + 'demitir — encerrar voluntariamente o emprego (alias: pedirdemissao)',
    '',
    '🧑‍💼 *EXPEDIENTE & PAGAMENTO*',
    '  ▸ ' + P + 'trabalhar — cumprir o turno e receber o salário',
    '  ▸ ' + P + 'work — atalho para trabalhar',
    '',
    '⏰ *REGRAS DO EXPEDIENTE*',
    '  ▸ Horário comercial: 08h às 23h (horário de Brasília)',
    '  ▸ Intervalo entre turnos: 40 minutos de horário comercial',
    '  ▸ Tolerância: 30 minutos antes da demissão por justa causa',
    '  ▸ A contagem pausa durante a noite.',
    '',
    '🔔 *AVISOS DO TICO*',
    '  ▸ Lembretes 10 e 5 minutos antes de liberar o próximo turno.',
    '  ▸ Aviso quando a tolerância começar e alertas a 10 e 5 minutos do fim.',
    '  ▸ Os avisos são enviados no grupo e mencionam o trabalhador.',
    '',
    '✨ Escolha uma carreira, cumpra seus turnos e avance até a categoria mais alta!'
  ].join('\n');
  await enviarMenu(sock, msg, jid, montarCartaoTico(menu));
}

module.exports = { handleMenuWork };
