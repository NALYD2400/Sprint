import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isErrorLine } from '../src/lib/logSeverity.js';

const cases = JSON.parse(readFileSync(new URL('./fixtures/log-severity.json', import.meta.url), 'utf8'));

test('real errors are flagged', () => {
  for (const line of cases.errors) assert.equal(isErrorLine(line), true, line);
});

test('zero counts, paths and ordinary output are not errors', () => {
  for (const line of cases.others) assert.equal(isErrorLine(line), false, line);
});
