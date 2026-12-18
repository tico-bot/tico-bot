'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  GRUPO,
  PN_A,
  LID_A,
  PN_B,
  PN_C,
  AGORA,
  criarFamiliaFake,
  criarUsuarioRepository,
  criarFilhoRepository,
  criarService,
} = require('./nascimento.fixtures');

test('sem relacionamento actual o nascimento é impedido antes de consultar cooldown/capacidade', async () => {
  const familia = criarFamiliaFake({ casal: false });
  const usuarioRepository = criarUsuarioRepository();
  const filhoRepository = criarFilhoRepository();
  const service = criarService({ familia, usuarioRepository, filhoRepository });

  const resultado = await service.tentarNascimento({
    idGrupo: GRUPO,
    msg: { key: { participant: PN_A } },
    relacionamentos: new Map(),
  });

  assert.deepEqual(resultado, { status: 'relacionamento_necessario' });
  assert.equal(usuarioRepository.chamadas.obter.length, 0);
  assert.equal(usuarioRepository.chamadas.reservar.length, 0);
  assert.equal(filhoRepository.chamadas.contar.length, 0);
});

test('somente um dos responsáveis do núcleo pode executar a tentativa em seu próprio nome', async () => {
  const familia = criarFamiliaFake({ actorIds: [PN_C] });
  const usuarioRepository = criarUsuarioRepository();
  const filhoRepository = criarFilhoRepository();
  const service = criarService({ familia, usuarioRepository, filhoRepository });

  const resultado = await service.tentarNascimento({
    idGrupo: GRUPO,
    msg: { key: { participant: PN_C } },
    relacionamentos: new Map(),
  });

  assert.deepEqual(resultado, { status: 'participante_nao_autorizado' });
  assert.equal(usuarioRepository.chamadas.obter.length, 0);
  assert.equal(filhoRepository.chamadas.contar.length, 0);
});

test('cooldown activo interrompe a tentativa antes da contagem e reserva', async () => {
  const ultima = new Date(AGORA.getTime() - 5 * 60 * 1000);
  const usuarioRepository = criarUsuarioRepository({ ultimas: { [PN_A]: ultima } });
  const filhoRepository = criarFilhoRepository();
  const service = criarService({ usuarioRepository, filhoRepository });

  const resultado = await service.tentarNascimento({
    idGrupo: GRUPO,
    msg: { key: { participant: PN_A } },
    relacionamentos: new Map(),
  });

  assert.equal(resultado.status, 'cooldown');
  assert.equal(resultado.restanteMs, 15 * 60 * 1000);
  assert.equal(filhoRepository.chamadas.contar.length, 0);
  assert.equal(usuarioRepository.chamadas.reservar.length, 0);
});

test('o limite de três filhos impede a reserva do cooldown', async () => {
  const usuarioRepository = criarUsuarioRepository();
  const filhoRepository = criarFilhoRepository({ total: 3 });
  const service = criarService({ usuarioRepository, filhoRepository });

  const resultado = await service.tentarNascimento({
    idGrupo: GRUPO,
    msg: { key: { participant: PN_A } },
    relacionamentos: new Map(),
  });

  assert.deepEqual(resultado, {
    status: 'limite_atingido',
    totalFilhos: 3,
    maximo: 3,
  });
  assert.equal(usuarioRepository.chamadas.reservar.length, 0);
  assert.equal(filhoRepository.chamadas.criar.length, 0);
});

test('falha na reserva concorrente devolve cooldown quando encontra timestamp activo', async () => {
  const ultima = new Date(AGORA.getTime() - 2 * 60 * 1000);
  const usuarioRepository = criarUsuarioRepository({
    ultimas: { [PN_A]: ultima },
    forcarReservaFalha: true,
  });
  const service = criarService({ usuarioRepository });

  const resultado = await service.tentarNascimento({
    idGrupo: GRUPO,
    msg: { key: { participant: PN_A } },
    relacionamentos: new Map(),
  });

  assert.equal(resultado.status, 'cooldown');
  assert.equal(resultado.restanteMs, 18 * 60 * 1000);
});

