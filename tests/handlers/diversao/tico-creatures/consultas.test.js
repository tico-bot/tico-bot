'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { juntarContinuacoesVisuais } = require('../../../helpers/texto-formatado');
const {
  TAMANHO_PAGINA,
  criarConsultas,
  resolverContextoExplorador,
  handleBestiario,
  handleListarCriaturas,
  handleVerCriatura,
} = require('../../../../src/handlers/diversao/tico-creatures/consultas');
const { CATALOGO_ESPECIES: ESPECIES } = require('../../../../src/config/tico-creatures');
const { jaEstaFormatada } = require('../../../../src/utils/mensagens');

function criarModelosFalsos(registos = []) {
  const chamadas = { filtros: [], contagens: [], colecoes: [], ordenacoes: [], deslocamentos: [], limites: [] };

  const CreatureModel = {
    find(filtro) {
      chamadas.filtros.push(filtro);
      let deslocamento = 0;
      let limite = Infinity;
      let ordenacao = null;
      const query = {
        sort(valor) { ordenacao = valor; chamadas.ordenacoes.push(valor); return query; },
        skip(valor) { deslocamento = valor; chamadas.deslocamentos.push(valor); return query; },
        limit(valor) { limite = valor; chamadas.limites.push(valor); return query; },
        async lean() {
          let resultado = registos.filter(item =>
            item.ownerKey === filtro.ownerKey && item.groupId === filtro.groupId
          );
          if (ordenacao?.createdAt === 1) {
            resultado = [...resultado].sort((a, b) =>
              new Date(a.createdAt || 0) - new Date(b.createdAt || 0)
            );
          }
          return resultado.slice(deslocamento, deslocamento + limite);
        },
      };
      return query;
    },
    async countDocuments(filtro) {
      chamadas.contagens.push(filtro);
      return registos.filter(item =>
        item.ownerKey === filtro.ownerKey && item.groupId === filtro.groupId
      ).length;
    },
  };

  const CreatureCollectionModel = {
    findOne(filtro) {
      chamadas.colecoes.push(filtro);
      return {
        async lean() {
          return {
            ownerKey: filtro.ownerKey,
            groupId: filtro.groupId,
            companionCreatureId: 'criatura-11',
            teamCreatureIds: ['criatura-11', 'criatura-12'],
          };
        },
      };
    },
  };

  return { CreatureModel, CreatureCollectionModel, chamadas };
}

function criarRegistos(total = 23) {
  return Array.from({ length: total }, (_, indice) => ({
    creatureId: 'criatura-' + (indice + 1),
    ownerKey: '5511999999999@s.whatsapp.net',
    groupId: '12345-67890@g.us',
    speciesId: 'tc_chama_cendril',
    nickname: null,
    level: indice + 1,
    xp: indice * 10,
    createdAt: new Date(2026, 0, indice + 1),
  }));
}

test('a consulta da coleção isola proprietário e grupo e pagina por ordem de aquisição', async () => {
  const registos = criarRegistos();
  registos.push(
    { ...registos[0], creatureId: 'criatura-de-outro-dono', ownerKey: '5511888888888@s.whatsapp.net' },
    { ...registos[0], creatureId: 'criatura-de-outro-grupo', groupId: '99999-99999@g.us' }
  );
  const falsos = criarModelosFalsos(registos);
  const consultas = criarConsultas(falsos);

  const resultado = await consultas.consultarColecao(
    '5511999999999@S.WHATSAPP.NET',
    '12345-67890@G.US',
    2
  );

  assert.equal(TAMANHO_PAGINA, 10);
  assert.equal(resultado.total, 23);
  assert.equal(resultado.pagina, 2);
  assert.equal(resultado.paginas, 3);
  assert.equal(resultado.criaturas.length, 10);
  assert.equal(resultado.criaturas[0].creatureId, 'criatura-11');
  assert.equal(resultado.criaturas[9].creatureId, 'criatura-20');
  assert.deepEqual(falsos.chamadas.filtros[0], {
    ownerKey: '5511999999999@s.whatsapp.net',
    groupId: '12345-67890@g.us',
  });
  assert.deepEqual(falsos.chamadas.ordenacoes[0], { createdAt: 1, _id: 1 });
  assert.equal(falsos.chamadas.deslocamentos[0], 10);
  assert.equal(falsos.chamadas.limites[0], 10);
  assert.equal(resultado.colecao.companionCreatureId, 'criatura-11');
});

test('a consulta individual lê somente o índice indicado dentro da coleção do autor', async () => {
  const falsos = criarModelosFalsos(criarRegistos());
  const consultas = criarConsultas(falsos);

  const resultado = await consultas.consultarCriaturaPorIndice(
    '5511999999999@s.whatsapp.net',
    '12345-67890@g.us',
    3
  );

  assert.equal(resultado.total, 23);
  assert.equal(resultado.indice, 3);
  assert.equal(resultado.criatura.creatureId, 'criatura-3');
  assert.equal(falsos.chamadas.deslocamentos[0], 2);
  assert.equal(falsos.chamadas.limites[0], 1);
});

