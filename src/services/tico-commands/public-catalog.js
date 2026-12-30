'use strict';
const {petsLegadoAtivo,comandoPetLegado,mensagemPetLegado,itemPetLegado}=require('../../config/tico-creatures/legado');

const { CATEGORIES, SECTIONS } = require('../../config/tico-command-docs');
const { isFreeGroupCommandAllowed } = require('../tico-group-access-policy');

const PREFIX = '/';
const CONTEXTS = new Set(['private', 'group', 'both', 'conditional']);
const PERMISSIONS = new Set(['everyone', 'group-admin', 'group-moderator', 'conditional']);
const normalizeName = value => String(value).normalize('NFD').replace(/[\u0300-\u036f]/gu, '').toLowerCase();

// The source contains only deliberately published commands. Do not serialize the
// router, arbitrary source strings, user data or config/credentials.
function accessFor(command, aliases, sample, context, category) {
  if (context === 'private' || (category === 'billing' && command !== 'planos')) return 'conditional';
  const suffix = sample.slice(command.length + 1);
  const usableExample = !/[<>\[\]]/u.test(suffix);
  const names = [command, ...aliases];
  const outcomes = names.map(name => isFreeGroupCommandAllowed(PREFIX + name + (usableExample ? suffix : '')));
  if (outcomes.some(value => value !== outcomes[0])) return 'conditional';
  return outcomes[0] ? 'free-group' : 'group-plan';
}

// Conta nomes públicos, não execuções, IDs internos ou variantes repetidas.
// O roteador compara nomes sem distinção de maiúsculas; acentos são preservados.
function countPublicCommands(commands, categories) {
  const primary = new Set();
  const names = new Set();
  for (const entry of commands) {
    const command = entry.command.toLowerCase();
    primary.add(command);
    names.add(command);
    for (const alias of entry.aliases) names.add(alias.toLowerCase());
  }
  return {
    primaryCommands: primary.size,
    aliases: names.size - primary.size,
    totalNames: names.size,
    documentedActions: commands.length,
    categories: categories.length,
  };
}

function getPublicCommandCatalog() {
  const commands = [];
  const usedIds = new Set();
  const namesById = new Map();
  for (const section of SECTIONS) {
    if(section.category==='pets')continue;
    for (const row of section.rows.trim().split('\n')) {
      const [names, argumentsText, description, exampleArgs, role, where, note] = row.trim().split('~');
      const [command, ...aliases] = names.split(',');
      if(comandoPetLegado(command))continue;
      const context = where || section.context;
      const permission = role || section.permission;
      const usage = PREFIX + command + (argumentsText ? ' ' + argumentsText : '');
      const examples = [exampleArgs ? PREFIX + command + ' ' + exampleArgs : usage];
      if (!CONTEXTS.has(context) || !PERMISSIONS.has(permission)) throw new Error('Metadados de comando inválidos.');
      let id = normalizeName(command);
      if (usedIds.has(id)) id += '-' + (normalizeName(argumentsText).includes('on') ? 'config' : section.category);
      // Mantém os IDs já existentes; variantes adicionais recebem sufixo de sintaxe estável.
      if (usedIds.has(id)) id = normalizeName(command) + '-' + normalizeName(argumentsText).replace(/[^a-z0-9_-]+/gu,'-').replace(/^-+|-+$/gu,'');
      if (usedIds.has(id)) throw new Error('ID de comando duplicado: ' + id);
      usedIds.add(id);
      const notes = [];
      if (note) notes.push(note);
      if (context === 'conditional') notes.push('Disponibilidade conforme o ambiente e as condições do recurso.');
      if (permission === 'conditional') notes.push('As permissões são verificadas pelo Tico no momento de executar.');
      if (permission === 'group-admin') notes.push('Requer administração do grupo; o Tico também verifica as permissões necessárias.');
      if (permission === 'group-moderator') notes.push('Disponível para os moderadores autorizados e administradores do grupo, conforme a operação.');
      if (section.category === 'media' && !note) notes.push('Envie ou responda à mídia compatível quando solicitado.');
      if (section.category === 'creatures') notes.push('Recurso disponível conforme habilitação do sistema Tico Criaturas.');
      if (/[<>\[\]]/u.test(examples[0])) notes.push('Preencha os parâmetros entre < >; os campos entre [ ] são opcionais.');
      const entry = {
        id, command, aliases, category: section.category, description, usage, examples, context, permission,
        access: accessFor(command, aliases, examples[0], context, section.category),
      };
      if (notes.length) entry.notes = notes;
      for (const name of [command, ...aliases]) {
        const owner = namesById.get(name);
        if (owner && owner !== command && name !== command) throw new Error('Alias duplicado: ' + name);
        namesById.set(name, command);
      }
      commands.push(entry);
    }
  }
  return {
    schemaVersion: 1,
    prefix: PREFIX,
    categories: CATEGORIES.filter(category=>category.id!=='pets').map(category => ({...category})),
    commands,
    counts: countPublicCommands(commands, CATEGORIES.filter(category=>category.id!=='pets')),
  };
}

function serializePublicCommandCatalog() {
  return JSON.stringify(getPublicCommandCatalog(), null, 2) + '\n';
}

function getPublicCommandCounts() {
  return getPublicCommandCatalog().counts;
}

function getTotalCommands() {
  return getPublicCommandCounts().primaryCommands;
}

module.exports = { getPublicCommandCatalog, serializePublicCommandCatalog, countPublicCommands, getPublicCommandCounts, getTotalCommands };
