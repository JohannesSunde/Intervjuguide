const STORAGE_KEY = 'interview-studio:settings:v1';

const DEFAULTS = {
  baseUrl: '',
  flowId: '75144173-de7e-40dd-8ff9-5188d0e33918',
  apiKey: '',
  transcribeAudio: true,
  language: '',
};

export function loadSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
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
  localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
  return merged;
}

export function settingsComplete(settings) {
  return Boolean(settings.baseUrl && settings.flowId && settings.apiKey);
}