test('rejeita contextos sem grupo antes de executar consultas', async () => {
  const falsos = criarModelosFalsos(criarRegistos());
  const consultas = criarConsultas(falsos);

  await assert.rejects(
    consultas.consultarColecao(
      '5511999999999@s.whatsapp.net',
      '5511999999999@s.whatsapp.net',
      1
    ),
    /grupo válidos/u
  );
  assert.equal(falsos.chamadas.filtros.length, 0);
});

test('rejeita números de página inválidos e não consulta o banco', async () => {
  const falsos = criarModelosFalsos(criarRegistos());
  const consultas = criarConsultas(falsos);

  await assert.rejects(
    consultas.consultarColecao('5511999999999@s.whatsapp.net', '12345-67890@g.us', 0),
    /inteiro positivo/u
  );
  await assert.rejects(
    consultas.consultarCriaturaPorIndice('5511999999999@s.whatsapp.net', '12345-67890@g.us', -1),
    /número de uma criatura/u
  );
  assert.equal(falsos.chamadas.filtros.length, 0);
});

test('resolve o proprietário pelo identificador canónico PN/LID do router', async () => {
  const msg = { key: { participant: '12345678901@lid', remoteJid: '12345-67890@g.us' } };
  const contexto = await resolverContextoExplorador(
    msg,
    '12345-67890@g.us',
    async remetente => {
      assert.equal(remetente, '12345678901@lid');
      return '5511999999999@s.whatsapp.net';
    }
  );

  assert.deepEqual(contexto, {
    ownerKey: '5511999999999@s.whatsapp.net',
    groupId: '12345-67890@g.us',
  });
});

test('preserva o LID principal quando a resolução canónica falha', async () => {
  const msg = { key: { participant: '12345678901@lid' } };
  const contexto = await resolverContextoExplorador(
    msg,
    '12345-67890@g.us',
    async () => { throw new Error('indisponível'); }
  );

  assert.equal(contexto.ownerKey, '12345678901@lid');
});

test('não permite abrir coleção privada sem JID de grupo', async () => {
  const msg = { key: { remoteJid: '5511999999999@s.whatsapp.net' } };
  const contexto = await resolverContextoExplorador(
    msg,
    '5511999999999@s.whatsapp.net',
    async () => { throw new Error('não deve consultar identidade'); }
  );

  assert.equal(contexto, null);
});

test('o bestiário apresenta o catálogo com a moldura e a identidade visual do Tico', async () => {
  const mensagens = [];
  const sock = {
    async sendMessage(...args) { mensagens.push(args); },
  };
  const msg = { key: { id: 'teste-bestiario' } };

  await handleBestiario(sock, msg, '12345-67890@g.us', '', '!');

  assert.equal(mensagens.length, 1);
  const texto = mensagens[0][1].text;
  assert.ok(jaEstaFormatada(texto));
  assert.match(juntarContinuacoesVisuais(texto), /^┏━ 📚 BESTIÁRIO DE TERALUME ━┓/u);
  assert.match(juntarContinuacoesVisuais(texto), /Teralume/u);
  assert.match(juntarContinuacoesVisuais(texto), /Cendril/u);
  assert.match(juntarContinuacoesVisuais(texto), /Geodino/u);
  assert.match(juntarContinuacoesVisuais(texto), /Catálogo 1\.0/u);
  assert.equal((texto.match(/— (?:Comum|Incomum|Raro|Singular)/gu) || []).length, ESPECIES.length);
  assert.deepEqual(mensagens[0][2], { quoted: msg });
});

test('o bestiário filtra por afinidade e usa cartão Tico para pesquisas sem resultado', async () => {
  const mensagens = [];
  const sock = { async sendMessage(...args) { mensagens.push(args); } };

  await handleBestiario(sock, {}, '12345-67890@g.us', 'chama', '!');
  assert.match(juntarContinuacoesVisuais(mensagens[0][1].text), /Cendril/u);
  assert.match(juntarContinuacoesVisuais(mensagens[0][1].text), /Fulgorim/u);
  assert.doesNotMatch(juntarContinuacoesVisuais(mensagens[0][1].text), /Lutrim/u);

  await handleBestiario(sock, {}, '12345-67890@g.us', 'afinidade-inexistente', '!');
  assert.match(juntarContinuacoesVisuais(mensagens[1][1].text), /^┏━ ⚠️ AVISO ━┓/u);
  assert.ok(jaEstaFormatada(mensagens[1][1].text));
});


