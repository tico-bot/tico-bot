'use strict';

const path          = require('path');
const Usuario       = require(path.join(__dirname, '..', '..', '..', 'models', 'Usuario'));
const CarteiraGrupo = require(path.join(__dirname, '..', '..', '..', 'models', 'CarteiraGrupo'));

async function consumirItemPet(userId, idGrupo, chaves) {
  for (const chave of chaves) {
    const carteira = await CarteiraGrupo.findOneAndUpdate(
      { idWhatsApp: userId, idGrupo, [`itensPets.${chave}`]: { $gt: 0 } },
      { $inc: { [`itensPets.${chave}`]: -1 } },
      { returnDocument: 'after' }
    );
    if (carteira) return { chave, origem: 'grupo' };
  }

  // Compatibilidade: itens comprados antes de a loja separar inventários por grupo.
  for (const chave of chaves) {
    const usuario = await Usuario.findOneAndUpdate(
      { idWhatsApp: userId, [`inventory.${chave}`]: { $gt: 0 } },
      { $inc: { [`inventory.${chave}`]: -1 } },
      { returnDocument: 'after' }
    );
    if (usuario) return { chave, origem: 'global' };
  }
  return null;
}

async function devolverItemPet(userId, idGrupo, item) {
  if (!item) return;
  if (item.origem === 'global') {
    await Usuario.updateOne({ idWhatsApp: userId }, { $inc: { [`inventory.${item.chave}`]: 1 } });
  } else {
    await CarteiraGrupo.updateOne({ idWhatsApp: userId, idGrupo }, { $inc: { [`itensPets.${item.chave}`]: 1 } });
  }
}

function resolverBolaCaptura(digitado = '') {
  const chave = String(digitado)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  const aliases = {
    pokebola: 'pokebola', superbola: 'superbola', ultrabola: 'ultrabola',
    iris: 'pokebola', esferairis: 'pokebola',
    aurora: 'superbola', esferaaurora: 'superbola',
    eclipse: 'ultrabola', esferaeclipse: 'ultrabola',
  };
  return aliases[chave] || chave;
}

function textoItemPet(chave) {
  return ({
    racao: 'Ração Normal', racaopremium: 'Ração Premium', carnefresh: 'Carne Fresca',
    peixe: 'Peixe Fresco', leite: 'Leite', bolinha: 'Bolinha de Tênis',
    pelucia: 'Pelúcia', corda: 'Corda de Puxar', disco: 'Disco Voador',
    casabrinquedo: 'Casa de Brinquedo', remedio: 'Remédio Geral', vacina: 'Vacina',
    shampoo: 'Shampoo Especial', sabonete: 'Sabonete Pet', pokebola: 'Esfera Íris',
    superbola: 'Esfera Aurora', ultrabola: 'Esfera Eclipse', coleira: 'Coleira Colorida',
    coleiraouro: 'Coleira de Ouro', bandana: 'Bandana', coroa: 'Coroa Pet',
  })[chave] || chave;
}

module.exports = { consumirItemPet, devolverItemPet, resolverBolaCaptura, textoItemPet };
