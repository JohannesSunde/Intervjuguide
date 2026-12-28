import {
  addSourceFiles,
  createProject,
  deleteProject,
  getOutput,
  getProject,
  getSourceBlob,
  listOutputs,
  listProjects,
  listSources,
  loadSettings,
  removeSource,
  requestPersistentStorage,
  saveOutput,
  saveSettings,
  settingsComplete,
  storageStatus,
} from './storage.js';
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
import {
  exportFilenameFor,
  fileTypeLabel,
  formatBytes,
  formatGeneratedTimestamp,
  formatOutputTimestamp,
  formatProjectUpdated,
} from './model.js';

const $ = (id) => document.getElementById(id);

const elements = {
  btnHome: $('btn-home'),
  btnSettings: $('btn-settings'),
  views: {
    projects: $('view-projects'),
    workspace: $('view-workspace'),
    preview: $('view-preview'),
    newProject: $('view-new-project'),
    deleteProject: $('view-delete-project'),
    settings: $('view-settings'),
  },
  projectCount: $('project-count'),
  projectList: $('project-list'),
  projectsEmpty: $('projects-empty'),
  btnNewProject: $('btn-new-project'),
  workspaceTitle: $('workspace-title'),
  sourceList: $('source-list'),
  sourcesEmpty: $('sources-empty'),
  chooseFiles: $('choose-files'),
  fileInput: $('file-input'),
  btnRun: $('btn-run'),
  runLabel: $('run-label'),
  settingsHint: $('settings-hint'),
  hintOpenSettings: $('hint-open-settings'),
  runProgress: $('run-progress'),
  runStatus: $('run-status'),
  runDetail: $('run-detail'),
  progressBar: $('progress-bar'),
  progressFill: $('progress-fill'),
  runTimer: $('run-timer'),
  btnCancel: $('btn-cancel'),
  runError: $('run-error'),
  runErrorDetails: $('run-error-details'),
  runErrorRaw: $('run-error-raw'),
  outputList: $('output-list'),
  outputsEmpty: $('outputs-empty'),
  previewTitle: $('preview-title'),
  previewGenerated: $('preview-generated'),
  previewContent: $('preview-content'),
  btnShare: $('btn-share'),
  btnSave: $('btn-save'),
  newProjectForm: $('new-project-form'),
  projectName: $('project-name'),
  newProjectError: $('new-project-error'),
  btnCancelNew: $('btn-cancel-new'),
  deleteProjectName: $('delete-project-name'),
  deleteProjectCounts: $('delete-project-counts'),
  btnCancelDelete: $('btn-cancel-delete'),
  btnConfirmDelete: $('btn-confirm-delete'),
  settingsForm: $('settings-form'),
  setBaseUrl: $('set-base-url'),
  setFlowId: $('set-flow-id'),
  setFileNodeId: $('set-file-node-id'),
  setApiKey: $('set-api-key'),
  setTranscribe: $('set-transcribe'),
  setLanguage: $('set-language'),
  btnTest: $('btn-test'),
  testStatus: $('test-status'),
  storageStatusText: $('storage-status-text'),
  btnPersist: $('btn-persist'),
  btnCancelSettings: $('btn-cancel-settings'),
  toast: $('toast'),
};

const state = {
  settings: loadSettings(),
  view: null,
  currentProjectId: null,
  currentOutputId: null,
  currentProject: null,
  currentOutput: null,
  projects: [],
  sources: [],
  outputs: [],
  running: false,
  runningProjectId: null,
  abortController: null,
  wakeLock: null,
  timerId: null,
  startedAt: 0,
  runStatus: '',
  runDetail: '',
  runError: '',
  runErrorDetails: null,
  settingsReturnHash: '#/projects',
  toastId: null,
  renderVersion: 0,
};

init().catch((error) => {
  showToast(friendlyError(error));
});

async function init() {
  bindEvents();
  fillSettingsForm();
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  if (!location.hash) {
    history.replaceState(null, '', '#/projects');
  }
  await renderRoute();
  await updateStorageStatus();
}

