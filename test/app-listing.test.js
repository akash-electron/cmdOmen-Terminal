import test from 'node:test';
import assert from 'node:assert/strict';
import { kindOf, humanSize, joinPath } from '../app/renderer/listing.js';

test('listing kind maps types, extensions and hidden names', () => {
  assert.equal(kindOf({ n: 'src', t: 'd' }), 'folder');
  assert.equal(kindOf({ n: 'run', t: 'x' }), 'exec');
  assert.equal(kindOf({ n: 'shortcut', t: 'l' }), 'link');
  assert.equal(kindOf({ n: 'a.js', t: 'f' }), 'code');
  assert.equal(kindOf({ n: 'A.TSX', t: 'f' }), 'code');
  assert.equal(kindOf({ n: 'main.rs', t: 'f' }), 'code');
  assert.equal(kindOf({ n: 'package.json', t: 'f' }), 'config');
  assert.equal(kindOf({ n: 'config.yml', t: 'f' }), 'config');
  assert.equal(kindOf({ n: '.gitignore', t: 'f' }), 'config');
  assert.equal(kindOf({ n: '.env.local', t: 'f' }), 'config');
  assert.equal(kindOf({ n: 'README.md', t: 'f' }), 'doc');
  assert.equal(kindOf({ n: 'photo.PNG', t: 'f' }), 'image');
  assert.equal(kindOf({ n: 'bundle.tar', t: 'f' }), 'archive');
  assert.equal(kindOf({ n: 'backup.7z', t: 'f' }), 'archive');
  assert.equal(kindOf({ n: 'LICENSE', t: 'f' }), 'file');
  assert.equal(kindOf({ n: 'Makefile', t: 'f' }), 'file');
});

test('listing human size formats bytes, KB, MB and GB', () => {
  assert.equal(humanSize(0), '0 B');
  assert.equal(humanSize(512), '512 B');
  assert.equal(humanSize(1024), '1.0 KB');
  assert.equal(humanSize(1536), '1.5 KB');
  assert.equal(humanSize(1024 * 1024), '1.0 MB');
  assert.equal(humanSize(1024 ** 3 * 2.25), '2.3 GB');
});

test('listing joinPath keeps the directory separator without doubling it', () => {
  assert.equal(joinPath('/Users/akash', 'src'), '/Users/akash/src');
  assert.equal(joinPath('/Users/akash/', 'src'), '/Users/akash/src');
  assert.equal(joinPath('/', 'etc'), '/etc');
  assert.equal(joinPath('C:\\Users\\akash', 'src'), 'C:\\Users\\akash\\src');
  assert.equal(joinPath('C:\\Users\\akash\\', 'src'), 'C:\\Users\\akash\\src');
  assert.equal(joinPath('C:\\', 'Windows'), 'C:\\Windows');
});
