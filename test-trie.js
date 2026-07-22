'use strict';
const { Trie } = require('./trie');

const trie = new Trie();
trie.insertAll(['badword', 'jerk', 'idiot', 'foo']);

const cases = [
  'you are a badword and a jerk',
  'clean message, nothing to see here',
  'IDIOT in caps should match too',
  'foofoo should mask the foo prefix parts',
  'nested: badwordidiot',
  '',
];

for (const c of cases) {
  console.log(JSON.stringify(c), '->', JSON.stringify(trie.scanAndMask(c)));
}

console.log('word count:', trie.wordCount);
console.log('containsAbuse (clean):', trie.containsAbuse('hello world'));
console.log('containsAbuse (dirty):', trie.containsAbuse('you jerk'));
