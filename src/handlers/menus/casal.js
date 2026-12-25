'use strict';

const { obterPrefixo, enviarMenuComandos } = require('./helpers');

async function handleMenuRelacionamento(sock, msg, jid, getPrefix) {
  const P = obterPrefixo(jid, getPrefix);
  const menu =
`╭━━━━━━━━━━━━━━━━━━━━━━╮
│      ❤️ MENU DO CASAL      │
╰━━━━━━━━━━━━━━━━━━━━━━╯

💍 *COMEÇAR OU GERENCIAR*
  ▸ ${P}namorar
  ▸ ${P}casar
  ▸ ${P}euaceito
  ▸ ${P}eurecuso
  ▸ ${P}cancelarpedido
  ▸ ${P}terminar

💐 *CARINHOS DIÁRIOS*
  ▸ ${P}flores
  ▸ ${P}doces
  ▸ ${P}carta
  ▸ ${P}mimo
  ▸ ${P}beijo
  ▸ ${P}anel

💝 *MOMENTOS A DOIS*
  ▸ ${P}abraço
  ▸ ${P}abraco
  ▸ ${P}presente
  ▸ ${P}jantar
  ▸ ${P}cinema
  ▸ ${P}cinematel
  ▸ ${P}viajar
  ▸ ${P}serenata
  ▸ ${P}declarar
  ▸ ${P}ciumento
  ▸ ${P}surpresa

🎄 *EVENTO DE NATAL*
  ▸ ${P}arvore
  ▸ ${P}enfeite
  • Durante o evento, ${P}presente também resgata o presente de Natal.

🏆 *STATUS E COMPETIÇÃO*
  ▸ ${P}status
  ▸ ${P}meupar
  ▸ ${P}aniversariocasal
  ▸ ${P}xpdobro
  ▸ ${P}rankcasais
  ▸ ${P}duelodecasais

🛍️ *ITENS E ACESSÓRIOS*
  ▸ ${P}lojacasal

━━━━━━━━━━━━━━━━━━━━━━━━`;

  await enviarMenuComandos(sock, msg, jid, menu);
}

async function handleMenuFilho(sock, msg, jid, getPrefix) {
  const P = obterPrefixo(jid, getPrefix);
  const menu =
`╭━━━━━━━━━━━━━━━━━━━━━━╮
│       👶 MENU FILHOS       │
╰━━━━━━━━━━━━━━━━━━━━━━╯

👨‍👩‍👧 *FAMÍLIA*
  ▸ ${P}tentarfilho — tentar ter um filho biológico
  ▸ ${P}adotarfilho [nome] — adotar uma criança fictícia
  ▸ ${P}adotarfilho
  ▸ ${P}adotarfilho aceitar — aprovar o pedido ou aceitar um convite
  ▸ ${P}adotarfilho recusar — recusar o pedido ou o convite
  ▸ ${P}adotarfilho cancelar — cancelar um pedido iniciado por você
  _Se houver vários convites, escolha o número indicado pelo Tico._
  ▸ ${P}familia — ver o casal, os responsáveis e todos os filhos
  ▸ ${P}filho — ver os detalhes e atributos dos filhos
  ▸ ${P}alimentarfilho "nome" — alimentar um filho (alimento escolhido automaticamente)
  ▸ ${P}dormirfilho "nome" — colocar um filho para descansar
  ▸ ${P}carinhofilho "nome" — demonstrar carinho
  ▸ ${P}brincarfilho "nome" <brinquedo> — brincar com um filho

💊 *SAÚDE E CUIDADOS*
  ▸ ${P}remediofil <nome> — tratar um filho doente
  • Cada tratamento custa 300 Pratas e trata uma criança por vez.
  ▸ ${P}renomearfilho "nome actual" | novo nome
  ▸ ${P}lojafamilia — comprar alimentos e brinquedos infantis


━━━━━━━━━━━━━━━━━━━━━━━━`;

  await enviarMenuComandos(sock, msg, jid, menu);
}

module.exports = { handleMenuRelacionamento, handleMenuFilho };
