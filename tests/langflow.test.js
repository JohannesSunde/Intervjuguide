import test from 'node:test';
import assert from 'node:assert/strict';
import { File } from 'node:buffer';
import {
  LangflowError,
  extractResult,
  normalizeBaseUrl,
  runWorkflow,
  uploadFiles,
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

test('extractResult supports array-shaped nested Langflow outputs', () => {
  const result = extractResult({
    status: 'completed',
    outputs: [
      { outputs: [{ results: { message: { text: 'Array-shaped result' } } }] },
    ],
  });
  assert.equal(result.ok, true);
  assert.equal(result.text, 'Array-shaped result');
});

test('runWorkflow uses the configured Read File node ID', async () => {
  const originalFetch = globalThis.fetch;
  let request;
  globalThis.fetch = async (url, options) => {
    request = { url, options };
    return new Response(JSON.stringify({ status: 'completed', output: { text: 'Done' } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  try {
    await runWorkflow('https://box.tailnet.ts.net', 'secret', {
      flowId: 'flow-id',
      fileNodeId: 'File-Custom',
      filePaths: ['/upload/one'],
      transcribeAudio: true,
      language: 'no',
    });
    const body = JSON.parse(request.options.body);
    assert.deepEqual(Object.keys(body.tweaks), ['File-Custom']);
    assert.deepEqual(body.tweaks['File-Custom'].path, ['/upload/one']);
    assert.equal(body.tweaks['File-Custom'].transcription_language, 'no');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('uploadFiles lazily loads and uploads every source on every run', async () => {
  const originalXHR = globalThis.XMLHttpRequest;
  const originalFormData = globalThis.FormData;
  const instances = [];
  const loaded = [];

  globalThis.XMLHttpRequest = class {
    constructor() {
      this.upload = { addEventListener() {} };
      this.listeners = {};
      instances.push(this);
    }
    open() {}
    setRequestHeader() {}
    addEventListener(name, callback) {
      this.listeners[name] = callback;
    }
    send() {
      const index = instances.length;
      queueMicrotask(() => {
        this.status = 200;
        this.response = { file_path: `/upload/${index}` };
        this.listeners.load();
      });
    }
  };
  globalThis.FormData = class {
    append() {}
  };

  try {
    const sources = [{ name: 'one.txt', size: 3 }, { name: 'two.txt', size: 3 }];
    const paths = await uploadFiles('https://box.tailnet.ts.net', 'secret', 'flow-id', sources, {
      loadFile: async (source) => {
        loaded.push(source.name);
        return new File([source.name], source.name, { type: 'text/plain' });
      },
    });
    assert.deepEqual(loaded, ['one.txt', 'two.txt']);
    assert.deepEqual(paths, ['/upload/1', '/upload/2']);
    assert.equal(instances.length, 2);
  } finally {
    if (originalXHR === undefined) {
      delete globalThis.XMLHttpRequest;
    } else {
      globalThis.XMLHttpRequest = originalXHR;
    }
    if (originalFormData === undefined) {
      delete globalThis.FormData;
    } else {
      globalThis.FormData = originalFormData;
    }
  }
});

test('uploadFiles rejects promptly when cancellation happens during a lazy blob load', async () => {
  const controller = new AbortController();
  const sources = [{ name: 'one.txt', size: 3 }];
  const pending = uploadFiles('https://box.tailnet.ts.net', 'secret', 'flow-id', sources, {
    signal: controller.signal,
    loadFile: async (source) => {
      controller.abort();
      return new File([source.name], source.name, { type: 'text/plain' });
    },
  });
  await assert.rejects(pending, { name: 'AbortError' });
});

test('uploadFiles rejects an already-aborted signal before creating an upload', async () => {
  const controller = new AbortController();
  controller.abort();
  const pending = uploadFiles('https://box.tailnet.ts.net', 'secret', 'flow-id', [{ name: 'one.txt', size: 3 }], {
    signal: controller.signal,
  });
  await assert.rejects(pending, { name: 'AbortError' });
});
