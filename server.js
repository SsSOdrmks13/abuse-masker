'use strict';

const path = require('path');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const { Trie } = require('./trie');
const { loadWordList } = require('./wordlistLoader');

const PORT = process.env.PORT || 3000;
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || 'dev-only-token-change-me';

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }, // tighten this in production
});

// The one piece of shared state the whole system revolves around:
// an in-memory Trie. Swapping `currentTrie` to a freshly-built Trie is a
// single reference assignment, so a reload never blocks or corrupts a
// message that's mid-flight (Node is single-threaded per event loop tick).
let currentTrie = new Trie();

async function buildTrieFromSource() {
  const words = await loadWordList();
  const trie = new Trie();
  trie.insertAll(words);
  return trie;
}

async function bootstrap() {
  currentTrie = await buildTrieFromSource();
  console.log(`[boot] loaded ${currentTrie.wordCount} abuse words into the trie`);
}

// ---- Realtime chat -------------------------------------------------------

io.on('connection', (socket) => {
  const username = socket.handshake.query.username || `guest-${socket.id.slice(0, 5)}`;
  console.log(`[socket] ${username} connected`);

  socket.on('chat message', (raw) => {
    const text = typeof raw === 'string' ? raw : String(raw ?? '');
    if (!text.trim()) return;

    // This is the whole "abuse masker" on the hot path: one in-memory
    // trie scan, no HTTP call, no DB round trip.
    const masked = currentTrie.scanAndMask(text);

    io.emit('chat message', {
      username,
      text: masked,
      wasFiltered: masked !== text,
      ts: Date.now(),
    });
  });

  socket.on('disconnect', () => {
    console.log(`[socket] ${username} disconnected`);
  });
});

// ---- Admin: update the dictionary without redeploying --------------------
//
// Real flow: an internal admin UI edits the word list and PUTs the updated
// file to S3, then calls this endpoint (or the server polls S3 on an
// interval) so the running process picks up the change immediately.

function requireAdmin(req, res, next) {
  const token = req.headers['x-admin-token'];
  if (token !== ADMIN_TOKEN) {
    return res.status(401).json({ error: 'unauthorized' });
  }
  next();
}

app.post('/admin/reload-wordlist', requireAdmin, async (req, res) => {
  try {
    const trie = await buildTrieFromSource();
    currentTrie = trie; // atomic swap
    res.json({ ok: true, wordCount: trie.wordCount });
  } catch (err) {
    console.error('[admin] reload failed', err);
    res.status(500).json({ error: 'reload failed' });
  }
});

app.get('/admin/status', requireAdmin, (req, res) => {
  res.json({ wordCount: currentTrie.wordCount });
});

// ---- Go ------------------------------------------------------------------

bootstrap()
  .then(() => {
    server.listen(PORT, () => {
      console.log(`[boot] listening on http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error('[boot] failed to load word list, exiting', err);
    process.exit(1);
  });
