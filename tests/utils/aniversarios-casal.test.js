'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  calcularAniversarioMensal,
  calcularAniversarioAnual,
  calcularAniversariosCasal,
} = require('../../src/utils/aniversarios-casal');

const TZ = 'America/Cuiaba';
const data = valor => new Date(valor).getTime();

test('reconhece aniversário mensal do namoro no dia correspondente', () => {
  const resultado = calcularAniversariosCasal({
    namoroDesde: data('2026-01-10T12:00:00.000Z'),
    agora: data('2026-03-10T12:00:00.000Z'),
    timeZone: TZ,
  });

  assert.equal(resultado.comemoracoesHoje.length, 1);
  assert.equal(resultado.comemoracoesHoje[0].descricao, '2 meses de namoro');
  assert.equal(resultado.proximaComemoracao, null);
});

test('calcula o próximo aniversário mensal e considera meses curtos', () => {
  const resultado = calcularAniversarioMensal(
    data('2026-01-31T12:00:00.000Z'),
    data('2026-02-20T12:00:00.000Z'),
    TZ,
  );

  assert.equal(resultado.hoje, false);
  assert.equal(resultado.descricao, '1 mês de namoro');
  assert.deepEqual(resultado.data, { ano: 2026, mes: 2, dia: 28 });
});

test('não considera o próprio dia de início como aniversário de um mês', () => {
  const resultado = calcularAniversarioMensal(
    data('2026-03-17T12:00:00.000Z'),
    data('2026-03-17T16:00:00.000Z'),
    TZ,
  );

  assert.equal(resultado.hoje, false);
  assert.deepEqual(resultado.data, { ano: 2026, mes: 4, dia: 17 });
});

test('reconhece aniversário anual de casamento e trata 29 de fevereiro', () => {
  const resultado = calcularAniversarioAnual(
    data('2024-02-29T12:00:00.000Z'),
    data('2025-02-28T12:00:00.000Z'),
    TZ,
  );

  assert.equal(resultado.hoje, true);
  assert.equal(resultado.descricao, '1 ano de casamento');
  assert.deepEqual(resultado.data, { ano: 2025, mes: 2, dia: 28 });
});

test('mostra o aniversário mensal de namoro antes do próximo aniversário de casamento', () => {
  const resultado = calcularAniversariosCasal({
    namoroDesde: data('2026-01-10T12:00:00.000Z'),
    casamentoDesde: data('2026-02-15T12:00:00.000Z'),
    agora: data('2026-03-11T12:00:00.000Z'),
    timeZone: TZ,
  });

  assert.equal(resultado.comemoracoesHoje.length, 0);
  assert.equal(resultado.proximaComemoracao.tipo, 'namoro');
  assert.equal(resultado.proximaComemoracao.descricao, '3 meses de namoro');
  assert.equal(resultado.proximaComemoracao.diasRestantes, 30);
});

test('permite relacionamentos antigos sem data de namoro: só calcula bodas conhecidas', () => {
  const resultado = calcularAniversariosCasal({
    casamentoDesde: data('2024-12-17T12:00:00.000Z'),
    agora: data('2026-12-17T12:00:00.000Z'),
    timeZone: TZ,
  });

  assert.equal(resultado.comemoracoesHoje.length, 1);
  assert.equal(resultado.comemoracoesHoje[0].descricao, '2 anos de casamento');
});


test('expressa marcos de namoro com anos e meses completos', () => {
  const resultado = calcularAniversarioMensal(
    data('2025-01-10T12:00:00.000Z'),
    data('2026-04-10T12:00:00.000Z'),
    TZ,
  );

  assert.equal(resultado.hoje, true);
  assert.equal(resultado.descricao, '1 ano e 3 meses de namoro');
});
