import { loadSettings, saveSettings, settingsComplete } from './storage.js';
import {
  LangflowError,
  checkHealth,
  extractResult,
  fetchFlow,
  normalizeBaseUrl,
  runWorkflow,
  uploadFiles,
} from './langflow.js';
import { renderMarkdown } from './markdown.js';

const $ = (id) => document.getElementById(id);

const elements = {
  btnBack: $('btn-back'),
  btnSettings: $('btn-settings'),
  views: {
    upload: $('view-upload'),
    settings: $('view-settings'),
    run: $('view-run'),
    result: $('view-result'),
  },
  dropZone: $('drop-zone'),
  fileInput: $('file-input'),
  fileList: $('file-list'),
  fileSummary: $('file-summary'),
  optTranscribe: $('opt-transcribe'),
  optLanguage: $('opt-language'),
  uploadHint: $('upload-hint'),
  hintOpenSettings: $('hint-open-settings'),
  btnStart: $('btn-start'),
  settingsForm: $('settings-form'),
  setBaseUrl: $('set-base-url'),
  setFlowId: $('set-flow-id'),
  setApiKey: $('set-api-key'),
  setTranscribe: $('set-transcribe'),
  setLanguage: $('set-language'),
  btnTest: $('btn-test'),
  testStatus: $('test-status'),
  runStatus: $('run-status'),
  runDetail: $('run-detail'),
  progressBar: $('progress-bar'),
  progressFill: $('progress-fill'),
  runTimer: $('run-timer'),
  btnCancel: $('btn-cancel'),
  resultBanner: $('result-banner'),
  resultTitle: $('result-title'),
  resultRawWrap: $('result-raw-wrap'),
  resultRaw: $('result-raw'),
  resultContent: $('result-content'),
  btnCopy: $('btn-copy'),
  btnShare: $('btn-share'),
  btnDownload: $('btn-download'),
  btnNewRun: $('btn-new-run'),
  toast: $('toast'),
};

const state = {
  settings: loadSettings(),
  files: [],
  running: false,
  abortController: null,
  wakeLock: null,
  timerId: null,
  startedAt: 0,
  resultText: '',
  toastId: null,
};

init();

function init() {
  bindEvents();
  fillSettingsForm();
  applyDefaultsToRunOptions();
  renderFileList();
  updateStartButton();
  showView(state.settings.baseUrl ? 'upload' : 'settings');
  if (navigator.share) {
    elements.btnShare.hidden = false;
  }
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

function bindEvents() {
  elements.btnSettings.addEventListener('click', () => {
    fillSettingsForm();
    showView('settings');
  });
  elements.btnBack.addEventListener('click', () => showView('upload'));
  elements.hintOpenSettings.addEventListener('click', () => {
    fillSettingsForm();
    showView('settings');
  });

  elements.settingsForm.addEventListener('submit', (event) => {
    event.preventDefault();
    saveSettingsFromForm();
  });
  elements.btnTest.addEventListener('click', testConnection);

  elements.fileInput.addEventListener('change', () => {
    addFiles(elements.fileInput.files);
    elements.fileInput.value = '';
  });

  for (const eventName of ['dragenter', 'dragover']) {
    elements.dropZone.addEventListener(eventName, (event) => {
      event.preventDefault();
      elements.dropZone.classList.add('dragover');
    });
  }
  for (const eventName of ['dragleave', 'drop']) {
    elements.dropZone.addEventListener(eventName, (event) => {
      event.preventDefault();
      elements.dropZone.classList.remove('dragover');
    });
  }
  elements.dropZone.addEventListener('drop', (event) => {
    if (event.dataTransfer?.files?.length) {
      addFiles(event.dataTransfer.files);
    }
  });

  elements.fileList.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-index]');
    if (!button) {
      return;
    }
    state.files.splice(Number(button.dataset.index), 1);
    renderFileList();
    updateStartButton();
  });

  elements.btnStart.addEventListener('click', startRun);
  elements.btnCancel.addEventListener('click', () => state.abortController?.abort());

  elements.btnCopy.addEventListener('click', copyResult);
  elements.btnShare.addEventListener('click', shareResult);
  elements.btnDownload.addEventListener('click', downloadResult);
  elements.btnNewRun.addEventListener('click', () => {
    state.files = [];
    state.resultText = '';
    renderFileList();
    updateStartButton();
    showView('upload');
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.running) {
      requestWakeLock();
    }
  });
}

function showView(name) {
  for (const [viewName, section] of Object.entries(elements.views)) {
    section.hidden = viewName !== name;
  }
  elements.btnSettings.hidden = name !== 'upload';
  elements.btnBack.hidden = name !== 'settings';
  window.scrollTo(0, 0);
}

function fillSettingsForm() {
  elements.setBaseUrl.value = state.settings.baseUrl;
  elements.setFlowId.value = state.settings.flowId;
  elements.setApiKey.value = state.settings.apiKey;
  elements.setTranscribe.checked = state.settings.transcribeAudio;
  elements.setLanguage.value = state.settings.language;
  elements.testStatus.hidden = true;
}

