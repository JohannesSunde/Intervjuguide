import { newestFirst, outputNameFor } from './model.js';

const SETTINGS_KEY = 'interview-studio:settings:v1';
const DB_NAME = 'intervjuguide';
const DB_VERSION = 1;
const PROJECTS = 'projects';
const SOURCES = 'sources';
const SOURCE_BLOBS = 'sourceBlobs';
const OUTPUTS = 'outputs';
const OUTPUT_TEXTS = 'outputTexts';

const DEFAULTS = {
  baseUrl: '',
  flowId: '75144173-de7e-40dd-8ff9-5188d0e33918',
  fileNodeId: 'File-L7Q5d',
  apiKey: '',
  transcribeAudio: true,
  language: '',
};

export function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) {
      return { ...DEFAULTS };
    }
    return { ...DEFAULTS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(settings) {
  const merged = { ...DEFAULTS, ...settings };
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(merged));
    return merged;
  } catch {
    throw new Error('Could not save settings in this browser. Check private browsing and site storage permissions.');
  }
}

export function settingsComplete(settings) {
  return Boolean(settings.baseUrl && settings.flowId && settings.fileNodeId && settings.apiKey);
}

let databasePromise;

function openDatabase() {
  if (databasePromise) {
    return databasePromise;
  }
  if (!globalThis.indexedDB) {
    return Promise.reject(new Error('This browser does not support IndexedDB. Use a current version of Chrome on Android.'));
  }

  const promise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    const reset = () => {
      if (databasePromise === promise) {
        databasePromise = null;
      }
    };
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(PROJECTS)) {
        db.createObjectStore(PROJECTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(SOURCES)) {
        const store = db.createObjectStore(SOURCES, { keyPath: 'id' });
        store.createIndex('projectId', 'projectId', { unique: false });
      }
      if (!db.objectStoreNames.contains(SOURCE_BLOBS)) {
        db.createObjectStore(SOURCE_BLOBS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(OUTPUTS)) {
        const store = db.createObjectStore(OUTPUTS, { keyPath: 'id' });
        store.createIndex('projectId', 'projectId', { unique: false });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(OUTPUT_TEXTS)) {
        db.createObjectStore(OUTPUT_TEXTS, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      if (databasePromise !== promise) {
        db.close();
        return;
      }
      db.onversionchange = () => {
        db.close();
        reset();
      };
      db.onclose = reset;
      resolve(db);
    };
    request.onerror = () => {
      reset();
      reject(request.error ?? new Error('Could not open on-device storage.'));
    };
    request.onblocked = () => {
      reset();
      reject(new Error('On-device storage is blocked by another open tab.'));
    };
  });
  databasePromise = promise;
  return promise;
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('The storage request failed.'));
  });
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('The storage transaction failed.'));
    transaction.onabort = () => reject(transaction.error ?? new Error('The storage transaction was cancelled.'));
  });
}

// Operations must issue only back-to-back IndexedDB requests. Do not await
// fetches, timers, or other transactions inside this callback: doing so can
// auto-commit the transaction before the next request.
async function withTransaction(storeNames, mode, operation) {
  const db = await openDatabase();
  let transaction;
  let done;
  try {
    transaction = db.transaction(storeNames, mode);
    done = transactionDone(transaction);
    done.catch(() => {});
    const result = await operation(transaction);
    await done;
    return result;
  } catch (error) {
    if (error?.name === 'InvalidStateError') {
      databasePromise = null;
    }
    if (transaction) {
      try {
        transaction.abort();
      } catch {
        // The transaction may already have completed or aborted.
      }
    }
    if (done) {
      await done.catch(() => {});
    }
    throw error;
  }
}

