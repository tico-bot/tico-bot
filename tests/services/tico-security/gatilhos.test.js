'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  normalizarGatilho,
  correspondeGatilho,
  selecionarGatilho,
  deveProcessarMensagem,
  adquirirCooldown,
  liberarCooldown,
  limparCooldowns,
  invalidarCacheGatilhos,
  processarMensagemGatilho,
  COOLDOWN_MS,
} = require('../../../src/services/tico-security/gatilhos');
const GatilhoGrupo = require('../../../src/models/groups/GatilhoGrupo');
const { obterFraseEResposta } = require('../../../src/handlers/grupo/gatilhos');

test('normaliza acentos, caixa e pontuação sem perder as palavras', () => {
  assert.equal(normalizarGatilho('  BOM   DIA!!! '), 'bom dia');
  assert.equal(normalizarGatilho('coração'), 'coracao');
});

test('reconhece uma frase inteira dentro de uma mensagem maior', () => {
  assert.equal(correspondeGatilho('Olá, bom dia pessoal!', 'bom dia'), true);
  assert.equal(correspondeGatilho('bom dia', 'bom dia'), true);
});

test('não dispara quando a frase aparece como parte de outra palavra', () => {
  assert.equal(correspondeGatilho('coisa interessante', 'oi'), false);
  assert.equal(correspondeGatilho('bom diaaaa', 'bom dia'), false);
});

test('escolhe o gatilho mais específico quando duas frases coincidem', () => {
  const selecionado = selecionarGatilho('bom dia pessoal', [
    { frase: 'bom', resposta: 'resposta curta' },
    { frase: 'bom dia', resposta: 'resposta específica' },
  ]);
  assert.equal(selecionado?.resposta, 'resposta específica');
});

test('ignora grupos desativados, conversas privadas, comandos e mensagens próprias', () => {
  const base = {
    jid: '12345-67890@g.us',
    enabled: true,
    text: 'bom dia',
    senderJid: '5511999999999@s.whatsapp.net',
  };
  assert.equal(deveProcessarMensagem(base), true);
  assert.equal(deveProcessarMensagem({ ...base, enabled: false }), false);
  assert.equal(deveProcessarMensagem({ ...base, jid: '5511999999999@s.whatsapp.net' }), false);
  assert.equal(deveProcessarMensagem({ ...base, isCommand: true }), false);
  assert.equal(deveProcessarMensagem({ ...base, fromMe: true }), false);
  assert.equal(deveProcessarMensagem({ ...base, senderJid: null }), false);
  assert.equal(deveProcessarMensagem({ ...base, senderJid: 'user@invalid' }), false);
  assert.equal(deveProcessarMensagem({ ...base, senderJid: '1234567890@lid' }), true);
});

test('aplica cooldown por gatilho e libera novamente após o intervalo', () => {
  limparCooldowns();
  assert.equal(adquirirCooldown('grupo:oi', 1000), true);
  assert.equal(adquirirCooldown('grupo:oi', 1001), false);
  assert.equal(adquirirCooldown('grupo:oi', 1000 + COOLDOWN_MS + 1), true);
  assert.equal(liberarCooldown('grupo:oi'), true);
  assert.equal(adquirirCooldown('grupo:oi', 1000 + COOLDOWN_MS + 2), true);
  limparCooldowns();
});

test('separa frase e resposta pelo primeiro delimitador', () => {
  assert.deepEqual(obterFraseEResposta('add bom dia | Olá | tudo bem?'), {
    frase: 'bom dia',
    resposta: 'Olá | tudo bem?',
  });
  assert.equal(obterFraseEResposta('add sem resposta'), null);
});

test('usa cache do grupo e invalida a consulta após alterações', async () => {
  const idGrupo = '98765-43210@g.us';
  const originalFindOne = GatilhoGrupo.findOne;
  let consultas = 0;
  const envios = [];
  const msg = {
    key: { remoteJid: idGrupo, participant: '5511999999999@s.whatsapp.net', fromMe: false },
  };
  const sock = {
    sendMessage: async (...args) => { envios.push(args); },
  };

  GatilhoGrupo.findOne = query => {
    consultas++;
    assert.deepEqual(query, { idGrupo });
    return {
      lean: async () => ({
        gatilhos: [{ frase: 'bom dia', fraseNormalizada: 'bom dia', resposta: 'Olá!' }],
      }),
    };
  };

  try {
    invalidarCacheGatilhos(idGrupo);
    limparCooldowns();
    const options = {
      sock,
      msg,
      jid: idGrupo,
      texto: 'bom dia, pessoal',
      cfgGrupo: { gatilhosAtivo: true },
      senderJid: msg.key.participant,
    };

    assert.equal(await processarMensagemGatilho(options), true);
    assert.equal(consultas, 1);
    limparCooldowns();
    assert.equal(await processarMensagemGatilho(options), true);
    assert.equal(consultas, 1);
    assert.equal(envios.length, 2);

    invalidarCacheGatilhos(idGrupo);
    limparCooldowns();
    assert.equal(await processarMensagemGatilho(options), true);
    assert.equal(consultas, 2);
    assert.equal(envios.length, 3);
  } finally {
    GatilhoGrupo.findOne = originalFindOne;
    invalidarCacheGatilhos(idGrupo);
    limparCooldowns();
  }
});

test('shared trigger management validates, deduplicates, edits, removes and retries conflicts', async () => {
  const { createGatilhoManager } = require('../../../src/services/tico-security/gatilhos');
  const records = new Map(); let conflict = true, invalidated = 0;
  class Model {
    constructor(data) { Object.assign(this, structuredClone(data)); }
    static findOne({ idGrupo }) {
      const get = () => records.get(idGrupo);
      const q = Promise.resolve(get() ? new Model(get()) : null);
      q.lean = async () => structuredClone(get());
      return q;
    }
    async save() {
      if (conflict) { conflict = false; throw Object.assign(new Error('conflict'), { name: 'VersionError' }); }
      records.set(this.idGrupo, structuredClone({ idGrupo: this.idGrupo, gatilhos: this.gatilhos }));
    }
  }
  const service = createGatilhoManager({ Model, invalidate: () => invalidated++ });
  const group = '12345@g.us';
  assert.equal((await service.change(group, { action: 'add', frase: 'Bom dia', resposta: 'Olá' })).ok, true);
  assert.equal((await service.change(group, { action: 'add', frase: 'BOM DÍA', resposta: 'Olá' })).reason, 'duplicate');
  assert.equal((await service.change(group, { action: 'edit', previous: 'bom dia', frase: 'Boa noite', resposta: 'Até amanhã' })).ok, true);
  assert.equal((await service.list(group))[0].resposta, 'Até amanhã');
  assert.equal((await service.change('54321@g.us', { action: 'remove', previous: 'boa noite' })).reason, 'missing');
  assert.equal((await service.change(group, { action: 'remove', previous: 'boa noite' })).ok, true);
  assert.deepEqual(await service.list(group), []); assert.equal(invalidated, 3);
});