test('o comando de coleção apresenta apenas os indivíduos recebidos do escopo do proprietário/grupo', async () => {
  const mensagens = [];
  const sock = { async sendMessage(...args) { mensagens.push(args); } };
  const contextoEsperado = {
    ownerKey: '5511999999999@s.whatsapp.net',
    groupId: '12345-67890@g.us',
  };
  let parametrosConsulta;

  await handleListarCriaturas(sock, {}, contextoEsperado.groupId, '1', '!', {
    resolverContexto: async () => contextoEsperado,
    consultarColecao: async (...args) => {
      parametrosConsulta = args;
      return {
        criaturas: [{
          creatureId: 'criatura-1',
          speciesId: 'tc_chama_cendril',
          nickname: 'Faísca',
          level: 4,
          xp: 93,
        }],
        total: 1,
        pagina: 1,
        paginas: 1,
        colecao: {
          companionCreatureId: 'criatura-1',
          teamCreatureIds: ['criatura-1'],
        },
      };
    },
  });

  assert.deepEqual(parametrosConsulta, [
    contextoEsperado.ownerKey,
    contextoEsperado.groupId,
    1,
  ]);
  const texto = mensagens[0][1].text;
  assert.ok(jaEstaFormatada(texto));
  assert.match(juntarContinuacoesVisuais(texto), /^┏━ 🐾 SUA COLEÇÃO DE CRIATURAS ━┓/u);
  assert.match(juntarContinuacoesVisuais(texto), /Faísca/u);
  assert.match(juntarContinuacoesVisuais(texto), /Companheiro principal/u);
  assert.match(juntarContinuacoesVisuais(texto), /Na equipe/u);
  assert.match(juntarContinuacoesVisuais(texto), /!ver <número>/u);
});

test('a ficha combina atributos-base e distribuição sem alterar a criatura', async () => {
  const mensagens = [];
  const sock = { async sendMessage(...args) { mensagens.push(args); } };
  const consulta = {
    criatura: {
      creatureId: 'criatura-1',
      speciesId: 'tc_chama_cendril',
      nickname: 'Faísca',
      level: 15,
      xp: 1078,
      bond: 24,
      allocatedStats: { vigor: 1, attack: 2, defense: 0, agility: 0 },
    },
    indice: 1,
    total: 1,
  };
  let parametrosConsulta;

  await handleVerCriatura(sock, {}, '12345-67890@g.us', '1', '!', {
    resolverContexto: async () => ({
      ownerKey: '5511999999999@s.whatsapp.net',
      groupId: '12345-67890@g.us',
    }),
    consultarCriaturaPorIndice: async (...args) => {
      parametrosConsulta = args;
      return consulta;
    },
  });

  assert.deepEqual(parametrosConsulta, [
    '5511999999999@s.whatsapp.net',
    '12345-67890@g.us',
    1,
  ]);
  assert.ok(Buffer.isBuffer(mensagens[0][1].image));
  const texto = mensagens[0][1].caption;
  assert.ok(jaEstaFormatada(texto));
  assert.match(juntarContinuacoesVisuais(texto), /^┏━ 📖 FICHA DA CRIATURA ━┓/u);
  assert.match(juntarContinuacoesVisuais(texto), /Faísca/u);
  assert.match(juntarContinuacoesVisuais(texto), /Ataque:\* 67/u);
  assert.match(juntarContinuacoesVisuais(texto), /Vigor:\* 51/u);
  assert.match(juntarContinuacoesVisuais(texto), /Brasa Guardada/u);
  assert.match(juntarContinuacoesVisuais(texto), /Campos de Braseiro/u);
  assert.equal(consulta.criatura.xp, 1078);
  assert.equal(consulta.criatura.allocatedStats.attack, 2);
});


test('usa o contexto PN/LID central encaminhado pelo router quando ele pertence ao remetente', async () => {
  const lid = '123456789012345@lid';
  const pn = '5565993354137@s.whatsapp.net';
  const msg = { key: { participant: lid } };
  const identityContext = {
    senderJid: lid,
    alternateJids: [pn],
    verifiedIdentityMappings: [{ lid, pn }],
    canonicalUserId: pn,
  };

  const contexto = await resolverContextoExplorador(
    msg,
    '12345-67890@g.us',
    identityContext,
    async () => { throw new Error('não deve resolver novamente'); }
  );

  assert.deepEqual(contexto, {
    ownerKey: pn,
    groupId: '12345-67890@g.us',
  });
});

