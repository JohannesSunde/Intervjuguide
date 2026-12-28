export const FILE_NODE_ID = 'File-L7Q5d';

export class LangflowError extends Error {
  constructor(message, { status = null, details = null } = {}) {
    super(message);
    this.name = 'LangflowError';
    this.status = status;
    this.details = details;
  }
}

export function normalizeBaseUrl(baseUrl) {
  const trimmed = String(baseUrl ?? '').trim().replace(/\/+$/, '');
  let url;
  try {
    url = new URL(trimmed);
  } catch {
    throw new LangflowError('The server URL is not a valid URL.');
  }
  const isLocal = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol === 'http:' && !isLocal) {
    throw new LangflowError('The server URL must use HTTPS. Plain HTTP is blocked by browsers on HTTPS pages and is only allowed here for localhost development.');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new LangflowError('The server URL must start with https://.');
  }
  return trimmed;
}

function networkHint() {
  return 'Check that Tailscale is connected on this device, that the server URL is correct, and that the Langflow CORS settings allow this site.';
}

async function responseDetails(response) {
  try {
    return await response.json();
  } catch {
    try {
      return await response.text();
    } catch {
      return null;
    }
  }
}

function describeHttpError(status, details) {
  if (status === 401 || status === 403) {
    return `The server rejected the API key (HTTP ${status}). Check the key in Settings.`;
  }
  if (status === 404) {
    return 'Not found (HTTP 404). Check the server URL and flow ID.';
  }
  if (status === 413) {
    return 'The server rejected a file because it is too large (HTTP 413). Increase Langflow\'s max_file_size_upload setting (environment variable LANGFLOW_MAX_FILE_SIZE_UPLOAD, in MB) and restart Langflow.';
  }
  const detailText = typeof details === 'string' ? details : (details ? JSON.stringify(details) : '');
  return `The server returned HTTP ${status}.${detailText ? `\n${detailText}` : ''}`;
}

export async function checkHealth(baseUrl) {
  const base = normalizeBaseUrl(baseUrl);
  let response;
  try {
    response = await fetch(`${base}/health`);
  } catch {
    throw new LangflowError(`Could not reach ${base}. ${networkHint()}`);
  }
  if (!response.ok) {
    throw new LangflowError(`The server answered HTTP ${response.status} on /health.`);
  }
  return response.text();
}

export async function fetchFlow(baseUrl, apiKey, flowId) {
  const base = normalizeBaseUrl(baseUrl);
  let response;
  try {
    response = await fetch(`${base}/api/v1/flows/${encodeURIComponent(flowId)}`, {
      headers: { 'x-api-key': apiKey },
    });
  } catch {
    throw new LangflowError(`Could not reach ${base}. ${networkHint()}`);
  }
  const details = await responseDetails(response);
  if (!response.ok) {
    throw new LangflowError(describeHttpError(response.status, details), {
      status: response.status,
      details,
    });
  }
  return details;
}

export async function uploadFiles(baseUrl, apiKey, flowId, files, { onProgress, signal, loadFile = null } = {}) {
  const base = normalizeBaseUrl(baseUrl);
  const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
  const paths = [];
  let uploadedBytes = 0;
  for (const item of files) {
    if (signal?.aborted) {
      throw new DOMException('The run was cancelled.', 'AbortError');
    }
    const file = loadFile ? await loadFile(item) : item;
    if (signal?.aborted) {
      throw new DOMException('The run was cancelled.', 'AbortError');
    }
    if (!file) {
      throw new LangflowError(`A saved source file could not be loaded${item?.name ? `: ${item.name}` : '.'}`);
    }
    const path = await uploadOneFile(base, apiKey, flowId, file, {
      signal,
      onProgress: (fraction) => {
        if (onProgress) {
          const current = uploadedBytes + fraction * file.size;
          onProgress(totalBytes > 0 ? current / totalBytes : 0);
        }
      },
    });
    paths.push(path);
    uploadedBytes += file.size;
  }
  return paths;
}

