import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sha256Hex } from '../src/core/hash.js';
import { BOOK_CONTRACT } from '../src/core/contract.js';

test('sha256 confere com vetores conhecidos', () => {
  assert.equal(sha256Hex(''),
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(sha256Hex('abc'),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(sha256Hex('BookLab — coração'), sha256Hex('BookLab — coração'));
  assert.notEqual(sha256Hex('a'), sha256Hex('b'));
});

test('schema do contrato mathlab.book/2 é JSON válido e coerente', () => {
  const schema = JSON.parse(readFileSync(
    new URL('../schema/mathlab.book.2.schema.json', import.meta.url), 'utf8'));
  assert.equal(schema.$id, BOOK_CONTRACT);
  assert.equal(schema.properties.contract.const, BOOK_CONTRACT);
  for (const campo of ['contract', 'id', 'title', 'chapters']) {
    assert.ok(schema.required.includes(campo), `campo obrigatório: ${campo}`);
  }
});
