'use strict';

const {
  REGRAS_FAMILIA,
  NOMES_MENINO,
  NOMES_MENINA,
  PERSONALIDADES,
} = require('./config');
const { criarAtributosIniciais } = require('./estado-filho');
const capacidadePadrao = require('./capacidade.service');
const { criarFilhoRepository } = require('../../repositories/familia/filho.repository');
const {
  criarUsuarioFamiliaRepository,
} = require('../../repositories/familia/usuario.repository');
const identidadePadrao = require('./identidade');

function criarErro(codigo, mensagem) {
  const erro = new Error(mensagem);
  erro.code = codigo;
  return erro;
}

function dataValida(valor, nome) {
  const data = valor instanceof Date ? new Date(valor.getTime()) : new Date(valor);
  if (!Number.isFinite(data.getTime())) {
    throw new TypeError(nome + ' precisa ser uma data válida.');
  }
  return data;
}

function obterValorAleatorio(random) {
  const valor = Number(random());
  if (!Number.isFinite(valor) || valor < 0 || valor >= 1) {
    throw new RangeError('O gerador aleatório precisa devolver um valor entre 0 e 1.');
  }
  return valor;
}

function sortearIndice(random, tamanho) {
  if (!Number.isInteger(tamanho) || tamanho <= 0) {
    throw new TypeError('A lista de sorteio precisa conter elementos.');
  }
  return Math.floor(obterValorAleatorio(random) * tamanho);
}