function bindEvents() {
  window.addEventListener('hashchange', () => {
    renderRoute().catch((error) => showToast(friendlyError(error)));
  });

  elements.btnHome.addEventListener('click', () => navigate('#/projects'));
  elements.btnSettings.addEventListener('click', openSettings);
  elements.hintOpenSettings.addEventListener('click', openSettings);
  elements.btnNewProject.addEventListener('click', () => navigate('#/new'));

  elements.projectList.addEventListener('click', (event) => {
    const open = event.target.closest('button[data-project-id]');
    if (open) {
      navigate(`#/project/${encodeURIComponent(open.dataset.projectId)}`);
      return;
    }
    const remove = event.target.closest('button[data-delete-project-id]');
    if (remove) {
      if (state.running && state.runningProjectId === remove.dataset.deleteProjectId) {
        showToast('Wait for this project’s run to finish before deleting it.');
        return;
      }
      navigate(`#/project/${encodeURIComponent(remove.dataset.deleteProjectId)}/delete`);
    }
  });

  elements.fileInput.addEventListener('change', async () => {
    const files = Array.from(elements.fileInput.files ?? []);
    elements.fileInput.value = '';
    await addFilesToProject(files);
  });

  elements.sourceList.addEventListener('click', async (event) => {
    const button = event.target.closest('button[data-source-id]');
    if (!button || (state.running && state.runningProjectId === state.currentProjectId)) {
      return;
    }
    const source = state.sources.find((item) => item.id === button.dataset.sourceId);
    if (source && !window.confirm(`Remove ${source.name} from this project?`)) {
      return;
    }
    button.disabled = true;
    try {
      await removeSource(button.dataset.sourceId);
      await renderRoute();
      showToast('Source file removed');
    } catch (error) {
      button.disabled = false;
      showToast(friendlyError(error));
    }
  });

  elements.btnRun.addEventListener('click', startRun);
  elements.btnCancel.addEventListener('click', () => state.abortController?.abort());

  elements.outputList.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-output-id]');
    if (!button) {
      return;
    }
    navigate(`#/project/${encodeURIComponent(state.currentProjectId)}/output/${encodeURIComponent(button.dataset.outputId)}`);
  });

  elements.btnShare.addEventListener('click', shareCurrentOutput);
  elements.btnSave.addEventListener('click', saveCurrentOutput);

  elements.newProjectForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const name = elements.projectName.value.trim();
    if (!name) {
      showFormError(elements.newProjectError, 'Enter a project name.');
      return;
    }
    const submit = elements.newProjectForm.querySelector('button[type="submit"]');
    submit.disabled = true;
    try {
      const project = await createProject(name);
      navigate(`#/project/${encodeURIComponent(project.id)}`);
    } catch (error) {
      showFormError(elements.newProjectError, friendlyError(error));
      submit.disabled = false;
    }
  });
  elements.btnCancelNew.addEventListener('click', () => navigate('#/projects'));

  elements.btnCancelDelete.addEventListener('click', () => {
    navigate(`#/project/${encodeURIComponent(state.currentProjectId)}`);
  });
  elements.btnConfirmDelete.addEventListener('click', async () => {
    const projectId = state.currentProjectId;
    if (state.running && state.runningProjectId === projectId) {
      showToast('Wait for this project’s run to finish before deleting it.');
      return;
    }
    elements.btnConfirmDelete.disabled = true;
    try {
      await deleteProject(projectId);
      navigate('#/projects');
      showToast('Project and local outputs deleted');
    } catch (error) {
      elements.btnConfirmDelete.disabled = false;
      showToast(friendlyError(error));
    }
  });

  elements.settingsForm.addEventListener('submit', (event) => {
    event.preventDefault();
    saveSettingsFromForm();
  });
  elements.btnCancelSettings.addEventListener('click', closeSettings);
  elements.btnTest.addEventListener('click', testConnection);
  elements.btnPersist.addEventListener('click', async () => {
    const result = await requestPersistentStorage();
    await updateStorageStatus();
    showToast(result.persisted
      ? 'Persistent storage allowed'
      : 'Android did not grant persistent storage; keep the app installed and avoid clearing site data.');
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.running) {
      requestWakeLock();
    }
  });

  window.addEventListener('beforeunload', (event) => {
    if (state.running) {
      event.preventDefault();
      event.returnValue = '';
    }
  });
}