function uploadOneFile(base, apiKey, flowId, file, { onProgress, signal } = {}) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${base}/api/v1/files/upload/${encodeURIComponent(flowId)}`);
    xhr.setRequestHeader('x-api-key', apiKey);
    xhr.responseType = 'json';

    xhr.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable && onProgress) {
        onProgress(event.loaded / event.total);
      }
    });

    xhr.addEventListener('load', () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        const body = xhr.response;
        const path = body && (body.file_path || body.path);
        if (typeof path === 'string' && path.length > 0) {
          resolve(path);
        } else {
          reject(new LangflowError('Could not read the uploaded file path from the server response.', { details: body }));
        }
        return;
      }
      reject(new LangflowError(describeHttpError(xhr.status, xhr.response), {
        status: xhr.status,
        details: xhr.response,
      }));
    });

    xhr.addEventListener('error', () => {
      reject(new LangflowError(`Network error during file upload. ${networkHint()}`));
    });

    xhr.addEventListener('abort', () => {
      reject(new DOMException('The run was cancelled.', 'AbortError'));
    });

    if (signal) {
      if (signal.aborted) {
        reject(new DOMException('The run was cancelled.', 'AbortError'));
        xhr.abort();
        return;
      }
      signal.addEventListener('abort', () => xhr.abort(), { once: true });
    }

    const form = new FormData();
    form.append('file', file, file.name);
    xhr.send(form);
  });
}

export async function runWorkflow(baseUrl, apiKey, { flowId, fileNodeId = FILE_NODE_ID, filePaths, transcribeAudio, language }, { signal } = {}) {
  const base = normalizeBaseUrl(baseUrl);
  const fileTweaks = {
    path: filePaths,
    transcribe_audio: Boolean(transcribeAudio),
  };
  if (language) {
    fileTweaks.transcription_language = language;
  }
  let response;
  try {
    response = await fetch(`${base}/api/v2/workflows`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
      },
      body: JSON.stringify({
        flow_id: flowId,
        input_value: '',
        tweaks: { [fileNodeId]: fileTweaks },
      }),
      signal,
    });
  } catch (error) {
    if (error.name === 'AbortError') {
      throw error;
    }
    throw new LangflowError(`Could not reach ${base} while running the workflow. ${networkHint()}`);
  }
  const body = await responseDetails(response);
  if (!response.ok) {
    throw new LangflowError(describeHttpError(response.status, body), {
      status: response.status,
      details: body,
    });
  }
  return body;
}

export function extractResult(body) {
  if (!body || typeof body !== 'object') {
    return { ok: false, message: 'The server returned an empty or invalid response.', raw: body };
  }
  if (body.status === 'failed') {
    const errors = body.errors ?? body.output?.errors ?? null;
    const message = Array.isArray(errors)
      ? errors.map((error) => (typeof error === 'string' ? error : JSON.stringify(error))).join('\n')
      : (typeof errors === 'string' ? errors : '');
    return {
      ok: false,
      message: message || 'The workflow reported a failure. See technical details below.',
      raw: body,
    };
  }
  const text = body.output?.text;
  if (typeof text === 'string' && text.trim().length > 0) {
    return { ok: true, text, raw: body };
  }
  const parts = [];
  const seen = new Set();
  const addText = (value) => {
    if (typeof value === 'string' && value.trim().length > 0 && !seen.has(value)) {
      seen.add(value);
      parts.push(value);
    }
  };
  const visit = (value, depth = 0) => {
    if (!value || typeof value !== 'object' || depth > 8) {
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        visit(item, depth + 1);
      }
      return;
    }
    addText(value.content);
    addText(value.text);
    visit(value.message, depth + 1);
    if (value.results && typeof value.results === 'object') {
      visit(Object.values(value.results), depth + 1);
    }
    if (value.outputs && typeof value.outputs === 'object') {
      visit(Object.values(value.outputs), depth + 1);
    }
  };
  visit(Object.values(body.outputs ?? {}));
  if (parts.length > 0) {
    return { ok: true, text: parts.join('\n\n'), raw: body };
  }
  const reason = body.output?.reason ?? 'unknown';
  return {
    ok: false,
    message: `The workflow finished without a text answer (reason: ${reason}). See technical details below.`,
    raw: body,
  };
}
