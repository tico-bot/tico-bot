'use strict';

const COMANDOS_POR_CATEGORIA = Object.freeze({
  stickers: ['menufig', 'desfig', 'sa', 'saudio', 'splay', 'menuefeitos', 'alteradores'],
  admin: ['menuadm', 'reportar'],
  games: ['menujogos', 'brincadeiras', 'menuppp'],
  economy: ['menuprata', 'menumarket', 'menuroubar', 'menusec'],
  pets: ['menupet', 'menumediev'],
  relationships: ['menucasal', 'menuaniversario', 'menufilho'],
  tools: [
    'menuutil', 'menuwork', 'meupainel', 'planos', 'menuvip',
    'minhamensalidade', 'bot', 'perfil', 'bio', 'level on', 'level off',
  ],
  downloads: ['menubaixar'],
  football: ['menufutebol'],
});

const { criarMolduraMenu } = require('./helpers');

function criarTextoMenuTradicional(prefixo, categorias) {
  const tituloPrincipal = '┋✦﹝🌺 MENU PRINCIPAL﹞';
  const linhas = [
    criarMolduraMenu(tituloPrincipal, true),
    tituloPrincipal,
    criarMolduraMenu(tituloPrincipal, false),
    '┋',
  ];

  for (const categoria of categorias) {
    const comandos = COMANDOS_POR_CATEGORIA[categoria.id];
    if (!Array.isArray(comandos)) continue;

    const titulo = String(categoria.titulo || '').toLocaleUpperCase('pt-BR');
    const tituloCategoria = '┋✦ ' + titulo + ' ✦';
    linhas.push(
      criarMolduraMenu(tituloCategoria, true),
      tituloCategoria,
      criarMolduraMenu(tituloCategoria, false),
      ...comandos.map(comando => '┋⟡ ' + prefixo + comando),
      '┋',
    );
  }

  while (linhas[linhas.length - 1] === '┋') linhas.pop();
  return linhas.join('\n');
}

module.exports = { criarTextoMenuTradicional };
