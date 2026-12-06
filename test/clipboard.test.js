import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseOsc52 } from '../lib/clipboard.js';

test('OSC 52 accepts bounded UTF-8 writes to known clipboard selectors', () => {
  for (const selector of ['c', 'p', 's', '', 'cp']) {
    assert.equal(parseOsc52(`${selector};${Buffer.from('hello 世界').toString('base64')}`), 'hello 世界');
  }
  assert.equal(parseOsc52('c;'), '');
  assert.equal(parseOsc52('c;aGk'), 'hi');
  const limit = 'a'.repeat(1024 * 1024);
  assert.equal(parseOsc52(`c;${Buffer.from(limit).toString('base64')}`), limit);
});

test('OSC 52 rejects reads, invalid selectors, malformed base64 and invalid UTF-8', () => {
  for (const data of ['c;?', ';?', 'x;aGk=', 'c;aGk=\n', 'c;abcde', 'c;a===', 'c;/w==', 'c;abcd=efg', 'c;Zh==', 'c;YWJj=', 'abc']) {
    assert.equal(parseOsc52(data), null, data);
  }
  assert.equal(parseOsc52(`c;${Buffer.alloc(1024 * 1024 + 1).toString('base64')}`), null);
});
