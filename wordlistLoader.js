'use strict';

const fs = require('fs');
const path = require('path');

const USE_S3 = process.env.WORDLIST_SOURCE === 's3';
const S3_BUCKET = process.env.S3_BUCKET;
const S3_KEY = process.env.S3_KEY || 'abuse-words.txt';
const LOCAL_FALLBACK = path.join(__dirname, 'data', 'abuse-words.txt');

/**
 * Fetch the raw abuse-word-list text.
 *
 * In production this hits S3 (one GetObject call, only at boot / on an
 * admin-triggered reload -- never on the hot path of a chat message).
 * In local dev (no AWS creds needed) it just reads the bundled file, so
 * the whole project runs with `node server.js` and nothing else.
 */
async function fetchWordListText() {
  if (USE_S3) {
    if (!S3_BUCKET) {
      throw new Error('S3_BUCKET env var is required when WORDLIST_SOURCE=s3');
    }
    // Lazy-require so the AWS SDK is only needed when actually used.
    // npm i @aws-sdk/client-s3
    const { S3Client, GetObjectCommand } = require('@aws-sdk/client-s3');
    const client = new S3Client({}); // picks up region/creds from the environment

    const { Body } = await client.send(
      new GetObjectCommand({ Bucket: S3_BUCKET, Key: S3_KEY })
    );

    const chunks = [];
    for await (const chunk of Body) chunks.push(chunk);
    return Buffer.concat(chunks).toString('utf-8');
  }

  return fs.readFileSync(LOCAL_FALLBACK, 'utf-8');
}

/** Parse the raw file text into a clean list of words. */
function parseWordList(text) {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
}

/** Convenience: fetch + parse in one call. */
async function loadWordList() {
  const text = await fetchWordListText();
  return parseWordList(text);
}

module.exports = { loadWordList, fetchWordListText, parseWordList };
