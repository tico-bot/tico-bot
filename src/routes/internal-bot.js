'use strict';
const { avaliarResultadoRemocao } = require('../handlers/grupo/moderacao/resultados');

const crypto = require('node:crypto');
const express = require('express');
const billingPanel = require('../handlers/financeiro/painel-admin');
const { adminEconomy, adminEconomyResponse } = require('../services/tico-admin-economy');
const { handlePanelAdminAction } = require('../handlers/financeiro/cobranca');
const { formatarSaidaTico } = require('../services/tico-messages/socket');
const { decodeBroadcastImage } = require('../utils/broadcast-image');

const MAX_NONCES = 5000;
const NONCE_TTL_MS = 2 * 60 * 1000;
const nonceStore = new Map();

function digest(value) {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function safeEqualHex(received, expected) {
  if (typeof received !== 'string' || !/^[a-f0-9]{64}$/i.test(received)) return false;
  const left = Buffer.from(received, 'hex');
  const right = Buffer.from(expected, 'hex');
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function validGroupJid(value) {
  return typeof value === 'string' && value.length <= 100 &&
    /^\d{5,30}(?::\d{1,5})?@g\.us$/i.test(value);
}

function validParticipantJid(value) {
  return typeof value === 'string' && value.length <= 100 &&
    /^\d{5,30}(?::\d{1,5})?@(s\.whatsapp\.net|lid)$/i.test(value);
}

function verifySignature(req, res, next) {
  const secret = process.env.BOT_BRIDGE_SECRET;
  if (typeof secret !== 'string' || secret.length < 32) {
    return res.status(503).json({ error: 'Integração interna não configurada.' });
  }

  const timestamp = req.get('X-Tico-Timestamp') || '';
  const nonce = req.get('X-Tico-Nonce') || '';
  const signature = req.get('X-Tico-Signature') || '';
  if (!/^\d{13}$/.test(timestamp) || !/^[A-Za-z0-9_-]{20,100}$/.test(nonce)) {
    return res.status(401).json({ error: 'Assinatura interna ausente ou inválida.' });
  }

  const time = Number(timestamp);
  if (!Number.isSafeInteger(time) || Math.abs(Date.now() - time) > 60 * 1000) {
    return res.status(401).json({ error: 'Assinatura interna expirada.' });
  }

  const body = JSON.stringify(req.body || {});
  const requestPath = String(req.originalUrl || '').split('?')[0];
  const canonical = [timestamp, nonce, req.method, requestPath, digest(body)].join('\n');
  const expected = crypto.createHmac('sha256', secret).update(canonical, 'utf8').digest('hex');
  if (!safeEqualHex(signature, expected)) {
    return res.status(401).json({ error: 'Assinatura interna inválida.' });
  }

  const now = Date.now();
  for (const [key, expiresAt] of nonceStore) {
    if (expiresAt <= now) nonceStore.delete(key);
  }
  if (nonceStore.has(nonce)) {
    return res.status(401).json({ error: 'Requisição interna repetida.' });
  }
  if (nonceStore.size >= MAX_NONCES) {
    return res.status(503).json({ error: 'Proteção contra repetição temporariamente ocupada.' });
  }
  nonceStore.set(nonce, now + NONCE_TTL_MS);
  return next();
}

function createInternalBotRouter({
  getBotSock,
  synchronizeGroups,
  invalidateGroupConfigCache,
  setWelcome,
} = {}) {
  const router = express.Router();
  router.use(verifySignature);

  router.post('/status', (req, res) => {
    const sock = typeof getBotSock === 'function' ? getBotSock() : null;
    return res.json({ online: Boolean(sock && typeof sock.sendMessage === 'function'), imageBroadcast: true });
  });

  router.post('/preview-message', (req, res) => {
    const text = req.body?.text;
    if (typeof text !== 'string' || !text.trim() || text.length > 4000) {
      return res.status(400).json({ error: 'Mensagem inválida.' });
    }
    try {
      return res.json({ preview: formatarSaidaTico(text) });
    } catch {
      return res.status(500).json({ error: 'Não foi possível formatar a pré-visualização.' });
    }
  });

  router.post('/send-message', async (req, res) => {
    const jid = req.body?.jid;
    const text = req.body?.text;
    if (!validGroupJid(jid) && !validParticipantJid(jid)) {
      return res.status(400).json({ error: 'Destino WhatsApp inválido.' });
    }
    if (typeof text !== 'string' || !text.trim() || text.length > 4000) {
      return res.status(400).json({ error: 'Mensagem inválida.' });
    }
    const sock = typeof getBotSock === 'function' ? getBotSock() : null;
    if (!sock || typeof sock.sendMessage !== 'function') {
      return res.status(503).json({ error: 'Bot não conectado.' });
    }
    try {
      await sock.sendMessage(jid, { text });
      return res.json({ ok: true });
    } catch {
      return res.status(502).json({ error: 'Não foi possível enviar a mensagem.' });
    }
  });

  // A separate endpoint fails closed on older bot versions; no text-only fallback.
  router.post('/send-image-message', async (req, res) => {
    const { jid, text, imageBase64 } = req.body || {};
    if (!validGroupJid(jid)) return res.status(400).json({ error: 'Destino WhatsApp inválido.' });
    if (typeof text !== 'string' || !text.trim() || text.length > 4000) {
      return res.status(400).json({ error: 'Mensagem inválida.' });
    }
    const sock = typeof getBotSock === 'function' ? getBotSock() : null;
    if (!sock || typeof sock.sendMessage !== 'function') {
      return res.status(503).json({ error: 'Bot não conectado.' });
    }
    let image;
    try {
      image = await decodeBroadcastImage(imageBase64);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    try {
      // The decorated socket applies the centralized formatter to caption as well as text.
      await sock.sendMessage(jid, { image, caption: text, mimetype: 'image/jpeg' });
      return res.json({ ok: true });
    } catch {
      return res.status(502).json({ error: 'Não foi possível enviar o comunicado com imagem.' });
    }
  });

  router.post('/remove-member', async (req, res) => {
    const groupJid = req.body?.groupJid;
    const participantJid = req.body?.participantJid;
    if (!validGroupJid(groupJid) || !validParticipantJid(participantJid)) {
      return res.status(400).json({ error: 'Grupo ou participante inválido.' });
    }
    const sock = typeof getBotSock === 'function' ? getBotSock() : null;
    if (!sock || typeof sock.groupParticipantsUpdate !== 'function') {
      return res.status(503).json({ error: 'Bot não conectado.' });
    }
    try {
      const response = await sock.groupParticipantsUpdate(groupJid, [participantJid], 'remove');
      if (!avaliarResultadoRemocao(response, [participantJid])[0]?.ok) {
        return res.status(502).json({ error: 'O WhatsApp não confirmou a remoção.' });
      }
      return res.json({ ok: true });
    } catch {
      return res.status(502).json({ error: 'Não foi possível remover o participante.' });
    }
  });

  router.post('/sync-groups', async (req, res) => {
    const sock = typeof getBotSock === 'function' ? getBotSock() : null;
    if (!sock || typeof synchronizeGroups !== 'function') {
      return res.status(503).json({ error: 'Sincronização indisponível.' });
    }
    try {
      await synchronizeGroups(sock);
      return res.json({ ok: true });
    } catch {
      return res.status(502).json({ error: 'Falha na sincronização de grupos.' });
    }
  });

  router.post('/invalidate-group-config', async (req, res) => {
    const jid = req.body?.jid;
    if (!validGroupJid(jid) || typeof invalidateGroupConfigCache !== 'function') {
      return res.status(400).json({ error: 'Grupo inválido ou operação indisponível.' });
    }
    try {
      await invalidateGroupConfigCache(jid);
      return res.json({ ok: true });
    } catch {
      return res.status(502).json({ error: 'Não foi possível atualizar o cache do bot.' });
    }
  });

  router.post('/set-welcome', async (req, res) => {
    const jid = req.body?.jid;
    const text = req.body?.text;
    if (!validGroupJid(jid) || typeof text !== 'string' || text.length > 5000 ||
        typeof setWelcome !== 'function') {
      return res.status(400).json({ error: 'Configuração de boas-vindas inválida.' });
    }
    try {
      await setWelcome(jid, text);
      return res.json({ ok: true });
    } catch {
      return res.status(502).json({ error: 'Não foi possível atualizar as boas-vindas.' });
    }
  });

  // HMAC autentica a ponte; o servico revalida o administrador antes de alterar saldos.
  router.post('/economy/correction', async (req, res) => {
    try {
      return res.json(await adminEconomy.execute(req.body?.actorId, req.body?.action, req.body?.payload));
    } catch (error) {
      return adminEconomyResponse(res, error);
    }
  });

  // A ponte HMAC recebe apenas a identidade autenticada pelo site, nunca grupos arbitrários.
  router.post('/creatures/pilot-metrics',async(req,res)=>{
    try{return res.json(await require('../utils/games/tico-creatures/telemetria').collectPilotMetrics());}
    catch{return res.status(503).json({error:'Indicadores operacionais indisponíveis.'});}
  });
  router.post('/creatures/profile', async(req,res)=>{
    const actor=req.body?.actorId;
    if(!validParticipantJid(actor))return res.status(400).json({error:'Identidade inválida.'});
    if(require('../config/tico-creatures/legado').petsLegadoAtivo())return res.json({creaturesMode:false,creatureCompanion:null});
    try{
      const identity=await require('../services/tico-user-identity-context').resolveVerifiedUserContext(actor,{strict:true});
      const groups=await require('../models/CarteiraGrupo').distinct('idGrupo',{idWhatsApp:{$in:identity.aliases}});
      const companion=await require('../utils/games/tico-creatures/perfil').consultarCompanheiroPerfil(identity.id,groups);
      return res.json({creaturesMode:true,creatureCompanion:companion});
    }catch(error){return res.status(503).json({error:'Companheiro indisponível.'});}
  });

  router.post('/billing/overview', async (req, res) => {
    try {
      return res.json(await billingPanel.getOverview());
    } catch (error) {
      console.error('[InternalBot] Falha ao consultar resumo de cobrança:', error?.message || error);
      return res.status(503).json({ error: 'Não foi possível consultar o resumo de cobrança.' });
    }
  });

  router.post('/billing/payments', async (req, res) => {
    try {
      return res.json(await billingPanel.listPayments(req.body || {}));
    } catch (error) {
      console.error('[InternalBot] Falha ao listar pagamentos:', error?.message || error);
      return res.status(503).json({ error: 'Não foi possível listar os pagamentos.' });
    }
  });

  router.post('/billing/subscriptions', async (req, res) => {
    try {
      return res.json(await billingPanel.listSubscriptions(req.body || {}));
    } catch (error) {
      console.error('[InternalBot] Falha ao listar mensalidades:', error?.message || error);
      return res.status(503).json({ error: 'Não foi possível listar as mensalidades.' });
    }
  });

  router.post('/billing/payment-action', async (req, res) => {
    const requestId = String(req.body?.requestId || '').trim().toUpperCase();
    const action = String(req.body?.action || '').trim();
    if (!/^TK-[A-Z0-9]{8}$/.test(requestId) || !['approve', 'reject', 'resume'].includes(action)) {
      return res.status(400).json({ error: 'Código ou ação de pagamento inválida.' });
    }

    const sock = typeof getBotSock === 'function' ? getBotSock() : null;
    if (!sock || typeof sock.sendMessage !== 'function') {
      return res.status(503).json({ error: 'O Tico está offline; a operação não foi executada.' });
    }

    try {
      const result = await handlePanelAdminAction(sock, action, requestId);
      return res.json(result);
    } catch (error) {
      const conflict = /aguardando conferência|já ter sido analisado|estado actual/i.test(error?.message || '');
      return res.status(conflict ? 409 : 422).json({
        error: error?.message || 'Não foi possível concluir a operação de cobrança.',
      });
    }
  });

  return router;
}

module.exports = { createInternalBotRouter, verifySignature };
