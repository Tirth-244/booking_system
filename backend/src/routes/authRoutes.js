const express = require('express');
const authService = require('../services/authService');
const { requireAuth } = require('../middleware/authMiddleware');
const { registerBody, loginBody } = require('../middleware/validate');

module.exports = function authRoutes(writeLimiter) {
  const router = express.Router();

  router.post('/register', writeLimiter, registerBody, async (req, res) => {
    res.status(201).json({ success: true, data: await authService.register(req.body) });
  });

  router.post('/login', writeLimiter, loginBody, async (req, res) => {
    res.json({ success: true, data: await authService.login(req.body) });
  });

  router.get('/me', requireAuth, async (req, res) => {
    res.json({ success: true, data: await authService.getMe(req.userId) });
  });

  return router;
};
