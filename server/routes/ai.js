const express = require('express');
const router = express.Router();
const { authenticateToken } = require('../middleware/auth');

// Security (C-2/M-8): AI chat is authenticated, per-user rate-limited
// (in-memory window: 20 requests / 10 minutes per user) and
// message-length capped at 2000 characters. The Gemini key is sent in the
// `x-goog-api-key` header, never in the URL query string (a key in a URL
// lands in logs and proxies).
const MESSAGE_MAX = 2000;
const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_MAX = 20;
const recentCalls = new Map(); // userId -> [timestamps]

function checkRateLimit(userId) {
  const now = Date.now();
  const calls = (recentCalls.get(userId) || []).filter(t => now - t < RATE_WINDOW_MS);
  if (calls.length >= RATE_MAX) return false;
  calls.push(now);
  recentCalls.set(userId, calls);
  return true;
}

router.post('/chat', authenticateToken, async (req, res) => {
  try {
    const { message } = req.body;
    if (!message || typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({ error: 'Message required' });
    }
    if (message.length > MESSAGE_MAX) {
      return res.status(400).json({ error: `Message too long (max ${MESSAGE_MAX} characters).` });
    }
    if (!checkRateLimit(req.user.id)) {
      return res.status(429).json({ error: 'Too many AI requests. Please wait a few minutes and try again.' });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(503).json({ error: 'AI service not configured' });
    }

    const response = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({
          contents: [{
            parts: [{ text: message.slice(0, MESSAGE_MAX) }]
          }],
          systemInstruction: {
            parts: [{ text: "You are a friendly and helpful customer support agent for 'FriendsBD', a social gaming platform for users in Bangladesh. You help with cricket tournaments, points, rewards, and technical issues. Be concise and polite." }]
          }
        })
      }
    );

    const data = await response.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || "I'm sorry, I couldn't process that. Please try again.";
    res.json({ text });
  } catch (err) {
    res.status(500).json({ error: 'AI service error' });
  }
});

module.exports = router;
