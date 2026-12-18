'use strict';

const UsuarioPadrao = require('../../models/Usuario');
const { normalizarJidUsuario } = require('../../utils/identity');

function criarUsuarioFamiliaRepository({ Usuario = UsuarioPadrao } = {}) {
  if (!Usuario ||
      typeof Usuario.findOne !== 'function' ||
      typeof Usuario.findOneAndUpdate !== 'function') {
    throw new TypeError('UsuarioFamiliaRepository precisa de um model Usuario válido.');
  }

  async function obterUltimaTentativaFilho({ idUsuario } = {}) {
    const id = normalizarJidUsuario(idUsuario);
    if (!id) return null;

    const usuario = await Usuario.findOne({ idWhatsApp: id })
      .select('ultimaTentativaFilho')
      .lean();
    return usuario?.ultimaTentativaFilho || null;
  }

  async function reservarCooldownTentativaFilho({
    idUsuario,
    agora = new Date(),
    cooldownMs,
  } = {}) {
    const id = normalizarJidUsuario(idUsuario);
    const instante = agora instanceof Date ? new Date(agora.getTime()) : new Date(agora);
    const duracao = Number(cooldownMs);

    if (!id) throw new TypeError('A reserva do cooldown exige um idUsuario válido.');
    if (!Number.isFinite(instante.getTime())) {
      throw new TypeError('A reserva do cooldown exige uma data válida.');
    }
    if (!Number.isFinite(duracao) || duracao <= 0) {
      throw new TypeError('A duração do cooldown precisa ser positiva.');
    }

    const inicioCooldown = new Date(instante.getTime() - duracao);
    const atualizado = await Usuario.findOneAndUpdate(
      {
        idWhatsApp: id,
        $or: [
          { ultimaTentativaFilho: null },
          { ultimaTentativaFilho: { $lte: inicioCooldown } },
        ],
      },
      { $set: { ultimaTentativaFilho: instante } },
      { returnDocument: 'after' }
    ).lean();

    if (atualizado) {
      return {
        reservado: true,
        ultimaTentativaFilho: atualizado.ultimaTentativaFilho || instante,
      };
    }

    return {
      reservado: false,
      ultimaTentativaFilho: await obterUltimaTentativaFilho({ idUsuario: id }),
    };
  }

  return Object.freeze({
    obterUltimaTentativaFilho,
    reservarCooldownTentativaFilho,
  });
}

module.exports = {
  criarUsuarioFamiliaRepository,
};