function currentHash() {
  return location.hash || '#/projects';
}

function navigate(hash) {
  const next = hash.startsWith('#') ? hash : `#${hash}`;
  if (currentHash() === next) {
    renderRoute().catch((error) => showToast(friendlyError(error)));
    return;
  }
  location.hash = next;
}

async function renderRoute() {
  const version = ++state.renderVersion;
  const path = currentHash().slice(1) || '/projects';

  if (path === '/settings') {
    showView('settings');
    fillSettingsForm();
    await updateStorageStatus();
    return;
  }

  if (path === '/new') {
    state.currentProjectId = null;
    state.currentOutputId = null;
    state.currentProject = null;
    state.currentOutput = null;
    showView('newProject');
    elements.newProjectForm.reset();
    elements.newProjectError.hidden = true;
    elements.newProjectForm.querySelector('button[type="submit"]').disabled = false;
    return;
  }

  const previewMatch = path.match(/^\/project\/([^/]+)\/output\/([^/]+)$/);
  if (previewMatch) {
    const projectId = decodeURIComponent(previewMatch[1]);
    const outputId = decodeURIComponent(previewMatch[2]);
    state.currentProjectId = projectId;
    state.currentOutputId = outputId;
    state.currentProject = null;
    state.currentOutput = null;
    showView('preview');
    elements.previewTitle.textContent = 'Loading…';
    elements.previewGenerated.textContent = '';
    elements.previewContent.replaceChildren();
    let project;
    let output;
    try {
      [project, output] = await Promise.all([getProject(projectId), getOutput(outputId)]);
    } catch (error) {
      if (version !== state.renderVersion) {
        return;
      }
      elements.previewTitle.textContent = 'Output unavailable';
      elements.previewGenerated.textContent = friendlyError(error);
      return;
    }
    if (version !== state.renderVersion) {
      return;
    }
    if (!project || !output || output.projectId !== projectId) {
      navigate(`#/project/${encodeURIComponent(projectId)}`);
      return;
    }
    state.currentProject = project;
    state.currentOutput = output;
    renderPreview();
    return;
  }

  const deleteMatch = path.match(/^\/project\/([^/]+)\/delete$/);
  if (deleteMatch) {
    const projectId = decodeURIComponent(deleteMatch[1]);
    if (state.running && state.runningProjectId === projectId) {
      showToast('Wait for this project’s run to finish before deleting it.');
      navigate(`#/project/${encodeURIComponent(projectId)}`);
      return;
    }
    state.currentProjectId = projectId;
    state.currentOutputId = null;
    state.currentProject = null;
    showView('deleteProject');
    elements.deleteProjectName.textContent = 'Loading…';
    elements.deleteProjectCounts.textContent = '';
    elements.btnConfirmDelete.disabled = true;
    const [project, sources, outputs] = await Promise.all([
      getProject(projectId),
      listSources(projectId),
      listOutputs(projectId),
    ]);
    if (version !== state.renderVersion) {
      return;
    }
    if (!project) {
      navigate('#/projects');
      return;
    }
    state.currentProject = project;
    elements.deleteProjectName.textContent = project.name;
    elements.deleteProjectCounts.textContent = `${sources.length} source${sources.length === 1 ? '' : 's'} · ${outputs.length} Markdown output${outputs.length === 1 ? '' : 's'}`;
    elements.btnConfirmDelete.disabled = false;
    return;
  }

  const workspaceMatch = path.match(/^\/project\/([^/]+)$/);
  if (workspaceMatch) {
    const projectId = decodeURIComponent(workspaceMatch[1]);
    const changedProject = state.currentProjectId !== projectId;
    state.currentProjectId = projectId;
    state.currentOutputId = null;
    state.currentOutput = null;
    state.currentProject = null;
    state.sources = [];
    state.outputs = [];
    if (changedProject) {
      state.runError = '';
      state.runErrorDetails = null;
    }
    showView('workspace');
    renderWorkspaceLoading();
    const project = await getProject(projectId);
    if (version !== state.renderVersion) {
      return;
    }
    if (!project) {
      navigate('#/projects');
      return;
    }
    const [sources, outputs] = await Promise.all([listSources(projectId), listOutputs(projectId)]);
    if (version !== state.renderVersion) {
      return;
    }
    state.currentProject = project;
    state.sources = sources;
    state.outputs = outputs;
    renderWorkspace();
    return;
  }

  state.currentProjectId = null;
  state.currentOutputId = null;
  state.currentProject = null;
  state.currentOutput = null;
  state.sources = [];
  state.outputs = [];
  showView('projects');
  elements.projectList.replaceChildren();
  elements.projectsEmpty.textContent = 'Loading projects…';
  elements.projectsEmpty.hidden = false;
  const projects = await listProjects();
  if (version !== state.renderVersion) {
    return;
  }
  state.projects = projects;
  renderProjects();
}

