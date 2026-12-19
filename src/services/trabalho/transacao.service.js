'use strict';

const mongoose = require('mongoose');

function ehTransacaoIndisponivel(erro) {
  return /replica set|standalone|Transaction numbers|does not support transactions|transactions are not supported/i
    .test(String(erro?.message || ''));
}

async function executarComTransacaoOuFallback(transacionar, fallback) {
  let session;
  try {
    session = await mongoose.startSession();
    let resultado;
    await session.withTransaction(async () => {
      resultado = await transacionar(session);
    });
    return resultado;
  } catch (erro) {
    if (!ehTransacaoIndisponivel(erro)) throw erro;
    return fallback();
  } finally {
    if (session) {
      try {
        await session.endSession();
      } catch (erro) {
        console.warn('[TicoCLT] Falha ao encerrar sessão:', erro?.message || erro);
      }
    }
  }
}

module.exports = { executarComTransacaoOuFallback };
