const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function slugify(value) {
  const slug = String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/g, '');
  return slug || 'project';
}

export function outputNameFor(projectName, existingOutputCount) {
  const base = slugify(projectName);
  return existingOutputCount > 0 ? `${base}-v${existingOutputCount}.md` : `${base}.md`;
}

export function timestampForFilename(value) {
  const date = value instanceof Date ? value : new Date(value);
  const pad = (part) => String(part).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

export function exportFilenameFor(output) {
  const base = String(output.name ?? 'output.md').replace(/\.md$/i, '');
  return `${base}-${timestampForFilename(output.createdAt)}.md`;
}

export function formatBytes(bytes) {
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
  const digits = value >= 10 || Number.isInteger(value) ? 0 : 1;
  return `${value.toFixed(digits)} ${units[unit]}`;
}

export function fileTypeLabel(file) {
  const name = String(file?.name ?? '');
  const extension = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
  const labels = {
    txt: 'TEXT',
    md: 'MARKDOWN',
    markdown: 'MARKDOWN',
    csv: 'CSV',
    pdf: 'PDF',
    doc: 'DOCUMENT',
    docx: 'DOCUMENT',
    json: 'JSON',
    html: 'HTML',
    mp3: 'AUDIO',
    wav: 'AUDIO',
    m4a: 'AUDIO',
    aac: 'AUDIO',
    ogg: 'AUDIO',
    flac: 'AUDIO',
    mp4: 'VIDEO',
    mov: 'VIDEO',
    webm: 'VIDEO',
  };
  return labels[extension] ?? (extension ? extension.toUpperCase() : 'FILE');
}

function pad(value) {
  return String(value).padStart(2, '0');
}

function timeLabel(date) {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function dateLabel(date, includeYear = true) {
  return `${MONTHS[date.getMonth()]} ${date.getDate()}${includeYear ? `, ${date.getFullYear()}` : ''}`;
}

function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

export function formatOutputTimestamp(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return `${dateLabel(date)} · ${timeLabel(date)}`;
}

export function formatGeneratedTimestamp(value, now = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const dayDifference = Math.round((startOfDay(now) - startOfDay(date)) / 86400000);
  if (dayDifference === 0) {
    return `Generated today at ${timeLabel(date)}`;
  }
  if (dayDifference === 1) {
    return `Generated yesterday at ${timeLabel(date)}`;
  }
  return `Generated ${dateLabel(date)} at ${timeLabel(date)}`;
}

export function formatProjectUpdated(value, now = new Date()) {
  if (!value) {
    return 'No runs yet';
  }
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    return 'No runs yet';
  }
  const dayDifference = Math.round((startOfDay(now) - startOfDay(date)) / 86400000);
  if (dayDifference === 0) {
    return 'Updated today';
  }
  if (dayDifference === 1) {
    return 'Updated yesterday';
  }
  return `Updated ${dateLabel(date, date.getFullYear() !== now.getFullYear())}`;
}

export function newestFirst(a, b) {
  return String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? ''));
}
