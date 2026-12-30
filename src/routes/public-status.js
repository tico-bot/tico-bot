'use strict';
const { Router } = require('express');
const { rateLimit } = require('express-rate-limit');

module.exports = function publicStatus({ getBotSock, getConnection }) {
  const router = Router();
  let snapshot;
  router.get('/', rateLimit({
    windowMs: 60000, limit: 20, standardHeaders: false, legacyHeaders: false,
    message: { whatsapp: 'unknown' },
  }), (req, res) => {
    if (!snapshot || Date.now() - snapshot.checkedAt >= 15000) {
      let whatsapp = 'unknown';
      try {
        const state = getConnection?.();
        const socket = getBotSock();
        if (state === 'connected' && socket?.ws?.isOpen === true && socket.user) whatsapp = 'operational';
        else if (['connecting','number_mismatch','stopping'].includes(state) || socket?.ws?.isOpen === false) whatsapp = 'unavailable';
      } catch { /* Unverified connection */ }
      snapshot = { whatsapp, checkedAt: Date.now() };
    }
    res.set('Cache-Control','public, max-age=10').json(snapshot);
  });
  return router;
};
