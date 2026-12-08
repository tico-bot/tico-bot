'use strict';

function combinar(inicios, finais) {
  return inicios.flatMap(inicio =>
    finais.map(final => inicio + ' ' + final)
  );
}

const INICIOS_ACERTO = [
  '🎯 {atirador} acertou {alvo}',
  '🏆 {atirador} marcou ponto contra {alvo}',
  '✨ {atirador} teve uma pontaria impecável diante de {alvo}',
  '🥇 {atirador} levou a melhor sobre {alvo}',
  '🎪 {atirador} fez a mira perfeita em {alvo}',
  '💫 {atirador} surpreendeu {alvo} com um acerto certeiro',
  '👏 {atirador} não perdoou a distração de {alvo}',
  '🚀 {atirador} conseguiu um acerto memorável em {alvo}',
  '😎 {atirador} mostrou precisão ao mirar em {alvo}',
  '🎯 {atirador} venceu a disputa de pontaria contra {alvo}',
];

const FINAIS_ACERTO = [
  'no campeonato imaginário de pontaria.',
  'e ganhou o troféu de mira do grupo.',
  'com a precisão de quem treinou usando tampinhas.',
  'bem no centro do alvo, sem perder a pose.',
  'e agora está se achando um campeão.',
  'numa rodada que entrou para a história do grupo.',
  'e ainda comemorou como se fosse final de campeonato.',
  'com ajuda de uma quantidade absurda de sorte.',
  'e deixou todo mundo pedindo revanche.',
  'numa disputa fictícia digna de replay.',
];

const INICIOS_ERRO = [
  '💨 {atirador} tentou acertar {alvo}, mas',
  '😂 {atirador} mirou em {alvo}, só que',
  '🫣 {atirador} preparou a jogada contra {alvo}, porém',
  '🎯 {atirador} apontou para {alvo}, mas',
  '🤡 {atirador} desafiou {alvo}, entretanto',
  '🌪️ {atirador} lançou a tentativa contra {alvo}, porém',
  '😅 {atirador} apostou na pontaria contra {alvo}, mas',
  '🪃 {atirador} tentou surpreender {alvo}, só que',
  '🙃 {atirador} fez pose para acertar {alvo}, porém',
  '🕊️ {atirador} tentou marcar ponto contra {alvo}, mas',
];

const FINAIS_ERRO = [
  'o resultado foi parar longe do alvo.',
  'a pontaria resolveu tirar folga.',
  'o vento imaginário mudou tudo de lugar.',
  'a tentativa passou longe e virou motivo de risada.',
  'a sorte decidiu ficar do outro lado.',
  'o alvo saiu ileso e ainda pediu outra rodada.',
  'a mira escolheu um destino completamente diferente.',
  'a jogada terminou em um grande nada.',
  'até o placar ficou com vergonha da tentativa.',
  'o grupo inteiro já está preparando os memes.',
];

const TIROS_EXTRA = Object.freeze({
  acertos: Object.freeze(combinar(INICIOS_ACERTO, FINAIS_ACERTO)),
  erros: Object.freeze(combinar(INICIOS_ERRO, FINAIS_ERRO)),
});

module.exports = { TIROS_EXTRA };
