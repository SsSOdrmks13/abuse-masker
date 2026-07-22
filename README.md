# Real-Time Chat Abuse Masker

A live-stream chat abuse masker that runs **inside** the chat server — no
separate microservice, no per-message network call. Matches the design
you outlined:

```
S3 (abuse-words.txt) ──(boot / admin reload)──▶ In-memory Trie
                                                        │
Browser ──WebSocket──▶ Socket.IO server ──scanAndMask()─┤
                                                        │
Browser ◀──broadcast (masked message)───────────────────┘
```

## Why this shape (recap of the reasoning)

- **No masking microservice.** An HTTP call per chat message means a TCP
  handshake / TLS negotiation / round trip for every single line typed in
  chat. At live-stream volume that's a lot of avoidable latency and a lot
  of avoidable infrastructure (another service to deploy, monitor, scale,
  and keep available). A local, in-process check is microseconds.
- **Trie instead of tokenize + set lookup.** Splitting a message into
  tokens and hashing each one against a Set works, but it does extra
  allocation and doesn't catch abuse hidden inside a larger token
  (`"u are a jerk!!"`). Walking the message once character-by-character
  while advancing pointers through the Trie catches matches anywhere in
  the string in a single pass.
- **S3 as the source of truth, memory as the hot path.** The word list
  changes rarely (an internal team updates it); chat messages arrive
  constantly. So the expensive part (fetching/parsing the list) happens
  once at boot and again only when an admin explicitly triggers a reload
  — never in the request path of a message.

## Files

| File | Responsibility |
|---|---|
| `trie.js` | The Trie itself + the single-pass `scanAndMask` algorithm |
| `wordlistLoader.js` | Fetches the raw word list from S3 (or a local file in dev) and parses it |
| `server.js` | Express + Socket.IO server; wires sockets to the Trie; admin reload endpoint |
| `public/index.html` | Minimal browser chat client to see it work |
| `data/abuse-words.txt` | Local fallback word list (stand-in for the S3 object) |
| `test-trie.js` | Standalone sanity check of the masking algorithm (no server needed) |

## Running it locally (no AWS needed)

```bash
npm install
npm run test:trie   # sanity-check the algorithm on its own
npm start            # http://localhost:3000
```

Open `http://localhost:3000` in two browser tabs and chat between them —
try typing one of the words in `data/abuse-words.txt` to see it get
masked before it's broadcast.

## Wiring it to real S3

Set these environment variables and it switches from the local fallback
file to a real `GetObject` call:

```bash
export WORDLIST_SOURCE=s3
export S3_BUCKET=my-abuse-words-bucket
export S3_KEY=abuse-words.txt      # optional, this is the default
npm install @aws-sdk/client-s3
npm start
```

AWS credentials/region come from the standard SDK resolution chain
(environment variables, instance role on EC2, `~/.aws/config`, etc.) — the
server doesn't handle any of that itself, which is the right call on an
EC2 instance since it'll just pick up the attached IAM role.

## The admin reload flow

Instead of restarting the server every time the word list changes:

```bash
curl -X POST http://localhost:3000/admin/reload-wordlist \
  -H "x-admin-token: dev-only-token-change-me"
```

This re-fetches the file from S3, builds a brand-new Trie, and swaps it
in with a single reference assignment — in-flight message processing is
never blocked or left half-updated. Set a real `ADMIN_TOKEN` env var in
production instead of the placeholder default.

## Scaling beyond one server

This whole design deliberately assumes a single server, matching the
"one EC2 instance running Socket.IO" scope you described. If you ever
outgrow that:

- **Multiple chat servers behind a load balancer** need a Socket.IO
  adapter (e.g. `@socket.io/redis-adapter`) so a message from a client on
  server A reaches a client connected to server B. The masking logic
  itself doesn't change — each server still keeps its own in-memory
  Trie and masks locally; only the broadcast fan-out needs Redis pub/sub.
- **Word-list reloads across many servers** would need each instance to
  poll S3 on an interval (or subscribe to an S3 event via SNS/SQS)
  instead of relying on a single admin POST hitting only one instance.

Both are intentionally left out here since they'd be solving a problem
you don't have yet at one-server scale — the same "don't over-engineer"
principle applied one level up.

## Possible refinements (left out to keep this a single clean pass)

- **Whole-word boundaries.** Right now `scanAndMask` matches abuse as a
  substring anywhere (so `"assassin"` would trip on `"ass"` if that were
  in the dictionary). Adding a check that the character before/after a
  match is a non-letter is a small addition to `trie.js` if you want
  stricter matching.
- **Leetspeak / unicode lookalikes** (`b4dw0rd`, homoglyphs) aren't
  normalized before the scan — you'd add a normalization pass before
  `scanAndMask` if that matters for your community.
