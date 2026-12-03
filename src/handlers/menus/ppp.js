'use strict';

const { obterPrefixo, enviarMenu } = require('./helpers');

async function handleMenuPPP(sock, msg, jid, getPrefix) {
  const P = obterPrefixo(jid, getPrefix);
  const menu = [
    'Um jogo de perfis e escolhas. O cadastro é voluntário e as avaliações acontecem no privado.',
    '',
    '🪪 *SEU PERFIL*',
    '  ▸ ' + P + 'regppp <idade> [apelido] — cadastrar (mínimo: 13 anos)',
    '  ▸ ' + P + 'nomeppp <apelido> — mudar seu apelido',
    '  ▸ ' + P + 'bioppp <texto> — editar sua apresentação',
    '  ▸ ' + P + 'meuppp — consultar seu perfil',
    '  ▸ ' + P + 'sairppp — excluir seu perfil deste grupo',
    '',
    '🖼️ *FOTO DO PERFIL*',
    '  ▸ Envie uma foto com a legenda ' + P + 'fotoppp — definir foto personalizada',
    '  ▸ ' + P + 'fotoppp whatsapp — usar sua foto atual do WhatsApp',
    '  ▸ ' + P + 'fotoppp remover — retirar a foto',
    '  ▸ Também pode responder a uma foto com ' + P + 'fotoppp',
    '  ▸ Fotos personalizadas são redimensionadas e guardadas no PPP.',
    '',
    '🧭 *IDENTIDADE (OPCIONAL)*',
    '  ▸ ' + P + 'sexoppp masculino/feminino/intersexo — sexo autodeclarado',
    '  ▸ ' + P + 'generoppp homem/mulher/não-binário/agênero — identidade de gênero',
    '  ▸ ' + P + 'generoppp outro <descrição> — escrever outra identidade',
    '  ▸ ' + P + 'sexoppp limpar / ' + P + 'generoppp limpar — ocultar o campo',
    '  ▸ Sexo e gênero são diferentes. Ambos são opcionais e só aparecem se forem preenchidos.',
    '',
    '💌 *COMO JOGAR*',
    '  ▸ ' + P + 'ppp — receber um perfil no privado',
    '  ▸ ' + P + 'pega <código> — demonstrar interesse',
    '  ▸ ' + P + 'pensa <código> — deixar em dúvida',
    '  ▸ ' + P + 'passa <código> — pular o perfil',
    '  ▸ ' + P + 'matchs — consultar seus matches no privado',
    '  ▸ ' + P + 'mepegam — consultar a quantidade de interesses recebidos',
    '',
    '🛡️ *SEGURANÇA*',
    '  ▸ ' + P + 'bloquearppp <código> — bloquear um perfil',
    '  ▸ ' + P + 'denunciarppp <código> <motivo> — enviar uma denúncia',
    '',
    '📌 *REGRAS IMPORTANTES*',
    '  ▸ O jogo só mostra perfis cadastrados no mesmo grupo.',
    '  ▸ Participantes de 13 a 17 anos só veem perfis da mesma faixa; adultos veem adultos.',
    '  ▸ A idade exata não é exibida; a faixa é baseada na idade declarada.',
    '  ▸ Sexo e gênero não são usados para filtrar perfis.',
    '  ▸ Pega, Pensa e Passa são escolhas privadas. Ninguém vê suas avaliações.',
    '  ▸ Um Match só acontece quando os dois escolhem Pega.',
    '  ▸ O Tico não divulga números de telefone nem partilha contactos.',
    '  ▸ Você pode bloquear alguém ou sair do PPP quando quiser.',
    '',
    '💡 Use ' + P + 'menuppp para consultar estas instruções novamente.'
  ].join('\n');

  await enviarMenu(sock, msg, jid, menu, '💘 PPP TICO — PEGA, PENSA OU PASSA');
}

module.exports = { handleMenuPPP };
