'use strict';

const mongoose = require('mongoose');
const express = require('express');
const rateLimit = require('express-rate-limit');
const { ipKeyGenerator } = require('express-rate-limit');
const MinasRodada = require('../models/MinasRodada');
const {
  sortearMinas,
  validarQuantidadeMinas,
  calcularMultiplicador,
  calcularPremio,
} = require('../services/minas-engine');

const LIMITE_PARTIDA = 30 * 24 * 60 * 60 * 1000;

function chaveAtiva(idWhatsApp, idGrupo) {
  return String(idWhatsApp).toLowerCase() + '::' + String(idGrupo).toLowerCase();
}

function estadoPublico(partida) {
  if (!partida) return null;
  const encerrada = ['lost', 'cashed_out'].includes(partida.status);
  return {
    id: String(partida._id),
    requestId: partida.requestId,
    idGrupo: partida.idGrupo,
    aposta: partida.aposta,
    quantidadeMinas: partida.quantidadeMinas,
    casasAbertas: Array.isArray(partida.casasAbertas) ? partida.casasAbertas : [],
    ultimaCasa: partida.ultimaCasa ?? null,
    versao: partida.versao ?? 0,
    multiplicador: partida.multiplicador ?? 1,
    premioPotencial: partida.premioPotencial ?? 0,
    saldoAposAposta: partida.saldoAposAposta ?? null,
    saldoFinal: partida.saldoFinal ?? null,
    status: partida.status,
    minasReveladas: encerrada && Array.isArray(partida.minas) ? partida.minas : null,
    criadaEm: partida.createdAt || null,
  };
}

function ehConflitoTransacao(error) {
  return error?.code === 112
    || error?.codeName === 'WriteConflict'
    || /write conflict|transaction.*(unsupported|replica set)/i.test(String(error?.message || ''));
}