function showView(name) {
  state.view = name;
  const titles = {
    projects: 'Intervjuguide',
    workspace: 'Intervjuguide',
    preview: 'Intervjuguide',
    newProject: 'New project · Intervjuguide',
    deleteProject: 'Delete project · Intervjuguide',
    settings: 'Settings · Intervjuguide',
  };
  document.title = titles[name] ?? 'Intervjuguide';
  for (const [viewName, section] of Object.entries(elements.views)) {
    section.hidden = viewName !== name;
  }
  window.scrollTo(0, 0);
}

function renderWorkspaceLoading() {
  elements.workspaceTitle.textContent = 'Loading…';
  elements.sourceList.replaceChildren();
  elements.outputList.replaceChildren();
  elements.sourcesEmpty.textContent = 'Loading sources…';
  elements.sourcesEmpty.hidden = false;
  elements.outputsEmpty.textContent = 'Loading outputs…';
  elements.outputsEmpty.hidden = false;
  elements.btnRun.disabled = true;
  elements.runLabel.textContent = 'Run workflow';
  elements.runProgress.hidden = true;
  elements.runError.hidden = true;
  elements.runErrorDetails.hidden = true;
  elements.settingsHint.hidden = true;
  elements.chooseFiles.classList.add('disabled');
  elements.fileInput.disabled = true;
}

function openSettings() {
  if (state.view === 'settings') {
    return;
  }
  state.settingsReturnHash = currentHash();
  navigate('#/settings');
}

function closeSettings() {
  navigate(state.settingsReturnHash || '#/projects');
}

