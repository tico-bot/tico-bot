'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const AtividadeSemanal = require('../../src/models/AtividadeSemanal');
const AtividadeGrupoMembro = require('../../src/models/AtividadeGrupoMembro');

test('atividade semanal separa grupo, participante e ciclo da semana', () => {
  const registro = new AtividadeSemanal({
    idGrupo: '120363000000000001@g.us',
    idWhatsApp: '5511999999999@s.whatsapp.net',
    semanaId: '2026-12-06',
    semanaInicio: new Date('2026-12-07T00:00:00.000Z'),
    semanaFim: new Date('2026-12-14T00:00:00.000Z'),
    mensagens: 100,
  });

  assert.equal(registro.validateSync(), undefined);
  assert.equal(registro.mensagens, 100);
  assert.equal(registro.violacoesAntiFlood, 0);
  assert.equal(AtividadeSemanal.collection.collectionName, 'atividades_semanais');
});

test('identidade e período são obrigatórios no registo semanal', () => {
  const registro = new AtividadeSemanal({ mensagens: 1 });
  const erro = registro.validateSync();
  assert.ok(erro?.errors?.idGrupo);
  assert.ok(erro?.errors?.idWhatsApp);
  assert.ok(erro?.errors?.semanaId);
});

test('membro recebe um prazo de vigência para cumprir o primeiro ciclo completo', () => {
  const entrada = new AtividadeGrupoMembro({
    idGrupo: '120363000000000001@g.us',
    idWhatsApp: '5511999999999@s.whatsapp.net',
    vigenciaDesde: new Date('2026-12-08T00:00:00.000Z'),
  });
  assert.equal(entrada.validateSync(), undefined);
  assert.equal(entrada.vigenciaDesde.toISOString(), '2026-12-08T00:00:00.000Z');
  assert.deepEqual(entrada.eventosRecentes, []);
  assert.equal(entrada.antiFloodViolacoes, 0);
});