function applyDefaultsToRunOptions() {
  elements.optTranscribe.checked = state.settings.transcribeAudio;
  elements.optLanguage.value = state.settings.language;
}

function saveSettingsFromForm() {
  const baseUrl = elements.setBaseUrl.value.trim();
  const flowId = elements.setFlowId.value.trim();
  const apiKey = elements.setApiKey.value.trim();
  try {
    normalizeBaseUrl(baseUrl);
  } catch (error) {
    showTestStatus(error.message, false);
    return;
  }
  if (!flowId) {
    showTestStatus('Enter the flow ID.', false);
    return;
  }
  if (!apiKey) {
    showTestStatus('Enter the API key.', false);
    return;
  }
  state.settings = saveSettings({
    baseUrl,
    flowId,
    apiKey,
    transcribeAudio: elements.setTranscribe.checked,
    language: elements.setLanguage.value.trim(),
  });
  applyDefaultsToRunOptions();
  updateStartButton();
  showView('upload');
  showToast('Settings saved on this device');
}

async function testConnection() {
  const baseUrl = elements.setBaseUrl.value.trim();
  const apiKey = elements.setApiKey.value.trim();
  const flowId = elements.setFlowId.value.trim();
  elements.btnTest.disabled = true;
  showTestStatus('Checking reachability…', null);
  try {
    const base = normalizeBaseUrl(baseUrl);
    await checkHealth(base);
    showTestStatus('Server reachable. Checking API key and flow…', null);
    if (!apiKey) {
      throw new LangflowError('Enter an API key to test the connection.');
    }
    if (!flowId) {
      throw new LangflowError('Enter a flow ID to test the connection.');
    }
    const flow = await fetchFlow(base, apiKey, flowId);
    showTestStatus(`Connected. Flow “${flow?.name ?? flowId}” found.`, true);
  } catch (error) {
    showTestStatus(friendlyError(error), false);
  } finally {
    elements.btnTest.disabled = false;
  }
}

function showTestStatus(message, ok) {
  elements.testStatus.textContent = message;
  elements.testStatus.className = `test-status ${ok === null ? 'pending' : (ok ? 'ok' : 'error')}`;
  elements.testStatus.hidden = false;
}

function addFiles(fileList) {
  const existing = new Set(state.files.map(fileKey));
  for (const file of Array.from(fileList)) {
    if (!existing.has(fileKey(file))) {
      state.files.push(file);
      existing.add(fileKey(file));
    }
  }
  renderFileList();
  updateStartButton();
}

function fileKey(file) {
  return `${file.name}:${file.size}:${file.lastModified}`;
}

function renderFileList() {
  elements.fileList.textContent = '';
  state.files.forEach((file, index) => {
    const item = document.createElement('li');

    const name = document.createElement('span');
    name.className = 'file-name';
    name.textContent = file.name;
    name.title = file.name;

    const size = document.createElement('span');
    size.className = 'file-size';
    size.textContent = formatBytes(file.size);

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'file-remove';
    remove.dataset.index = String(index);
    remove.setAttribute('aria-label', `Remove ${file.name}`);
    remove.textContent = '×';

    item.append(name, size, remove);
    elements.fileList.append(item);
  });

  if (state.files.length > 0) {
    const total = state.files.reduce((sum, file) => sum + file.size, 0);
    elements.fileSummary.textContent = `${state.files.length} file${state.files.length === 1 ? '' : 's'} · ${formatBytes(total)} total`;
    elements.fileSummary.hidden = false;
  } else {
    elements.fileSummary.hidden = true;
  }
}

function updateStartButton() {
  const complete = settingsComplete(state.settings);
  elements.uploadHint.hidden = complete;
  elements.btnStart.disabled = state.running || state.files.length === 0 || !complete;
}