function makeElement(tag, className, text) {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function makeButton(className, text) {
  const button = makeElement('button', className, text);
  button.type = 'button';
  return button;
}

function makeImage(src, width, height) {
  const image = document.createElement('img');
  image.src = src;
  image.width = width;
  image.height = height;
  image.alt = '';
  return image;
}

function makeDivider() {
  return makeElement('div', 'divider');
}

function renderProjects() {
  elements.projectList.replaceChildren();
  elements.projectCount.textContent = `${String(state.projects.length).padStart(2, '0')} TOTAL`;
  elements.projectsEmpty.textContent = 'No projects yet. Create one to get started.';
  elements.projectsEmpty.hidden = state.projects.length > 0;

  state.projects.forEach((project, index) => {
    const row = makeElement('div', 'project-row');
    const open = makeButton('project-open');
    open.dataset.projectId = project.id;
    open.setAttribute('aria-label', `Open ${project.name}`);
    open.append(
      makeElement('span', 'project-index', String(index + 1).padStart(2, '0')),
      makeElement('span', 'project-summary'),
      makeImage('assets/figma/chevron.svg', 17, 17),
    );
    const summary = open.querySelector('.project-summary');
    summary.append(
      makeElement('span', 'project-name', project.name),
      makeElement('span', 'project-updated', formatProjectUpdated(project.lastRunAt)),
    );

    const remove = makeButton('icon-outline');
    remove.dataset.deleteProjectId = project.id;
    remove.setAttribute('aria-label', `Delete ${project.name}`);
    remove.append(makeImage('assets/figma/trash.svg', 17, 17));

    row.append(open, remove);
    elements.projectList.append(row, makeDivider());
  });
}

function renderWorkspace() {
  if (!state.currentProject) {
    return;
  }
  elements.workspaceTitle.textContent = state.currentProject.name;
  document.title = `${state.currentProject.name} · Intervjuguide`;
  renderSources();
  renderOutputs();
  updateRunUI();
}

function renderSources() {
  elements.sourceList.replaceChildren();
  elements.sourcesEmpty.textContent = 'No source files yet.';
  elements.sourcesEmpty.hidden = state.sources.length > 0;
  for (const source of state.sources) {
    const row = makeElement('div', 'file-row source-row');
    const details = makeElement('div', 'file-details');
    details.append(
      makeElement('p', 'file-name', source.name),
      makeElement('p', 'file-metadata', `${fileTypeLabel(source)}  /  ${formatBytes(source.size)}`),
    );
    details.querySelector('.file-name').title = source.name;

    const remove = makeButton('file-remove');
    remove.dataset.sourceId = source.id;
    remove.disabled = state.running && state.runningProjectId === state.currentProjectId;
    remove.setAttribute('aria-label', `Remove ${source.name}`);
    remove.append(makeImage('assets/figma/trash.svg', 17, 17));
    row.append(makeImage('assets/figma/file-workspace.svg', 18, 18), details, remove);
    elements.sourceList.append(row);
  }
}

function renderOutputs() {
  elements.outputList.replaceChildren();
  elements.outputsEmpty.textContent = 'No outputs yet. Run the workflow to create one.';
  elements.outputsEmpty.hidden = state.outputs.length > 0;
  for (const output of state.outputs) {
    const row = makeButton('file-row output-row');
    row.dataset.outputId = output.id;
    row.setAttribute('aria-label', `Open ${output.name}`);
    const details = makeElement('div', 'file-details');
    details.append(
      makeElement('p', 'file-name', output.name),
      makeElement('p', 'file-metadata', `MARKDOWN  /  ${formatBytes(output.size)}`),
    );
    row.append(
      makeImage('assets/figma/file-workspace.svg', 18, 18),
      details,
      makeElement('span', 'output-timestamp', formatOutputTimestamp(output.createdAt)),
    );
    elements.outputList.append(row);
  }
}

function updateRunUI() {
  const complete = settingsComplete(state.settings);
  const ownsRun = state.running && state.runningProjectId === state.currentProjectId;
  elements.btnRun.disabled = state.running || state.sources.length === 0 || !complete || !state.currentProject;
  elements.btnRun.classList.toggle('is-running', ownsRun);
  elements.runLabel.textContent = ownsRun
    ? 'Working…'
    : (state.outputs.length > 0 ? 'Rerun workflow' : 'Run workflow');
  elements.fileInput.disabled = ownsRun;
  elements.chooseFiles.classList.toggle('disabled', ownsRun);
  elements.chooseFiles.setAttribute('aria-disabled', String(ownsRun));
  elements.settingsHint.hidden = complete || state.running;
  elements.runProgress.hidden = !ownsRun;
  elements.runError.hidden = !state.runError;
  elements.runError.textContent = state.runError;
  elements.runErrorDetails.hidden = !state.runErrorDetails;
  if (state.runErrorDetails) {
    elements.runErrorRaw.textContent = typeof state.runErrorDetails === 'string'
      ? state.runErrorDetails
      : JSON.stringify(state.runErrorDetails, null, 2);
  }
  for (const button of elements.sourceList.querySelectorAll('button[data-source-id]')) {
    button.disabled = ownsRun;
  }
  updateRunStatus();
}

function updateRunStatus() {
  elements.runStatus.textContent = state.runStatus;
  elements.runDetail.textContent = state.runDetail;
  const hasProgress = state.running
    && state.runningProjectId === state.currentProjectId
    && state.runDetail !== ''
    && state.runStatus.startsWith('Uploading');
  elements.progressBar.hidden = !hasProgress;
}

function setRunStatus(status, detail, fraction = null) {
  state.runStatus = status;
  state.runDetail = detail;
  if (fraction !== null) {
    elements.progressFill.style.width = `${Math.min(100, Math.max(0, fraction * 100))}%`;
    state.runDetail = `${Math.round(fraction * 100)}% · ${detail}`;
  }
  updateRunStatus();
}

async function addFilesToProject(files) {
  if ((state.running && state.runningProjectId === state.currentProjectId) || !state.currentProjectId || files.length === 0) {
    return;
  }
  const projectId = state.currentProjectId;
  try {
    const added = await addSourceFiles(projectId, files);
    await renderRoute();
    showToast(added.length > 0
      ? `${added.length} source file${added.length === 1 ? '' : 's'} saved on this device`
      : 'Those files are already in this project');
  } catch (error) {
    showToast(friendlyError(error));
  }
}

async function sourceToFile(source) {
  const blob = await getSourceBlob(source.id);
  if (!blob) {
    throw new LangflowError(`The saved source file could not be loaded: ${source.name}`);
  }
  return new File([blob], source.name, {
    type: source.mimeType,
    lastModified: source.lastModified,
  });
}

async function startRun() {
  if (state.running) {
    return;
  }
  if (!settingsComplete(state.settings)) {
    openSettings();
    return;
  }

  const project = state.currentProject;
  const projectId = project?.id;
  const sources = [...state.sources];
  if (!project || state.currentProjectId !== projectId || sources.length === 0) {
    showToast('Choose at least one source file first.');
    return;
  }

  const settings = { ...state.settings };
  try {
    normalizeBaseUrl(settings.baseUrl);
  } catch (error) {
    showToast(friendlyError(error));
    return;
  }

  const controller = new AbortController();
  state.running = true;
  state.runningProjectId = projectId;
  state.abortController = controller;
  state.startedAt = Date.now();
  state.runError = '';
  state.runErrorDetails = null;
  updateRunUI();
  setRunStatus(
    `Uploading ${sources.length} file${sources.length === 1 ? '' : 's'}…`,
    'Every source is uploaded again for this run. Keep this app open until the output is saved.',
    0,
  );
  startTimer();
  requestWakeLock();

  let savedOutput = null;
  let completedText = null;
  try {
    const paths = await uploadFiles(settings.baseUrl, settings.apiKey, settings.flowId, sources, {
      signal: controller.signal,
      loadFile: sourceToFile,
      onProgress: (fraction) => {
        setRunStatus(
          `Uploading ${sources.length} file${sources.length === 1 ? '' : 's'}…`,
          'Every source is uploaded again for this run. Keep this app open until the output is saved.',
          fraction,
        );
      },
    });

    setRunStatus('Workflow running…', 'Keep this app open until the output is saved. Long recordings can take many minutes.');
    const body = await runWorkflow(
      settings.baseUrl,
      settings.apiKey,
      {
        flowId: settings.flowId,
        fileNodeId: settings.fileNodeId,
        filePaths: paths,
        transcribeAudio: settings.transcribeAudio,
        language: settings.language,
      },
      { signal: controller.signal },
    );
    const result = extractResult(body);
    if (!result.ok) {
      throw new LangflowError(result.message, { details: result.raw });
    }
    completedText = result.text;
    savedOutput = await saveOutput(projectId, completedText);
  } catch (error) {
    if (error.name === 'AbortError') {
      showToast('Cancelled');
    } else {
      const reason = friendlyError(error);
      const message = completedText !== null && !savedOutput
        ? `The workflow finished, but the output could not be saved: ${reason}`
        : reason;
      if (state.currentProjectId === projectId) {
        state.runError = message;
        state.runErrorDetails = error.details ?? null;
      }
      showToast(message);
    }
  } finally {
    stopTimer();
    releaseWakeLock();
    state.running = false;
    state.runningProjectId = null;
    state.abortController = null;

    if (savedOutput) {
      showToast('Output saved on this device');
      if (state.view === 'workspace' && state.currentProjectId === projectId) {
        navigate(`#/project/${encodeURIComponent(projectId)}/output/${encodeURIComponent(savedOutput.id)}`);
      } else if (state.view === 'workspace' || state.view === 'projects') {
        renderRoute().catch((error) => showToast(friendlyError(error)));
      }
    } else if (state.view === 'workspace') {
      renderRoute().catch((error) => showToast(friendlyError(error)));
    }
  }
}

function renderPreview() {
  const output = state.currentOutput;
  if (!output) {
    return;
  }
  document.title = `${output.name} · Intervjuguide`;
  elements.previewTitle.textContent = output.name;
  elements.previewGenerated.textContent = formatGeneratedTimestamp(output.createdAt);
  elements.previewContent.innerHTML = renderMarkdown(output.text);
}

async function shareCurrentOutput() {
  const output = state.currentOutput;
  if (!output) {
    return;
  }
  if (!navigator.share) {
    showToast('Sharing is not supported by this browser. Use Save Markdown instead.');
    return;
  }
  const file = new File([output.text], exportFilenameFor(output), { type: 'text/markdown;charset=utf-8' });
  try {
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ title: output.name, files: [file] });
    } else {
      await navigator.share({ title: output.name, text: output.text });
    }
  } catch (error) {
    if (error.name !== 'AbortError') {
      showToast('Could not open the Android share options.');
    }
  }
}

