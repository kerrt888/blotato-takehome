import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeCursor, encodeCursor } from '../src/lib/cursor.js';
import { ApiError } from '../src/lib/errors.js';

test('round-trips', () => {
  const cursor = encodeCursor('twitter', 'page-2');
  assert.ok(cursor);
  assert.equal(decodeCursor('twitter', cursor), 'page-2');
  assert.ok(!cursor.includes('page-2'));
});

test('null in, null out', () => {
  assert.equal(encodeCursor('twitter', null), null);
  assert.equal(decodeCursor('twitter', null), null);
});

test('rejects a cursor from another platform', () => {
  const cursor = encodeCursor('twitter', 'page-2');
  assert.ok(cursor);
  assert.throws(
    () => decodeCursor('linkedin', cursor),
    (error: unknown) => error instanceof ApiError && error.code === 'INVALID_REQUEST',
  );
});

test('garbage is a 400, not a 500', () => {
  assert.throws(
    () => decodeCursor('twitter', 'not-a-cursor'),
    (error: unknown) => error instanceof ApiError && error.statusCode === 400,
  );
});
