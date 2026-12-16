'use strict';

// Ephemeral state shared by the router and the WhatsApp Runtime.
// None of these values is persisted by this module.
const contactNames = {};
const pendingMusic = new Map();
const activeGroups = new Set();
const pedidosPendentes = new Map();
const lastTexts = new Map();

let botJid = null;

function setBotJid(id) {
  botJid = id;
}

function getBotJid() {
  return botJid;
}

module.exports = {
  contactNames,
  pendingMusic,
  activeGroups,
  pedidosPendentes,
  lastTexts,
  setBotJid,
  getBotJid,
};