function uuid() {
  if (globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID();
  }
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function projectMetadata(project) {
  return {
    ...project,
    sourceCount: project.sourceCount ?? 0,
    outputCount: project.outputCount ?? 0,
    lastRunAt: project.lastRunAt ?? null,
  };
}

export async function listProjects() {
  return withTransaction(PROJECTS, 'readonly', async (transaction) => {
    const projects = await requestResult(transaction.objectStore(PROJECTS).getAll());
    return projects.map(projectMetadata).sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')));
  });
}

export async function getProject(projectId) {
  return withTransaction(PROJECTS, 'readonly', async (transaction) => {
    const project = await requestResult(transaction.objectStore(PROJECTS).get(projectId));
    return project ? projectMetadata(project) : null;
  });
}

export async function createProject(name) {
  const now = new Date().toISOString();
  const project = {
    id: uuid(),
    name: String(name).trim(),
    createdAt: now,
    updatedAt: now,
    sourceCount: 0,
    outputCount: 0,
    lastRunAt: null,
  };
  return withTransaction(PROJECTS, 'readwrite', async (transaction) => {
    transaction.objectStore(PROJECTS).add(project);
    return project;
  });
}

export async function deleteProject(projectId) {
  return withTransaction([PROJECTS, SOURCES, SOURCE_BLOBS, OUTPUTS, OUTPUT_TEXTS], 'readwrite', async (transaction) => {
    const sourceStore = transaction.objectStore(SOURCES);
    const blobStore = transaction.objectStore(SOURCE_BLOBS);
    const outputStore = transaction.objectStore(OUTPUTS);
    const textStore = transaction.objectStore(OUTPUT_TEXTS);
    const [sourceKeys, outputKeys] = await Promise.all([
      requestResult(sourceStore.index('projectId').getAllKeys(projectId)),
      requestResult(outputStore.index('projectId').getAllKeys(projectId)),
    ]);
    for (const key of sourceKeys) {
      sourceStore.delete(key);
      blobStore.delete(key);
    }
    for (const key of outputKeys) {
      outputStore.delete(key);
      textStore.delete(key);
    }
    transaction.objectStore(PROJECTS).delete(projectId);
  });
}

export async function addSourceFiles(projectId, files) {
  return withTransaction([PROJECTS, SOURCES, SOURCE_BLOBS], 'readwrite', async (transaction) => {
    const projectStore = transaction.objectStore(PROJECTS);
    const sourceStore = transaction.objectStore(SOURCES);
    const blobStore = transaction.objectStore(SOURCE_BLOBS);
    const project = await requestResult(projectStore.get(projectId));
    if (!project) {
      throw new Error('The project no longer exists.');
    }

    const existing = await requestResult(sourceStore.index('projectId').getAll(projectId));
    const keys = new Set(existing.map((source) => `${source.name}:${source.size}:${source.lastModified}`));
    const added = [];
    for (const file of files) {
      const lastModified = file.lastModified || Date.now();
      const key = `${file.name}:${file.size}:${lastModified}`;
      if (keys.has(key)) {
        continue;
      }
      keys.add(key);
      const source = {
        id: uuid(),
        projectId,
        name: file.name,
        size: file.size,
        mimeType: file.type || 'application/octet-stream',
        lastModified,
        createdAt: new Date().toISOString(),
      };
      sourceStore.add(source);
      blobStore.add({ id: source.id, projectId, blob: file });
      added.push(source);
    }
    if (added.length > 0) {
      project.sourceCount = (project.sourceCount ?? existing.length) + added.length;
      project.updatedAt = new Date().toISOString();
      projectStore.put(project);
    }
    return added;
  });
}

export async function listSources(projectId) {
  return withTransaction(SOURCES, 'readonly', async (transaction) => {
    const sources = await requestResult(transaction.objectStore(SOURCES).index('projectId').getAll(projectId));
    return sources.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  });
}

export async function getSourceBlob(sourceId) {
  return withTransaction(SOURCE_BLOBS, 'readonly', async (transaction) => {
    const record = await requestResult(transaction.objectStore(SOURCE_BLOBS).get(sourceId));
    return record?.blob ?? null;
  });
}

export async function removeSource(sourceId) {
  return withTransaction([PROJECTS, SOURCES, SOURCE_BLOBS], 'readwrite', async (transaction) => {
    const projectStore = transaction.objectStore(PROJECTS);
    const sourceStore = transaction.objectStore(SOURCES);
    const source = await requestResult(sourceStore.get(sourceId));
    if (!source) {
      return false;
    }
    sourceStore.delete(sourceId);
    transaction.objectStore(SOURCE_BLOBS).delete(sourceId);
    const project = await requestResult(projectStore.get(source.projectId));
    if (project) {
      project.sourceCount = Math.max(0, (project.sourceCount ?? 1) - 1);
      project.updatedAt = new Date().toISOString();
      projectStore.put(project);
    }
    return true;
  });
}

export async function saveOutput(projectId, text, createdAt = new Date().toISOString()) {
  return withTransaction([PROJECTS, OUTPUTS, OUTPUT_TEXTS], 'readwrite', async (transaction) => {
    const projectStore = transaction.objectStore(PROJECTS);
    const outputStore = transaction.objectStore(OUTPUTS);
    const project = await requestResult(projectStore.get(projectId));
    if (!project) {
      throw new Error('The project no longer exists. The workflow result could not be saved.');
    }
    const count = await requestResult(outputStore.index('projectId').count(projectId));
    const output = {
      id: uuid(),
      projectId,
      name: outputNameFor(project.name, count),
      size: new TextEncoder().encode(String(text)).length,
      createdAt,
    };
    outputStore.add(output);
    transaction.objectStore(OUTPUT_TEXTS).add({ id: output.id, projectId, text: String(text) });
    project.outputCount = count + 1;
    project.lastRunAt = createdAt;
    project.updatedAt = createdAt;
    projectStore.put(project);
    return output;
  });
}

export async function listOutputs(projectId) {
  return withTransaction(OUTPUTS, 'readonly', async (transaction) => {
    const outputs = await requestResult(transaction.objectStore(OUTPUTS).index('projectId').getAll(projectId));
    return outputs.sort(newestFirst);
  });
}

export async function getOutput(outputId) {
  return withTransaction([OUTPUTS, OUTPUT_TEXTS], 'readonly', async (transaction) => {
    const output = await requestResult(transaction.objectStore(OUTPUTS).get(outputId));
    if (!output) {
      return null;
    }
    const content = await requestResult(transaction.objectStore(OUTPUT_TEXTS).get(outputId));
    if (!content) {
      throw new Error('The saved Markdown content is missing from on-device storage.');
    }
    return { ...output, text: content.text };
  });
}

export async function storageStatus() {
  if (!navigator.storage) {
    return { supported: false, persisted: false, usage: null, quota: null };
  }
  const persisted = typeof navigator.storage.persisted === 'function'
    ? await navigator.storage.persisted()
    : false;
  const estimate = typeof navigator.storage.estimate === 'function'
    ? await navigator.storage.estimate()
    : {};
  return {
    supported: true,
    persisted,
    usage: estimate.usage ?? null,
    quota: estimate.quota ?? null,
  };
}

export async function requestPersistentStorage() {
  if (!navigator.storage?.persist) {
    return { supported: false, persisted: false };
  }
  try {
    const persisted = await navigator.storage.persist();
    return { supported: true, persisted };
  } catch {
    return { supported: true, persisted: false };
  }
}
