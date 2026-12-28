'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buscarTabelaCBF, parseTabelaCBF, parseTabelaCBFMarkdown } = require('../../../src/handlers/diversao/brasileirao-cbf');
const { handleBrasileirao } = require('../../../src/handlers/diversao/brincadeiras/campeonatos');

const CBF_URL_C = 'https://www.cbf.com.br/futebol-brasileiro/tabelas/campeonato-brasileiro/serie-c/2026/2098';
const CBF_URL_D = 'https://www.cbf.com.br/futebol-brasileiro/tabelas/campeonato-brasileiro/serie-d/2026/2040';

function linha(posicao, nome, numeros) {
  return '<tr><td><strong class="styles_position__fixture">' + posicao +
    '</strong><strong class="styles_teamName__fixture">' + nome +
    '</strong></td>' + numeros.map(n => '<td>' + n + '</td>').join('') + '</tr>';
}
function grupo(nome, linhas) {
  return '<h2>' + nome + '</h2><table><tbody>' + linhas.join('') + '</tbody></table>';
}
const HTML_C = grupo('GRUPO B', [
  linha(1, 'Maringá FC SAF', [11, 6, 3, 2, 1, 6, 2, 4]),
  linha(2, 'Santa Cruz', [11, 6, 3, 2, 1, 5, 3, 2]),
]) + grupo('GRUPO C', [
  linha(1, 'Ferroviária', [11, 6, 3, 2, 1, 10, 7, 3]),
]);
const HTML_D = grupo('GRUPO A1', [
  linha(1, 'Manauara', [22, 10, 6, 4, 0, 13, 5, 8]),
]) + grupo('GRUPO A2', [
  linha(1, 'Outra Equipe', [12, 10, 3, 3, 4, 10, 12, -2]),
]);

const MARKDOWN_C = `Title: Série C
## GRUPO B
| Classificação | PTS Pontos | J Jogos | V Vitórias | E Empates | D Derrotas | GP Gols Prós | GC Gols Contras | SG Saldos |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **1**+1[![Image](https://example.com/a.png)**Maringá FC SAF**](https://example.com/maringa) | 11 | 6 | 3 | 2 | 1 | 6 | 2 | 4 |
| **2**0[![Image](https://example.com/b.png)**Santa Cruz**](https://example.com/santa) | 11 | 6 | 3 | 2 | 1 | 5 | 3 | 2 |

## GRUPO C
| Classificação | PTS Pontos | J Jogos | V Vitórias | E Empates | D Derrotas | GP Gols Prós | GC Gols Contras | SG Saldos |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **1**0[![Image](https://example.com/c.png)**Ferroviária**](https://example.com/ferroviaria) | 11 | 6 | 3 | 2 | 1 | 10 | 7 | 3 |
`;

const MARKDOWN_D = `Title: Série D
## GRUPO A1
| Classificação | PTS Pontos | J Jogos | V Vitórias | E Empates | D Derrotas | GP Gols Prós | GC Gols Contras | SG Saldos |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **1**0[![Image](https://example.com/d.png)**Manauara**](https://example.com/manauara) | 22 | 10 | 6 | 4 | 0 | 13 | 5 | 8 |
`;


const MARKDOWN_D_GRUPOS = MARKDOWN_D + MARKDOWN_D.replace('GRUPO A1', 'GRUPO A2').replace('Manauara', 'Outra Equipe');
const READER_C = 'https://r.jina.ai/' + CBF_URL_C;
const READER_D = 'https://r.jina.ai/' + CBF_URL_D;

function htmlResponse(html) {
  return { ok: true, status: 200, text: async () => html };
}

async function comRotasOficiais(fn) {
  const a = process.env.BRASILEIRAO_CBF_SERIE_C_URL;
  const b = process.env.BRASILEIRAO_CBF_SERIE_D_URL;
  delete process.env.BRASILEIRAO_CBF_SERIE_C_URL;
  delete process.env.BRASILEIRAO_CBF_SERIE_D_URL;
  try {
    return await fn();
  } finally {
    if (a === undefined) delete process.env.BRASILEIRAO_CBF_SERIE_C_URL;
    else process.env.BRASILEIRAO_CBF_SERIE_C_URL = a;
    if (b === undefined) delete process.env.BRASILEIRAO_CBF_SERIE_D_URL;
    else process.env.BRASILEIRAO_CBF_SERIE_D_URL = b;
  }
}

test('parseTabelaCBF lê grupos e estatísticas do HTML oficial', () => {
  const tabelas = parseTabelaCBF(HTML_C);
  assert.equal(tabelas.length, 2);
  assert.equal(tabelas[0].name, 'GRUPO B');
  assert.deepEqual(tabelas[0].entries[0], {
    position: 1, team: { name: 'Maringá FC SAF' },
    points: 11, matches: 6, wins: 3, draws: 2, losses: 1,
    goalsFor: 6, goalsAgainst: 2, goalDifference: 4,
  });
  assert.equal(tabelas[1].entries[0].team.name, 'Ferroviária');
  assert.equal(parseTabelaCBF(HTML_D)[1].entries[0].goalDifference, -2);
});