function criarNascimentoService(dependencias = {}) {
  const familiaService = dependencias.familiaService;
  const capacidadeService = dependencias.capacidadeService || capacidadePadrao;
  const filhoRepository = dependencias.filhoRepository || criarFilhoRepository();
  const usuarioRepository = dependencias.usuarioRepository || criarUsuarioFamiliaRepository();
  const identidade = dependencias.identidade || identidadePadrao;
  const now = dependencias.now || (() => new Date());
  const random = dependencias.random || Math.random;
  const modoRepublicaAtivo = dependencias.modoRepublicaAtivo;
  const registrarLicencasNascimento = dependencias.registrarLicencasNascimento;

  if (!familiaService || typeof familiaService.resolverCasalAtual !== 'function') {
    throw new TypeError('NascimentoService precisa do FamiliaService.');
  }
  if (!capacidadeService || typeof capacidadeService.executarComNucleo !== 'function') {
    throw new TypeError('NascimentoService precisa do serviço de capacidade familiar.');
  }
  if (!filhoRepository ||
      typeof filhoRepository.contarPorCasal !== 'function' ||
      typeof filhoRepository.criar !== 'function') {
    throw new TypeError('NascimentoService precisa de um FilhoRepository válido.');
  }
  if (!usuarioRepository ||
      typeof usuarioRepository.obterUltimaTentativaFilho !== 'function' ||
      typeof usuarioRepository.reservarCooldownTentativaFilho !== 'function') {
    throw new TypeError('NascimentoService precisa de um UsuarioFamiliaRepository válido.');
  }
  if (!identidade ||
      typeof identidade.identidadesSeSobrepoem !== 'function') {
    throw new TypeError('NascimentoService precisa do adapter Tico Identity.');
  }

  function identificarResponsavel(casalAtual, identidadesParticipante) {
    const participanteEhA = identidade.identidadesSeSobrepoem(
      identidadesParticipante,
      casalAtual.identidadesA
    );
    const participanteEhB = identidade.identidadesSeSobrepoem(
      identidadesParticipante,
      casalAtual.identidadesB
    );

    if (participanteEhA === participanteEhB) return null;

    const idUsuario = participanteEhA ? casalAtual.jidA : casalAtual.jidB;
    const idParceiro = participanteEhA ? casalAtual.jidB : casalAtual.jidA;
    if (!idUsuario || !idParceiro) return null;

    return { idUsuario, idParceiro };
  }

  async function processarEfeitoLicenca({ idGrupo, idUsuario, idParceiro, filho }) {
    if (typeof modoRepublicaAtivo !== 'function' ||
        typeof registrarLicencasNascimento !== 'function') {
      return {
        verificado: false,
        licencas: [],
        erro: null,
      };
    }

    try {
      const ativo = await modoRepublicaAtivo(idGrupo);
      if (!ativo) {
        return { verificado: true, licencas: [], erro: null };
      }

      const licencas = await registrarLicencasNascimento(
        idGrupo,
        idUsuario,
        idParceiro,
        filho
      );
      return {
        verificado: true,
        licencas: Array.isArray(licencas) ? licencas : [],
        erro: null,
      };
    } catch (erro) {
      // O documento Filho já foi persistido. A falha deste efeito não desfaz
      // o nascimento nem altera o resultado principal da operação.
      return {
        verificado: true,
        licencas: [],
        erro: {
          code: erro?.code || 'LICENCA_PARENTAL_FALHOU',
          message: String(erro?.message || erro).slice(0, 300),
        },
      };
    }
  }

  async function tentarNascimento({
    idGrupo,
    msg,
    relacionamentos,
  } = {}) {
    if (typeof idGrupo !== 'string' || !idGrupo.endsWith('@g.us')) {
      throw criarErro('GRUPO_INVALIDO', 'O nascimento precisa ser solicitado dentro de um grupo.');
    }

    const contexto = await familiaService.resolverCasalAtual({
      idGrupo,
      msg,
      relacionamentos,
    });
    if (!contexto?.casalAtual) {
      return { status: 'relacionamento_necessario' };
    }

    const responsavel = identificarResponsavel(
      contexto.casalAtual,
      contexto.identidadesParticipante || []
    );
    if (!responsavel) {
      return { status: 'participante_nao_autorizado' };
    }

    const { idUsuario, idParceiro } = responsavel;
    const casalAtual = contexto.casalAtual;

    const resultado = await capacidadeService.executarComNucleo({
      idGrupo,
      identidadesA: casalAtual.identidadesA,
      identidadesB: casalAtual.identidadesB,
      operacao: async nucleo => {
        // O relógio é lido depois de adquirir a trava. Uma operação enfileirada
        // não deve calcular cooldown com o horário antigo da chegada da mensagem.
        const agora = dataValida(now(), 'now');
        const ultimaTentativa = await usuarioRepository.obterUltimaTentativaFilho({
          idUsuario,
        });
        if (ultimaTentativa) {
          const ultimaData = dataValida(ultimaTentativa, 'ultimaTentativaFilho');
          const restanteMs = REGRAS_FAMILIA.COOLDOWN_TENTATIVA_MS -
            (agora.getTime() - ultimaData.getTime());
          if (restanteMs > 0) {
            return {
              status: 'cooldown',
              restanteMs,
              ultimaTentativa,
            };
          }
        }

        const totalFilhos = await filhoRepository.contarPorCasal({
          idGrupo,
          identidadesA: nucleo.identidadesA,
          identidadesB: nucleo.identidadesB,
        });
        if (totalFilhos >= REGRAS_FAMILIA.MAX_FILHOS_POR_CASAL) {
          return {
            status: 'limite_atingido',
            totalFilhos,
            maximo: REGRAS_FAMILIA.MAX_FILHOS_POR_CASAL,
          };
        }

        const reserva = await usuarioRepository.reservarCooldownTentativaFilho({
          idUsuario,
          agora,
          cooldownMs: REGRAS_FAMILIA.COOLDOWN_TENTATIVA_MS,
        });
        if (!reserva?.reservado) {
          const ultimaData = reserva?.ultimaTentativaFilho
            ? dataValida(reserva.ultimaTentativaFilho, 'ultimaTentativaFilho')
            : null;
          const restanteMs = ultimaData
            ? REGRAS_FAMILIA.COOLDOWN_TENTATIVA_MS -
              (agora.getTime() - ultimaData.getTime())
            : 0;
          if (restanteMs > 0) {
            return {
              status: 'cooldown',
              restanteMs,
              ultimaTentativa: ultimaData,
            };
          }
          return {
            status: 'reserva_indisponivel',
          };
        }

        const chance = obterValorAleatorio(random);

        if (chance > REGRAS_FAMILIA.CHANCE_NASCIMENTO) {
          return {
            status: 'tentativa_sem_sucesso',
            variacaoMensagem: sortearIndice(random, 3),
            cooldownReservado: true,
          };
        }

        const sexo = obterValorAleatorio(random) < 0.5 ? 'menino' : 'menina';
        const nomes = sexo === 'menino' ? NOMES_MENINO : NOMES_MENINA;
        const nome = nomes[sortearIndice(random, nomes.length)];
        const personalidade = PERSONALIDADES[sortearIndice(random, PERSONALIDADES.length)];
        const atributos = criarAtributosIniciais();

        const filho = await filhoRepository.criar({
          jidA: idUsuario,
          jidB: idParceiro,
          idGrupo,
          nome,
          sexo,
          personalidade,
          ...atributos,
          doente: false,
          guardaAtual: null,
          ultimaTroca: agora,
          ultimaAtualizacaoAtributos: agora,
          nascidoEm: agora,
        });

        return {
          status: 'nascido',
          filho,
          cooldownReservado: true,
          nucleo: nucleo.chave,
        };
      },
    });

    if (resultado?.status !== 'nascido') return resultado;

    // A trava só cobre a reserva de capacidade e a criação principal. Efeitos
    // externos são posteriores e não bloqueiam novas operações do mesmo núcleo.
    const efeitoLicenca = await processarEfeitoLicenca({
      idGrupo,
      idUsuario,
      idParceiro,
      filho: resultado.filho,
    });

    return {
      ...resultado,
      licencas: efeitoLicenca.licencas,
      licencasVerificadas: efeitoLicenca.verificado,
      erroEfeitoSecundario: efeitoLicenca.erro,
    };
  }

  return Object.freeze({
    tentarNascimento,
  });
}

module.exports = {
  criarErro,
  criarNascimentoService,
};