async function startRun() {
  if (state.running || state.files.length === 0) {
    return;
  }
  let baseUrl;
  try {
    baseUrl = normalizeBaseUrl(state.settings.baseUrl);
  } catch (error) {
    fillSettingsForm();
    showView('settings');
    showTestStatus(error.message, false);
    return;
  }

  state.running = true;
  state.abortController = new AbortController();
  state.resultText = '';
  state.startedAt = Date.now();
  updateStartButton();
  showView('run');
  setRunStatus('Preparing…', '');
  showProgress(false);
  startTimer();
  requestWakeLock();

  const { flowId, apiKey } = state.settings;
  const transcribeAudio = elements.optTranscribe.checked;
  const language = elements.optLanguage.value.trim();

  try {
    setRunStatus(`Uploading ${state.files.length} file${state.files.length === 1 ? '' : 's'}…`, '0%');
    showProgress(true);
    setProgress(0);
    const paths = await uploadFiles(baseUrl, apiKey, flowId, state.files, {
      signal: state.abortController.signal,
      onProgress: (fraction) => {
        setProgress(fraction);
        setRunStatus(
          `Uploading ${state.files.length} file${state.files.length === 1 ? '' : 's'}…`,
          `${Math.round(fraction * 100)}%`,
        );
      },
    });

    showProgress(false);
    setRunStatus(
      'Workflow running…',
      'Transcribing, researching and writing. Long recordings can take many minutes.',
    );
    const body = await runWorkflow(
      baseUrl,
      apiKey,
      { flowId, filePaths: paths, transcribeAudio, language },
      { signal: state.abortController.signal },
    );
    const result = extractResult(body);
    if (result.ok) {
      showResultSuccess(result.text);
    } else {
      showResultFailure(result.message, result.raw);
    }
  } catch (error) {
    if (error.name === 'AbortError') {
      showView('upload');
      showToast('Cancelled');
    } else {
      showResultFailure(friendlyError(error), error.details ?? null);
    }
  } finally {
    stopTimer();
    releaseWakeLock();
    state.running = false;
    state.abortController = null;
    updateStartButton();
  }
}

function friendlyError(error) {
  if (error instanceof LangflowError) {
    return error.message;
  }
  if (error instanceof TypeError) {
    return 'Could not reach the server. Check that Tailscale is connected on this device, that the server URL is correct, and that the Langflow CORS settings allow this site.';
  }
  return error?.message ?? 'An unexpected error occurred.';
}

function setRunStatus(status, detail) {
  elements.runStatus.textContent = status;
  elements.runDetail.textContent = detail;
}

function showProgress(visible) {
  elements.progressBar.hidden = !visible;
}

function setProgress(fraction) {
  elements.progressFill.style.width = `${Math.min(100, Math.max(0, fraction * 100))}%`;
}

function startTimer() {
  stopTimer();
  updateTimer();
  state.timerId = setInterval(updateTimer, 1000);
}

function stopTimer() {
  if (state.timerId !== null) {
    clearInterval(state.timerId);
    state.timerId = null;
  }
}

function updateTimer() {
  elements.runTimer.textContent = formatDuration(Date.now() - state.startedAt);
}

function formatDuration(milliseconds) {
  const totalSeconds = Math.floor(milliseconds / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

async function requestWakeLock() {
  try {
    if ('wakeLock' in navigator && !state.wakeLock) {
      state.wakeLock = await navigator.wakeLock.request('screen');
      state.wakeLock.addEventListener('release', () => {
        state.wakeLock = null;
      });
    }
  } catch {
    state.wakeLock = null;
  }
}

function releaseWakeLock() {
  if (state.wakeLock) {
    state.wakeLock.release().catch(() => {});
    state.wakeLock = null;
  }
}

function showResultSuccess(text) {
  state.resultText = text;
  elements.resultBanner.className = 'result-banner success';
  elements.resultTitle.textContent = 'Your write-up is ready';
  elements.resultContent.innerHTML = renderMarkdown(text);
  elements.resultRawWrap.hidden = true;
  setResultActionsVisible(true);
  showView('result');
}

function showResultFailure(message, details) {
  state.resultText = '';
  elements.resultBanner.className = 'result-banner error';
  elements.resultTitle.textContent = 'The workflow did not finish';
  elements.resultContent.textContent = message;
  if (details) {
    elements.resultRaw.textContent = typeof details === 'string'
      ? details
      : JSON.stringify(details, null, 2);
    elements.resultRawWrap.hidden = false;
  } else {
    elements.resultRawWrap.hidden = true;
  }
  setResultActionsVisible(false);
  showView('result');
}

function setResultActionsVisible(visible) {
  elements.btnCopy.hidden = !visible;
  elements.btnDownload.hidden = !visible;
  elements.btnShare.hidden = !visible || !navigator.share;
}

async function copyResult() {
  if (!state.resultText) {
    return;
  }
  try {
    await navigator.clipboard.writeText(state.resultText);
    showToast('Copied to clipboard');
  } catch {
    const textarea = document.createElement('textarea');
    textarea.value = state.resultText;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.append(textarea);
    textarea.select();
    const copied = document.execCommand('copy');
    textarea.remove();
    showToast(copied ? 'Copied to clipboard' : 'Copy failed — select the text manually');
  }
}

async function shareResult() {
  if (!state.resultText || !navigator.share) {
    return;
  }
  try {
    await navigator.share({ title: 'Interview write-up', text: state.resultText });
  } catch {
  }
}

function downloadResult() {
  if (!state.resultText) {
    return;
  }
  const blob = new Blob([state.resultText], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `interview-${timestamp()}.md`;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function timestamp() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return '';
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[unit]}`;
}

function showToast(message) {
  if (state.toastId !== null) {
    clearTimeout(state.toastId);
  }
  elements.toast.textContent = message;
  elements.toast.hidden = false;
  state.toastId = setTimeout(() => {
    elements.toast.hidden = true;
    state.toastId = null;
  }, 2600);
}