test('buscarTabelaCBF consulta somente o HTML oficial das séries C e D', async () => {
  await comRotasOficiais(async () => {
    const calls = [];
    const fetchFake = async (url, options) => {
      calls.push(url);
      assert.equal(options.redirect, 'manual');
      assert.ok(options.signal instanceof AbortSignal);
      return htmlResponse(url === CBF_URL_C ? HTML_C : HTML_D);
    };

    const serieC = await buscarTabelaCBF('C', 2026, fetchFake);
    const serieD = await buscarTabelaCBF('D', 2026, fetchFake);
    assert.deepEqual(calls, [CBF_URL_C, CBF_URL_D]);
    assert.equal(serieC.temporada, 2026);
    assert.equal(serieC.url, CBF_URL_C);
    assert.equal(serieC.tabelas.length, 2);
    assert.equal(serieD.tabelas[0].entries[0].team.name, 'Manauara');
    assert.equal(serieD.tabelas[0].entries[0].points, 22);
  });
});

test('parseTabelaCBFMarkdown lê grupos e estatísticas do leitor autorizado', () => {
  const tabelas = parseTabelaCBFMarkdown(MARKDOWN_C);
  assert.equal(tabelas.length, 2);
  assert.deepEqual(tabelas[0].entries[0], {
    position: 1, team: { name: 'Maringá FC SAF' },
    points: 11, matches: 6, wins: 3, draws: 2, losses: 1,
    goalsFor: 6, goalsAgainst: 2, goalDifference: 4,
  });
  assert.equal(tabelas[1].entries[0].team.name, 'Ferroviária');
  assert.deepEqual(parseTabelaCBFMarkdown('## Estatísticas\nSem classificação disponível.'), []);
});

test('buscarTabelaCBF recorre ao leitor autorizado somente se a conexão oficial falha', async () => {
  await comRotasOficiais(async () => {
    const calls = [];
    const fetchFake = async (url, options) => {
      calls.push(url);
      assert.equal(options.redirect, 'manual');
      if (url === CBF_URL_C || url === CBF_URL_D) throw new Error('certificado TLS indisponível');
      assert.equal(options.headers.Accept, 'text/plain');
      assert.ok([READER_C, READER_D].includes(url));
      return htmlResponse(url === READER_C ? MARKDOWN_C : MARKDOWN_D);
    };

    const serieC = await buscarTabelaCBF('C', 2026, fetchFake);
    const serieD = await buscarTabelaCBF('D', 2026, fetchFake);
    assert.equal(serieC.url, CBF_URL_C);
    assert.equal(serieC.tabelas[0].entries[0].team.name, 'Maringá FC SAF');
    assert.equal(serieD.url, CBF_URL_D);
    assert.equal(serieD.tabelas[0].entries[0].team.name, 'Manauara');
    assert.deepEqual(calls, [CBF_URL_C, READER_C, CBF_URL_D, READER_D]);
  });
});

test('buscarTabelaCBF usa o leitor quando HTML não traz tabela e falha honestamente se ambos não trazem', async () => {
  await comRotasOficiais(async () => {
    const calls = [];
    const result = await buscarTabelaCBF('C', 2026, async url => {
      calls.push(url);
      return htmlResponse(url === CBF_URL_C ? '<h2>Estatísticas</h2>' : MARKDOWN_C);
    });
    assert.equal(result.tabelas.length, 2);
    assert.deepEqual(calls, [CBF_URL_C, READER_C]);
    calls.length = 0;
    await assert.rejects(buscarTabelaCBF('C', 2026, async url => {
      calls.push(url);
      return htmlResponse('<h2>Estatísticas</h2>');
    }), /não trouxe tabelas reconhecíveis/);
    assert.deepEqual(calls, [CBF_URL_C, READER_C]);
  });
});

test('buscarTabelaCBF não envia parâmetros de consulta ao leitor externo', async () => {
  await comRotasOficiais(async () => {
    const calls = [];
    const fonte = CBF_URL_C + '?token=mock-private-value';
    process.env.BRASILEIRAO_CBF_SERIE_C_URL = fonte;
    await assert.rejects(buscarTabelaCBF('C', 2026, async url => {
      calls.push(url);
      throw new Error('conexão indisponível');
    }), /sem parâmetros de consulta/);
    assert.deepEqual(calls, [fonte]);
  });
});