test('falha de reserva sem cooldown activo retorna estado recuperável', async () => {
  const usuarioRepository = criarUsuarioRepository({ forcarReservaFalha: true });
  const service = criarService({ usuarioRepository });

  const resultado = await service.tentarNascimento({
    idGrupo: GRUPO,
    msg: { key: { participant: PN_A } },
    relacionamentos: new Map(),
  });

  assert.equal(resultado.status, 'reserva_indisponivel');
});

test('tentativa sem sucesso consome cooldown e não cria documento Filho', async () => {
  const usuarioRepository = criarUsuarioRepository();
  const filhoRepository = criarFilhoRepository();
  const valores = [0.9, 0.5];
  const service = criarService({
    usuarioRepository,
    filhoRepository,
    random: () => valores.shift(),
  });

  const resultado = await service.tentarNascimento({
    idGrupo: GRUPO,
    msg: { key: { participant: PN_A } },
    relacionamentos: new Map(),
  });

  assert.deepEqual(resultado, {
    status: 'tentativa_sem_sucesso',
    variacaoMensagem: 1,
    cooldownReservado: true,
  });
  assert.equal(usuarioRepository.estado.get(PN_A).getTime(), AGORA.getTime());
  assert.equal(filhoRepository.chamadas.criar.length, 0);
});

test('nascimento bem-sucedido cria Filho com valores legados e data consistente', async () => {
  const usuarioRepository = criarUsuarioRepository();
  const filhoRepository = criarFilhoRepository();
  const valores = [0.1, 0.1, 0, 0];
  const service = criarService({
    usuarioRepository,
    filhoRepository,
    random: () => valores.shift(),
  });

  const resultado = await service.tentarNascimento({
    idGrupo: GRUPO,
    msg: { key: { participant: LID_A } },
    relacionamentos: new Map(),
  });

  assert.equal(resultado.status, 'nascido');
  assert.equal(resultado.filho.nome, 'Miguel');
  assert.equal(resultado.filho.sexo, 'menino');
  assert.equal(resultado.filho.personalidade, 'curioso 🔍');
  assert.equal(resultado.filho.jidA, PN_A);
  assert.equal(resultado.filho.jidB, PN_B);
  assert.equal(resultado.filho.idGrupo, GRUPO);
  assert.deepEqual(
    {
      felicidade: resultado.filho.felicidade,
      fome: resultado.filho.fome,
      sono: resultado.filho.sono,
      alegria: resultado.filho.alegria,
    },
    { felicidade: 100, fome: 100, sono: 100, alegria: 100 }
  );
  assert.equal(resultado.filho.doente, false);
  assert.equal(resultado.filho.guardaAtual, null);
  assert.equal(resultado.filho.nascidoEm.getTime(), AGORA.getTime());
  assert.equal(resultado.filho.ultimaTroca.getTime(), AGORA.getTime());
  assert.equal(resultado.filho.ultimaAtualizacaoAtributos.getTime(), AGORA.getTime());
  assert.equal(resultado.cooldownReservado, true);
  assert.deepEqual(resultado.licencas, []);
  assert.equal(resultado.erroEfeitoSecundario, null);
});

test('o cooldown usa o relógio do momento de aquisição da trava', async () => {
  const familia = criarFamiliaFake();
  let travaAdquirida = false;
  const capacidadeService = {
    async executarComNucleo({ operacao, ...dados }) {
      travaAdquirida = true;
      return operacao({
        chave: GRUPO + '|' + PN_A + '|' + PN_B,
        idGrupo: dados.idGrupo,
        identidadesA: dados.identidadesA,
        identidadesB: dados.identidadesB,
      });
    },
  };
  const usuarioRepository = criarUsuarioRepository({
    ultimas: { [PN_A]: new Date(AGORA.getTime() - 19 * 60 * 1000) },
  });
  const service = criarService({
    familia,
    capacidadeService,
    usuarioRepository,
    now: () => {
      assert.equal(travaAdquirida, true);
      return new Date(AGORA.getTime() + 2 * 60 * 1000);
    },
    random: () => 0,
  });

  const resultado = await service.tentarNascimento({
    idGrupo: GRUPO,
    msg: { key: { participant: PN_A } },
    relacionamentos: new Map(),
  });

  assert.equal(resultado.status, 'nascido');
});