function criarRouterMinas({
  auth,
  idGrupoValido,
  parseInteiro,
  requestIdValido,
  encontrarCarteira,
  getCarteira,
  alterarGold,
}) {
  const router = express.Router();
  const limite = rateLimit({
    windowMs: 60 * 1000,
    max: 45,
    keyGenerator: req => req.user?.idWhatsApp || ipKeyGenerator(req.ip || '0.0.0.0'),
    handler: (req, res) => res.status(429).json({ error: 'Muitas ações no Minas Tico. Aguarde um minuto.' }),
    skip: req => !req.user,
  });

  function buscarPartidaDoUsuario(id, idWhatsApp) {
    if (!mongoose.isValidObjectId(id)) return null;
    return MinasRodada.findOne({ _id: id, idWhatsApp: String(idWhatsApp).toLowerCase() });
  }

  async function responderConflito(res, partida, mensagem = 'A rodada mudou em outra ação. O tabuleiro foi sincronizado.') {
    return res.status(409).json({ error: mensagem, partida: estadoPublico(partida) });
  }

  router.get('/ativa/:idGrupo', auth, limite, async (req, res) => {
    try {
      const idGrupo = decodeURIComponent(req.params.idGrupo || '');
      if (!idGrupoValido(idGrupo)) return res.status(400).json({ error: 'Grupo inválido.' });

      const idWhatsApp = String(req.user.idWhatsApp || '').toLowerCase();
      const chave = chaveAtiva(idWhatsApp, idGrupo);
      let partida = await MinasRodada.findOne({
        idWhatsApp,
        idGrupo,
        activeKey: chave,
        status: { $in: ['starting', 'active'] },
      }).select('+minas').lean();

      if (!partida) {
        partida = await MinasRodada.findOne({
          idWhatsApp,
          idGrupo,
          status: { $in: ['lost', 'cashed_out'] },
        }).sort({ updatedAt: -1 }).select('+minas').lean();
      }
      return res.json({ partida: estadoPublico(partida) });
    } catch (error) {
      console.error('[Minas] GET partida ativa:', error);
      return res.status(500).json({ error: 'Não foi possível carregar a partida.' });
    }
  });

  router.get('/rodada/:rodadaId', auth, limite, async (req, res) => {
    try {
      if (!mongoose.isValidObjectId(req.params.rodadaId)) {
        return res.status(400).json({ error: 'Identificador de partida inválido.' });
      }
      const partida = await buscarPartidaDoUsuario(req.params.rodadaId, req.user.idWhatsApp)
        .select('+minas').lean();
      if (!partida) return res.status(404).json({ error: 'Partida não encontrada.' });
      return res.json({ partida: estadoPublico(partida) });
    } catch (error) {
      console.error('[Minas] GET rodada:', error);
      return res.status(500).json({ error: 'Não foi possível consultar a partida.' });
    }
  });

  router.post('/iniciar', auth, limite, async (req, res) => {
    let partidaCriada = null;
    try {
      const idWhatsApp = String(req.user.idWhatsApp || '').toLowerCase();
      const { idGrupo, aposta, quantidadeMinas, requestId } = req.body || {};
      if (!idGrupoValido(idGrupo)) return res.status(400).json({ error: 'Grupo inválido.' });

      const valorAposta = parseInteiro(aposta);
      if (valorAposta === null || valorAposta < 10 || valorAposta > 100000) {
        return res.status(400).json({ error: 'A aposta deve ser um inteiro entre 10 e 100.000 Prata.' });
      }
      const minasCount = parseInteiro(quantidadeMinas);
      if (!validarQuantidadeMinas(minasCount)) {
        return res.status(400).json({ error: 'Escolha 3, 5, 8 ou 12 minas.' });
      }
      if (!requestIdValido(requestId)) return res.status(400).json({ error: 'Identificador da rodada inválido.' });

      const existente = await MinasRodada.findOne({ idWhatsApp, requestId: requestId.toLowerCase() })
        .select('+minas').lean();
      if (existente) {
        if (existente.idGrupo !== idGrupo || existente.aposta !== valorAposta
            || existente.quantidadeMinas !== minasCount) {
          return res.status(409).json({ error: 'Este identificador já pertence a outra aposta.' });
        }
        if (existente.status !== 'starting') return res.json({ partida: estadoPublico(existente) });
        partidaCriada = existente;
      } else {
        const chave = chaveAtiva(idWhatsApp, idGrupo);
        try {
          const [criada] = await MinasRodada.create([{
            idWhatsApp,
            idGrupo,
            requestId: requestId.toLowerCase(),
            activeKey: chave,
            aposta: valorAposta,
            quantidadeMinas: minasCount,
            minas: sortearMinas(minasCount),
            casasAbertas: [],
            status: 'starting',
            premioPotencial: valorAposta,
          }]);
          partidaCriada = criada.toObject();
        } catch (error) {
          if (error?.code !== 11000) throw error;
          const mesmaRequisicao = await MinasRodada.findOne({ idWhatsApp, requestId: requestId.toLowerCase() })
            .select('+minas').lean();
          if (mesmaRequisicao) {
            if (mesmaRequisicao.idGrupo !== idGrupo || mesmaRequisicao.aposta !== valorAposta
                || mesmaRequisicao.quantidadeMinas !== minasCount) {
              return res.status(409).json({ error: 'Este identificador já pertence a outra aposta.' });
            }
            if (mesmaRequisicao.status !== 'starting') {
              return res.json({ partida: estadoPublico(mesmaRequisicao) });
            }
            partidaCriada = mesmaRequisicao;
          } else {
            const ativa = await MinasRodada.findOne({
              activeKey: chave,
              status: { $in: ['starting', 'active'] },
            }).select('+minas').lean();
            return res.status(409).json({
              error: 'Você já tem uma partida em andamento neste grupo.',
              partida: estadoPublico(ativa),
            });
          }
        }
      }

      if (partidaCriada.status === 'active') {
        return res.json({ partida: estadoPublico(partidaCriada) });
      }
      if (partidaCriada.status !== 'starting') {
        return res.status(409).json({ error: 'Esta solicitação já foi encerrada.' });
      }

      let carteiraEncontrada = await encontrarCarteira(idWhatsApp, idGrupo);
      if (!carteiraEncontrada) {
        await MinasRodada.updateOne(
          { _id: partidaCriada._id, status: 'starting' },
          { $set: { status: 'rejected', activeKey: null, erro: 'Você não pertence a esse grupo.', expiresAt: new Date(Date.now() + LIMITE_PARTIDA) } },
        );
        return res.status(403).json({ error: 'Você não pertence a esse grupo.' });
      }

      const carteira = await getCarteira(carteiraEncontrada.idWhatsApp, idGrupo);
      const ownerJid = String(carteira?.idWhatsApp || carteiraEncontrada.idWhatsApp).toLowerCase();
      await MinasRodada.updateOne(
        { _id: partidaCriada._id, status: 'starting' },
        { $set: { ownerJid } },
      );

      const session = await mongoose.startSession();
      try {
        await session.withTransaction(async () => {
          const atual = await MinasRodada.findById(partidaCriada._id).session(session).select('+minas').lean();
          if (!atual) throw new Error('A partida não existe mais.');
          if (atual.status === 'active') {
            partidaCriada = atual;
            return;
          }
          if (atual.status !== 'starting') throw new Error('A partida não está disponível para iniciar.');

          const carteiraDebitada = await alterarGold(
            ownerJid,
            idGrupo,
            -valorAposta,
            'Minas Tico (aposta)',
            { session },
          );
          const ativada = await MinasRodada.findOneAndUpdate(
            { _id: partidaCriada._id, status: 'starting' },
            {
              $set: { status: 'active', ownerJid, saldoAposAposta: Number(carteiraDebitada.gold) || 0 },
              $inc: { versao: 1 },
            },
            { returnDocument: 'after', session },
          ).select('+minas').lean();
          if (!ativada) throw new Error('Não foi possível confirmar a abertura da rodada.');
          partidaCriada = ativada;
        });
      } catch (error) {
        const atual = await MinasRodada.findById(partidaCriada._id).select('+minas').lean();
        if (atual?.status === 'active') return res.json({ partida: estadoPublico(atual) });

        if (error instanceof RangeError) {
          await MinasRodada.updateOne(
            { _id: partidaCriada._id, status: 'starting' },
            { $set: { status: 'rejected', activeKey: null, erro: 'Saldo insuficiente.', expiresAt: new Date(Date.now() + LIMITE_PARTIDA) } },
          );
          return res.status(400).json({ error: 'Saldo insuficiente.', saldo: atual?.saldoAposAposta ?? null });
        }

        const transacaoNaoSuportada = error?.code === 20
          || /Transaction numbers are only allowed on a replica set member or mongos/i.test(String(error?.message || ''));
        if (transacaoNaoSuportada) {
          await MinasRodada.updateOne(
            { _id: partidaCriada._id, status: 'starting' },
            {
              $set: {
                status: 'rejected',
                activeKey: null,
                erro: 'MongoDB precisa suportar transações.',
                expiresAt: new Date(Date.now() + LIMITE_PARTIDA),
              },
            },
          );
          return res.status(503).json({
            error: 'O MongoDB do Tico precisa operar como replica set para garantir débitos e saques atômicos. Nenhum saldo foi alterado.',
            pendente: false,
          });
        }

        console.error('[Minas] Falha ao abrir transação:', error);
        return res.status(503).json({
          error: 'Não foi possível confirmar a aposta com segurança. A tentativa pode ser repetida com o mesmo identificador.',
          pendente: true,
        });
      } finally {
        await session.endSession();
      }

      return res.json({ partida: estadoPublico(partidaCriada) });
    } catch (error) {
      console.error('[Minas] POST iniciar:', error);
      return res.status(500).json({ error: 'Não foi possível iniciar a partida.' });
    }
  });

  router.post('/:rodadaId/abrir', auth, limite, async (req, res) => {
    try {
      const id = req.params.rodadaId;
      if (!mongoose.isValidObjectId(id)) return res.status(400).json({ error: 'Identificador de partida inválido.' });
      const indice = parseInteiro(req.body?.indice);
      const versao = parseInteiro(req.body?.versao);
      if (indice === null || indice < 0 || indice >= 25) return res.status(400).json({ error: 'Escolha uma casa entre 1 e 25.' });
      if (versao === null || versao < 1) return res.status(400).json({ error: 'Versão da partida inválida.' });

      const filtroDono = { _id: id, idWhatsApp: String(req.user.idWhatsApp || '').toLowerCase() };
      const partida = await MinasRodada.findOne(filtroDono).select('+minas').lean();
      if (!partida) return res.status(404).json({ error: 'Partida não encontrada.' });

      if (partida.casasAbertas?.includes(indice)) {
        return res.json({ partida: estadoPublico(partida) });
      }
      if (partida.status !== 'active') {
        if (partida.status === 'lost' || partida.status === 'cashed_out') {
          return res.status(409).json({ error: 'Esta partida já foi encerrada.', partida: estadoPublico(partida) });
        }
        return res.status(409).json({ error: 'A partida ainda está sendo preparada.', partida: estadoPublico(partida) });
      }
      if (Number(partida.versao) !== versao) return responderConflito(res, partida);

      const agora = new Date();
      let atualizada;
      if (partida.minas.includes(indice)) {
        atualizada = await MinasRodada.findOneAndUpdate(
          { ...filtroDono, status: 'active', versao, casasAbertas: { $ne: indice } },
          {
            $set: {
              status: 'lost',
              activeKey: null,
              ultimaCasa: indice,
              saldoFinal: partida.saldoAposAposta,
              premioPotencial: 0,
              expiresAt: new Date(agora.getTime() + LIMITE_PARTIDA),
            },
            $inc: { versao: 1 },
          },
          { returnDocument: 'after' },
        ).select('+minas').lean();
      } else {
        const abertas = [...(partida.casasAbertas || []), indice];
        const multiplicador = calcularMultiplicador(partida.quantidadeMinas, abertas.length);
        const premioPotencial = calcularPremio(partida.aposta, partida.quantidadeMinas, abertas.length);
        atualizada = await MinasRodada.findOneAndUpdate(
          { ...filtroDono, status: 'active', versao, casasAbertas: { $ne: indice } },
          {
            $addToSet: { casasAbertas: indice },
            $set: { ultimaCasa: indice, multiplicador, premioPotencial },
            $inc: { versao: 1 },
          },
          { returnDocument: 'after' },
        ).select('+minas').lean();
      }

      if (!atualizada) {
        const maisRecente = await MinasRodada.findOne(filtroDono).select('+minas').lean();
        if (maisRecente?.casasAbertas?.includes(indice) || maisRecente?.ultimaCasa === indice) {
          return res.json({ partida: estadoPublico(maisRecente) });
        }
        return responderConflito(res, maisRecente);
      }
      return res.json({ partida: estadoPublico(atualizada) });
    } catch (error) {
      console.error('[Minas] POST abrir:', error);
      return res.status(500).json({ error: 'Não foi possível abrir esta casa.' });
    }
  });

  router.post('/:rodadaId/sacar', auth, limite, async (req, res) => {
    try {
      const id = req.params.rodadaId;
      if (!mongoose.isValidObjectId(id)) return res.status(400).json({ error: 'Identificador de partida inválido.' });
      const versao = parseInteiro(req.body?.versao);
      if (versao === null || versao < 1) return res.status(400).json({ error: 'Versão da partida inválida.' });

      const filtroDono = { _id: id, idWhatsApp: String(req.user.idWhatsApp || '').toLowerCase() };
      let partida = await MinasRodada.findOne(filtroDono).select('+minas').lean();
      if (!partida) return res.status(404).json({ error: 'Partida não encontrada.' });
      if (partida.status === 'cashed_out') return res.json({ partida: estadoPublico(partida) });
      if (partida.status !== 'active') {
        return res.status(409).json({ error: 'Esta partida não pode mais ser sacada.', partida: estadoPublico(partida) });
      }
      if (!partida.casasAbertas?.length) return res.status(400).json({ error: 'Abra pelo menos uma casa segura antes de sacar.' });
      if (Number(partida.versao) !== versao) return responderConflito(res, partida);

      const session = await mongoose.startSession();
      let partidaFinal = null;
      let conflito = false;
      try {
        await session.withTransaction(async () => {
          const atual = await MinasRodada.findOne(filtroDono).session(session).select('+minas').lean();
          if (!atual || atual.status !== 'active' || Number(atual.versao) !== versao || !atual.casasAbertas?.length) {
            conflito = true;
            return;
          }

          const bloqueada = await MinasRodada.findOneAndUpdate(
            { ...filtroDono, status: 'active', versao },
            { $set: { status: 'paying' } },
            { returnDocument: 'after', session },
          ).select('+minas').lean();
          if (!bloqueada) {
            conflito = true;
            return;
          }

          const carteiraAtualizada = await alterarGold(
            bloqueada.ownerJid,
            bloqueada.idGrupo,
            bloqueada.premioPotencial,
            'Minas Tico (saque)',
            { session },
          );
          partidaFinal = await MinasRodada.findOneAndUpdate(
            { ...filtroDono, status: 'paying', versao },
            {
              $set: {
                status: 'cashed_out',
                activeKey: null,
                saldoFinal: Number(carteiraAtualizada.gold) || 0,
                expiresAt: new Date(Date.now() + LIMITE_PARTIDA),
              },
              $inc: { versao: 1 },
            },
            { returnDocument: 'after', session },
          ).select('+minas').lean();
          if (!partidaFinal) throw new Error('Não foi possível finalizar o saque.');
        });
      } finally {
        await session.endSession();
      }

      if (conflito || !partidaFinal) {
        partida = await MinasRodada.findOne(filtroDono).select('+minas').lean();
        if (partida?.status === 'cashed_out') return res.json({ partida: estadoPublico(partida) });
        return responderConflito(res, partida);
      }
      return res.json({ partida: estadoPublico(partidaFinal) });
    } catch (error) {
      console.error('[Minas] POST sacar:', error);
      return res.status(503).json({ error: 'O saque não foi confirmado. Atualize a partida antes de tentar novamente.' });
    }
  });

  return router;
}

module.exports = { criarRouterMinas, estadoPublico };
