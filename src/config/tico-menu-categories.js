'use strict';

// Estrutura central de navegação do menu original.
const CATEGORIAS = Object.freeze([
  {
    id: 'stickers',
    titulo: '🎨 Figurinhas & Efeitos',
    menus: [
      { titulo: 'Figurinhas', comando: 'menufig' },
      { titulo: 'Efeitos de imagem', comando: 'menuefeitos' },
      { titulo: 'Alteradores de mídia', comando: 'alteradores' },
    ],
  },
  {
    id: 'admin',
    titulo: '🛡️ Administração',
    menus: [{ titulo: 'Administração do grupo', comando: 'menuadm' }],
  },
  {
    id: 'games',
    titulo: '🎮 Diversão & Jogos',
    menus: [
      { titulo: 'Jogos & brincadeiras', comando: 'menujogos' },
      { titulo: 'Pega, Pensa ou Passa', comando: 'menuppp' },
    ],
  },
  {
    id: 'economy',
    titulo: '💰 Economia & Mercado',
    menus: [
      { titulo: 'Economia em Prata', comando: 'menuprata' },
      { titulo: 'Marketplace', comando: 'menumarket' },
      { titulo: '🌱 Loja de Sementes', comando: 'lojasementes' },
      { titulo: 'Sistema de roubo', comando: 'menuroubar' },
      { titulo: 'Sistema de segurança', comando: 'menusec' },
    ],
  },
  {
    id: 'pets',
    titulo: '🐾 Criaturas & Modos',
    menus: [
      { titulo: 'Tico Criaturas', comando: 'menucriaturas' },
      { titulo: 'Modo medieval', comando: 'menumediev' },
    ],
  },
  {
    id: 'relationships',
    titulo: '💑 Relações & Família',
    menus: [
      { titulo: 'Relacionamentos', comando: 'menucasal' },
      { titulo: 'Aniversários', comando: 'menuaniversario' },
      { titulo: 'Filhos', comando: 'menufilho' },
    ],
  },
  {
    id: 'tools',
    titulo: '🔧 Utilidades & Perfil',
    menus: [
      { titulo: 'Utilidades e perfil', comando: 'menuutil' },
      { titulo: 'Empregos', comando: 'menuwork' },
      { titulo: 'Tico VIP', comando: 'menuvip' },
      { titulo: 'Meu painel', comando: 'meupainel' },
    ],
  },
  {
    id: 'downloads',
    titulo: '📥 Downloads & Mídia',
    menus: [{ titulo: 'Downloads', comando: 'menubaixar' }],
  },
  {
    id: 'football',
    titulo: '⚽ Futebol',
    menus: [{ titulo: 'Menu de futebol', comando: 'menufutebol' }],
  },
]);

const { SITE_URLS } = require('./tico-site');
const COMMANDS_SITE_URL = SITE_URLS.comandos;
module.exports = { CATEGORIAS, COMMANDS_SITE_URL };