function saveCurrentOutput() {
  const output = state.currentOutput;
  if (!output) {
    return;
  }
  const blob = new Blob([output.text], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = exportFilenameFor(output);
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  showToast(`Downloading ${link.download}`);
}

function fillSettingsForm() {
  elements.setBaseUrl.value = state.settings.baseUrl;
  elements.setFlowId.value = state.settings.flowId;
  elements.setFileNodeId.value = state.settings.fileNodeId;
  elements.setApiKey.value = state.settings.apiKey;
  elements.setTranscribe.checked = state.settings.transcribeAudio;
  elements.setLanguage.value = state.settings.language;
  elements.testStatus.hidden = true;
}

function saveSettingsFromForm() {
  const baseUrl = elements.setBaseUrl.value.trim();
  const flowId = elements.setFlowId.value.trim();
  const fileNodeId = elements.setFileNodeId.value.trim();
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
  if (!fileNodeId) {
    showTestStatus('Enter the Read File node ID.', false);
    return;
  }
  if (!apiKey) {
    showTestStatus('Enter the API key.', false);
    return;
  }
  try {
    state.settings = saveSettings({
      baseUrl,
      flowId,
      fileNodeId,
      apiKey,
      transcribeAudio: elements.setTranscribe.checked,
      language: elements.setLanguage.value.trim(),
    });
  } catch (error) {
    showTestStatus(friendlyError(error), false);
    return;
  }
  closeSettings();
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
  elements.testStatus.className = `form-status ${ok === null ? 'pending' : (ok ? 'ok' : 'error')}`;
  elements.testStatus.hidden = false;
}

function showFormError(element, message) {
  element.textContent = message;
  element.hidden = false;
}

async function updateStorageStatus() {
  try {
    const status = await storageStatus();
    if (!status.supported) {
      elements.storageStatusText.textContent = 'Storage management is unavailable in this browser. Projects use IndexedDB when supported.';
      elements.btnPersist.hidden = true;
      return;
    }
    const usage = status.usage === null ? '' : ` ${formatBytes(status.usage)} used.`;
    elements.storageStatusText.textContent = status.persisted
      ? `Persistent storage is on.${usage} Projects, sources and outputs stay on this device.`
      : `Storage is best-effort and Android may clear it.${usage} Allow persistent storage to reduce that risk.`;
    elements.btnPersist.hidden = status.persisted;
  } catch {
    elements.storageStatusText.textContent = 'Could not read the storage status.';
    elements.btnPersist.hidden = false;
  }
}

function friendlyError(error) {
  if (error instanceof LangflowError) {
    return error.message;
  }
  if (error instanceof TypeError && /failed to fetch|networkerror|network request|load failed/i.test(error.message)) {
    return 'Could not reach the server. Check Tailscale, the server URL, and the Langflow CORS settings.';
  }
  return error?.message ?? 'An unexpected error occurred.';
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

function showToast(message) {
  if (state.toastId !== null) {
    clearTimeout(state.toastId);
  }
  elements.toast.textContent = message;
  elements.toast.hidden = false;
  state.toastId = setTimeout(() => {
    elements.toast.hidden = true;
    state.toastId = null;
  }, 3200);
}