test('não reutiliza contexto de identidade de outro remetente e consulta a identidade atual', async () => {
  const lidAtual = '123456789012345@lid';
  const pnAtual = '5565993354137@s.whatsapp.net';
  let mensagemRecebida;

  const contexto = await resolverContextoExplorador(
    { key: { participant: lidAtual } },
    '12345-67890@g.us',
    {
      senderJid: '222222222222222@lid',
      canonicalUserId: '5565991111222@s.whatsapp.net',
    },
    async msg => {
      mensagemRecebida = msg;
      return { senderJid: lidAtual, canonicalUserId: pnAtual };
    }
  );

  assert.equal(mensagemRecebida.key.participant, lidAtual);
  assert.deepEqual(contexto, {
    ownerKey: pnAtual,
    groupId: '12345-67890@g.us',
  });
});

test('a cole��o vazia aponta para os novos comandos de explora��o sem afirmar que a captura est� pendente', async () => {
  const mensagens = [];
  const sock = { async sendMessage(...args) { mensagens.push(args); } };

  await handleListarCriaturas(sock, {}, '12345-67890@g.us', '1', '!', {
    resolverContexto: async () => ({
      ownerKey: '5511999999999@s.whatsapp.net',
      groupId: '12345-67890@g.us',
    }),
    consultarColecao: async () => ({ total: 0 }),
  });

  const texto = mensagens[0][1].text;
  assert.match(juntarContinuacoesVisuais(texto), /!encontro/u);
  assert.match(juntarContinuacoesVisuais(texto), /!sintonizar/u);
  assert.doesNotMatch(juntarContinuacoesVisuais(texto), /etapa posterior/u);
});


test('recusa contexto de grupo diferente da conversa real', async () => {
  const result = await resolverContextoExplorador(
    { key: { participant: '5511999999999@s.whatsapp.net', remoteJid: '12345-67890@g.us' } },
    '98765-43210@g.us',
    async () => { throw Error('não deve resolver'); }
  );
  assert.equal(result, null);
});

test('não cria proprietário quando identidade estrita está indisponível', async () => {
 const msg = { key: { participant: '123456789012345@lid', remoteJid: '12345-67890@g.us' } };
 assert.equal(await resolverContextoExplorador(msg, '12345-67890@g.us', {
   senderJid: msg.key.participant, identityUnavailable: true, canonicalUserId: null,
 }), null);
});

test('dex abre arte original por nome ou número, com fallback textual', async () => {
  const msgs=[]; const sock={async sendMessage(jid,body){msgs.push(body);}};
  await handleBestiario(sock,{},'12345-67890@g.us','Nacoral');
  assert.ok(Buffer.isBuffer(msgs[0].image)); assert.match(juntarContinuacoesVisuais(msgs[0].caption),/Nacoral/u);
  await handleBestiario(sock,{},'12345-67890@g.us','12');
  assert.ok(Buffer.isBuffer(msgs[1].image)); assert.match(juntarContinuacoesVisuais(msgs[1].caption),/Geodino/u);
  const falha={async sendMessage(jid,body){if(body.image)throw Error('falha de imagem');msgs.push(body);}};
  await handleBestiario(falha,{},'12345-67890@g.us','1');
  assert.match(juntarContinuacoesVisuais(msgs[2].text),/Cendril/u);
});
test('bestiário pessoal apresenta espécies que faltam, sem misturar grupos', async () => {
  const msgs=[];const scope={ownerKey:'5511999999999@s.whatsapp.net',groupId:'12345-67890@g.us'};
  await handleBestiario({async sendMessage(jid,body){msgs.push(body);}}, {}, scope.groupId,'faltam','!',{
    resolverContexto:async()=>scope,
    consultarEspecies:async(owner,group)=>{assert.deepEqual({ownerKey:owner,groupId:group},scope);return ['tc_chama_cendril'];},
  });
  assert.doesNotMatch(juntarContinuacoesVisuais(msgs[0].text),/Cendril/u);
  assert.match(juntarContinuacoesVisuais(msgs[0].text),/11\/12/u);
});
test('busca encaminha filtro e preserva número real da coleção', async () => {
 const msgs=[];const scope={ownerKey:'5511999999999@s.whatsapp.net',groupId:'12345-67890@g.us'};
 await handleListarCriaturas({async sendMessage(jid,body){msgs.push(body);}}, {}, scope.groupId,'buscar chama | 2','!',{
  resolverContexto:async()=>scope,
  consultarColecao:async(...args)=>{
    assert.deepEqual(args,[scope.ownerKey,scope.groupId,2,{busca:'chama'}]);
    return {criaturas:[{creatureId:'x',speciesId:'tc_chama_cendril',level:1,xp:0}],posicoes:[27],speciesIds:['tc_chama_cendril'],total:21,paginas:3,colecao:null};
  },
 });
 assert.match(juntarContinuacoesVisuais(msgs[0].text),/27\. \*Cendril\*/u);
 assert.match(juntarContinuacoesVisuais(msgs[0].text),/buscar chama \| 3/u);
});