test('buscarTabelaCBF não segue redirecionamentos do leitor externo', async () => {
  await comRotasOficiais(async () => {
    const calls = [];
    await assert.rejects(buscarTabelaCBF('C', 2026, async (url, options) => {
      calls.push(url);
      assert.equal(options.redirect, 'manual');
      if (url === CBF_URL_C) throw new Error('conexão indisponível');
      return { ok: false, status: 302, headers: new Headers({ location: 'https://example.com/' }) };
    }), /Leitor de página respondeu HTTP 302/);
    assert.deepEqual(calls, [CBF_URL_C, READER_C]);
  });
});

test('buscarTabelaCBF rejeita URL configurada insegura ou externa antes da requisição', async () => {
  await comRotasOficiais(async () => {
    const chamadas = [];
    for (const valor of [
      'http://www.cbf.com.br/tabelas',
      'https://cbf.com.br.example.com/tabelas',
      'https://cbf.com.br@localhost/tabelas',
      'https://user:pass@cbf.com.br/tabelas',
      'https://cbf.com.br:8443/tabelas',
    ]) {
      process.env.BRASILEIRAO_CBF_SERIE_C_URL = valor;
      await assert.rejects(buscarTabelaCBF('C', 2026, async url => {
        chamadas.push(url);
        return htmlResponse(HTML_C);
      }), /HTTPS em um domínio oficial/);
    }
    assert.deepEqual(chamadas, []);
  });
});

test('buscarTabelaCBF segue redirecionamento oficial HTTPS e rejeita os demais', async () => {
  await comRotasOficiais(async () => {
    const chamadas = [];
    const redirect = location => ({ ok: false, status: 302, headers: new Headers({ location }) });
    const destino = 'https://www.cbf.com.br/novo-caminho';
    const resultado = await buscarTabelaCBF('C', 2026, async url => {
      chamadas.push(url);
      return url === CBF_URL_C ? redirect('/novo-caminho') : htmlResponse(HTML_C);
    });
    assert.equal(resultado.url, destino);
    assert.deepEqual(chamadas, [CBF_URL_C, destino]);
    for (const location of ['https://example.com/', 'http://www.cbf.com.br/']) {
      const requisicoes = [];
      await assert.rejects(buscarTabelaCBF('C', 2026, async url => {
        requisicoes.push(url);
        return redirect(location);
      }), /HTTPS em um domínio oficial/);
      assert.deepEqual(requisicoes, [CBF_URL_C]);
    }
  });
});

test('buscarTabelaCBF limita redirecionamentos e não aceita temporada sem rota', async () => {
  await comRotasOficiais(async () => {
    let chamadas = 0;
    await assert.rejects(buscarTabelaCBF('C', 2026, async () => {
      chamadas++;
      return { ok: false, status: 302, headers: new Headers({ location: '/loop' }) };
    }), /redirecionamentos inválidos ou excessivos/);
    assert.equal(chamadas, 4);
    await assert.rejects(buscarTabelaCBF('C', 2027, async () => {
      throw new Error('não deveria consultar');
    }), /não configurado para a temporada 2027/);
  });
});

test('comando Brasileirão preserva filtro por grupo da série D ao usar CBF', async t => {
  await comRotasOficiais(async () => {
    const calls = [];
    t.mock.method(globalThis, 'fetch', async url => {
      calls.push(String(url));
      if (String(url).includes('/api/brasileirao/D/standings?group=A1')) {
        return { ok: true, json: async () => ({ success: true, data: { competition: { season: 2026 }, tables: [] } }) };
      }
      assert.equal(url, CBF_URL_D);
      return htmlResponse(HTML_D);
    });

    const messages = [];
    await handleBrasileirao({ sendMessage: async (_jid, msg) => messages.push(msg.text) }, {}, 'mock@g.us', ['D', 'A1']);
    assert.equal(calls.length, 2);
    const final = messages.at(-1);
    assert.match(final, /Manauara/);
    assert.doesNotMatch(final, /Outra Equipe/);
  });
});

test('comando Brasileirão preserva filtro por grupo da série D no leitor autorizado', async t => {
  await comRotasOficiais(async () => {
    const calls = [];
    t.mock.method(globalThis, 'fetch', async url => {
      calls.push(String(url));
      if (String(url).includes('/api/brasileirao/D/standings?group=A1')) {
        return { ok: true, json: async () => ({ success: true, data: { competition: { season: 2026 }, tables: [] } }) };
      }
      if (url === CBF_URL_D) throw new Error('certificado TLS indisponível');
      assert.equal(url, READER_D);
      return htmlResponse(MARKDOWN_D_GRUPOS);
    });
    const messages = [];
    await handleBrasileirao({ sendMessage: async (_jid, msg) => messages.push(msg.text) }, {}, 'mock@g.us', ['D', 'A1']);
    assert.equal(calls.length, 3);
    assert.match(messages.at(-1), /Manauara/);
    assert.doesNotMatch(messages.at(-1), /Outra Equipe/);
  });
});
