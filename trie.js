'use strict';

/**
 * Trie (prefix tree) node.
 * Each node holds a Map of character -> child node, plus a flag for
 * "a complete abuse word ends here".
 */
class TrieNode {
  constructor() {
    this.children = new Map();
    this.isEnd = false;
  }
}

/**
 * Trie-backed abuse matcher.
 *
 * Build cost:   O(totalCharactersInDictionary)  -- done once at boot / reload
 * Scan cost:    O(n * k) where n = message length and k = number of
 *               simultaneously "in-flight" trie pointers (bounded in practice
 *               by the length of the longest abuse word, since a pointer
 *               dies the moment a character doesn't match). This is the
 *               practical, constant-factor version of the "O(n) trie scan"
 *               described in the video -- no network calls, no tokenization,
 *               no per-message allocation of a word list.
 */
class Trie {
  constructor() {
    this.root = new TrieNode();
    this.wordCount = 0;
  }

  /** Insert a single abuse word (case-insensitive). */
  insert(word) {
    const normalized = word.trim().toLowerCase();
    if (!normalized) return;

    let node = this.root;
    for (const ch of normalized) {
      if (!node.children.has(ch)) {
        node.children.set(ch, new TrieNode());
      }
      node = node.children.get(ch);
    }
    if (!node.isEnd) this.wordCount++;
    node.isEnd = true;
  }

  /** Bulk insert, e.g. from the file downloaded from S3. */
  insertAll(words) {
    for (const w of words) this.insert(w);
  }

  /**
   * Scan `message` and return a masked copy.
   *
   * Algorithm: walk the string once, left to right. At every index we:
   *   1. Try to advance every currently "active" trie pointer with the
   *      current character.
   *   2. Try to start a brand-new pointer from the root at this index.
   *   3. Any pointer that lands on a node with isEnd=true means the
   *      characters from its start index through the current index spell
   *      an abuse word -> mark that whole span for masking.
   *
   * This is a single pass over the message with no substring slicing,
   * no regex, and no set/hash lookups per word -- just pointer chasing.
   */
  scanAndMask(message, maskChar = '*') {
    if (!message) return message;

    const lower = message.toLowerCase();
    const n = lower.length;
    const shouldMask = new Array(n).fill(false);

    let active = []; // { node, start }

    for (let i = 0; i < n; i++) {
      const ch = lower[i];
      const next = [];

      // 1. advance existing pointers
      for (const ptr of active) {
        const child = ptr.node.children.get(ch);
        if (child) {
          next.push({ node: child, start: ptr.start });
          if (child.isEnd) {
            for (let k = ptr.start; k <= i; k++) shouldMask[k] = true;
          }
        }
      }

      // 2. try starting a new pointer at this position
      const rootChild = this.root.children.get(ch);
      if (rootChild) {
        next.push({ node: rootChild, start: i });
        if (rootChild.isEnd) {
          shouldMask[i] = true;
        }
      }

      active = next;
    }

    let out = '';
    for (let i = 0; i < n; i++) {
      out += shouldMask[i] ? maskChar : message[i];
    }
    return out;
  }

  /** True/false only -- cheaper when the caller just needs a verdict. */
  containsAbuse(message) {
    return this.scanAndMask(message) !== message;
  }
}

module.exports = { Trie, TrieNode };
