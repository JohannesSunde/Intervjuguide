import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LangflowError,
  extractResult,
  normalizeBaseUrl,
} from '../js/langflow.js';

test('normalizeBaseUrl strips trailing slashes', () => {
  assert.equal(normalizeBaseUrl('https://box.tailnet.ts.net/'), 'https://box.tailnet.ts.net');
  assert.equal(normalizeBaseUrl('  https://box.tailnet.ts.net///  '), 'https://box.tailnet.ts.net');
});

test('normalizeBaseUrl rejects plain HTTP except localhost', () => {
  assert.throws(() => normalizeBaseUrl('http://100.80.68.102:8862'), LangflowError);
  assert.equal(normalizeBaseUrl('http://localhost:8080'), 'http://localhost:8080');
  assert.equal(normalizeBaseUrl('http://127.0.0.1:8080/'), 'http://127.0.0.1:8080');
});

test('normalizeBaseUrl rejects invalid URLs and schemes', () => {
  assert.throws(() => normalizeBaseUrl('not a url'), LangflowError);
  assert.throws(() => normalizeBaseUrl('ftp://example.com'), LangflowError);
  assert.throws(() => normalizeBaseUrl(''), LangflowError);
});

test('extractResult returns output.text on success', () => {
  const result = extractResult({
    status: 'completed',
    output: { reason: 'single', text: 'Finished text', source: 'ChatOutput-abc' },
  });
  assert.equal(result.ok, true);
  assert.equal(result.text, 'Finished text');
});

test('extractResult surfaces errors on failed runs (HTTP 200)', () => {
  const result = extractResult({
    status: 'failed',
    errors: ['Transcription failed', 'Out of memory'],
    output: { reason: 'failed', text: null },
  });
  assert.equal(result.ok, false);
  assert.match(result.message, /Transcription failed/);
  assert.match(result.message, /Out of memory/);
});

test('extractResult falls back to outputs when output.text is null', () => {
  const result = extractResult({
    status: 'completed',
    output: { reason: 'multiple', text: null },
    outputs: {
      'ChatOutput-abc': { type: 'message', content: 'First part' },
      'ChatOutput-def': { type: 'message', content: 'Second part' },
    },
  });
  assert.equal(result.ok, true);
  assert.equal(result.text, 'First part\n\nSecond part');
});

test('extractResult reports when no text output exists', () => {
  const result = extractResult({
    status: 'completed',
    output: { reason: 'none', text: null },
    outputs: {},
  });
  assert.equal(result.ok, false);
  assert.match(result.message, /reason: none/);
});

test('extractResult handles empty or invalid bodies', () => {
  assert.equal(extractResult(null).ok, false);
  assert.equal(extractResult('text').ok, false);
  assert.equal(extractResult(undefined).ok, false);
});
