'use strict';

const crypto = require('node:crypto');
const express = require('express');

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
    return res.json({ online: Boolean(sock && typeof sock.sendMessage === 'function') });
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
      await sock.groupParticipantsUpdate(groupJid, [participantJid], 'remove');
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

  return router;
}

module.exports = { createInternalBotRouter, verifySignature };
