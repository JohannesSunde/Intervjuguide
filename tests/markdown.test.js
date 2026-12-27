import test from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml, renderMarkdown } from '../js/markdown.js';

test('escapeHtml neutralizes markup', () => {
  assert.equal(escapeHtml('<script>alert("x")</script>'), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
});

test('renders headings and paragraphs', () => {
  const html = renderMarkdown('# Title\n\nSome text\ncontinued here');
  assert.match(html, /<h1>Title<\/h1>/);
  assert.match(html, /<p>Some text<br>continued here<\/p>/);
});

test('renders bold, italic, inline code and links', () => {
  const html = renderMarkdown('A **bold** and *italic* and `code` and [link](https://example.com).');
  assert.match(html, /<strong>bold<\/strong>/);
  assert.match(html, /<em>italic<\/em>/);
  assert.match(html, /<code>code<\/code>/);
  assert.match(html, /<a href="https:\/\/example\.com" target="_blank" rel="noopener noreferrer">link<\/a>/);
});

test('does not link javascript: URLs', () => {
  const html = renderMarkdown('[click](javascript:alert(1))');
  assert.doesNotMatch(html, /<a /);
  assert.match(html, /javascript:alert\(1\)/);
});

test('renders unordered and ordered lists', () => {
  const html = renderMarkdown('- one\n- two\n\n1. first\n2. second');
  assert.match(html, /<ul><li>one<\/li><li>two<\/li><\/ul>/);
  assert.match(html, /<ol><li>first<\/li><li>second<\/li><\/ol>/);
});

test('renders blockquotes and code fences', () => {
  const html = renderMarkdown('> quoted text\n\n```\nconst a = 1 < 2;\n```');
  assert.match(html, /<blockquote>quoted text<\/blockquote>/);
  assert.match(html, /<pre><code>const a = 1 &lt; 2;<\/code><\/pre>/);
});

test('escapes HTML in the source before rendering', () => {
  const html = renderMarkdown('Hello <img src=x onerror=alert(1)> world');
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
});

test('renders horizontal rules', () => {
  assert.match(renderMarkdown('above\n\n---\n\nbelow'), /<hr>/);
});

test('handles empty input', () => {
  assert.equal(renderMarkdown(''), '');
  assert.equal(renderMarkdown(null), '');
});
