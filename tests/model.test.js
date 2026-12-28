import test from 'node:test';
import assert from 'node:assert/strict';
import {
  exportFilenameFor,
  fileTypeLabel,
  formatBytes,
  formatGeneratedTimestamp,
  formatOutputTimestamp,
  formatProjectUpdated,
  newestFirst,
  outputNameFor,
  slugify,
  timestampForFilename,
} from '../js/model.js';

test('slugify creates stable file-safe project names', () => {
  assert.equal(slugify('Field notes'), 'field-notes');
  assert.equal(slugify('  Café & forskning  '), 'cafe-forskning');
  assert.equal(slugify('***'), 'project');
});

test('output names retain every run with design-style versioning', () => {
  assert.equal(outputNameFor('Field notes', 0), 'field-notes.md');
  assert.equal(outputNameFor('Field notes', 1), 'field-notes-v1.md');
  assert.equal(outputNameFor('Field notes', 2), 'field-notes-v2.md');
});

test('export filenames include the output timestamp', () => {
  const createdAt = new Date(2026, 11, 28, 14, 32, 5);
  assert.equal(timestampForFilename(createdAt), '2026-12-28-143205');
  assert.equal(exportFilenameFor({ name: 'field-notes.md', createdAt }), 'field-notes-2026-12-28-143205.md');
});

test('formatBytes uses compact readable units', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(24 * 1024), '24 KB');
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatBytes(8 * 1024 * 1024), '8 MB');
});

test('fileTypeLabel recognizes source and audio formats', () => {
  assert.equal(fileTypeLabel({ name: 'site-notes.txt' }), 'TEXT');
  assert.equal(fileTypeLabel({ name: 'walkthrough-notes.md' }), 'MARKDOWN');
  assert.equal(fileTypeLabel({ name: 'interview.MP3' }), 'AUDIO');
  assert.equal(fileTypeLabel({ name: 'unknown.xyz' }), 'XYZ');
});

test('output and project timestamps match the design labels', () => {
  const now = new Date(2026, 11, 28, 15, 0);
  const today = new Date(2026, 11, 28, 9, 32);
  const yesterday = new Date(2026, 11, 27, 14, 18);
  assert.equal(formatOutputTimestamp(today), 'Dec 28, 2026 · 09:32');
  assert.equal(formatGeneratedTimestamp(today, now), 'Generated today at 09:32');
  assert.equal(formatGeneratedTimestamp(yesterday, now), 'Generated yesterday at 14:18');
  assert.equal(formatProjectUpdated(today, now), 'Updated today');
  assert.equal(formatProjectUpdated(yesterday, now), 'Updated yesterday');
  assert.equal(formatProjectUpdated(null, now), 'No runs yet');
});

test('newestFirst sorts outputs by their ISO timestamps', () => {
  const outputs = [{ createdAt: '2026-12-27T10:00:00Z' }, { createdAt: '2026-12-28T10:00:00Z' }];
  assert.equal(outputs.sort(newestFirst)[0].createdAt, '2026-12-28T10:00:00Z');
});
