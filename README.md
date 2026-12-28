# Intervjuguide

A static, installable web app (PWA) for your phone. Create projects, keep their
source recordings and documents on the device, run them through your **Langflow**
workflow, and retain every Markdown output with a timestamp.

## Architecture

- **Hosting:** GitHub Pages, static files only, no runtime dependencies or build step.
- **Design:** five mobile views rebuilt from the Figma file: Projects, Project
  workspace, Markdown preview, New project, and Delete project. A header gear
  opens the Langflow and storage settings.
- **Data path:** the browser talks **directly to your Langflow server** over
  Tailscale. Source audio and documents do not pass through a third-party server.
- **Credentials:** server URL, flow ID, Read File node ID, API key, and
  transcription defaults are stored in the browser's `localStorage`. Nothing
  secret is committed to this repository.
- **Projects and outputs:** IndexedDB database `intervjuguide` stores project
  metadata, source metadata, source blobs, output metadata, and Markdown text.
  Metadata and large content are separate so project lists do not load every
  audio file or output into memory.
- **Lazy uploads:** a run reads one saved source blob at a time and uploads every
  source again, including on **Rerun workflow**. It does not reuse the previous
  run's server paths.
- **Output history:** every successful result is saved automatically before the
  preview opens. The first output is `<project>.md`; later outputs are
  `<project>-v1.md`, `<project>-v2.md`, and so on. Each record has an ISO
  timestamp displayed in the output list and preview.
- **Share and Save:** **Share** invokes `navigator.share`, including the Markdown
  file when the browser supports file sharing (text fallback otherwise).
  **Save Markdown** downloads a separate `.md` copy whose filename includes the
  output timestamp, normally to Android Downloads.
- **Langflow access:** API calls live in [`js/langflow.js`](js/langflow.js). The
  client targets **Langflow 1.14.1** and supports the documented response shapes.

## Prerequisites (one-time, on the Langflow server)

Your phone and the Langflow server must both be on your Tailscale tailnet, and
Langflow must be reachable over **HTTPS**. Browsers block plain-HTTP API calls
from an HTTPS page such as GitHub Pages.

### HTTPS via Tailscale Serve

On a normal Linux host running Langflow on port 8862:

```bash
sudo tailscale serve --bg :8862
tailscale serve status    # shows the HTTPS URL
```

On umbrelOS, run the Tailscale CLI inside its container over SSH, then use the
HTTPS URL from `tailscale serve status` as the app's server URL. If port 443 is
already occupied, use a custom port, for example:

```bash
docker exec <container> tailscale serve --bg --https=8443 http://localhost:8862
```

### Allow the app's origin in Langflow CORS

Set **`LANGFLOW_CORS_ORIGINS`** to a comma-separated list of origins, without
paths or trailing slashes:

```bash
LANGFLOW_CORS_ORIGINS="https://<you>.github.io"
```

Restart Langflow after changing it. Langflow 1.14.x may default to `*`, but an
explicit origin is safer for a server that processes private recordings.

### Restrict access with Tailscale ACLs (recommended)

Limit which devices/users can reach the Langflow port, and keep Langflow
authentication enabled. Use a dedicated API key for this app so it can be rotated
or revoked independently.

## Deploy to GitHub Pages

1. Push and merge to `main`.
2. In the repository, choose **Settings → Pages → Source: GitHub Actions**.
3. `.github/workflows/pages.yml` runs `npm test`, stages the app including
   `assets/`, and deploys to Pages.

The app lives at `https://<you>.github.io/<repo>/`.

## Using the app on Android

1. Install Tailscale, log in, and connect.
2. Open the Pages URL in Chrome and choose **Add to Home screen** / **Install app**.
3. Tap the header **gear**. Enter the Langflow HTTPS URL, flow ID, Read File node
   ID (default `File-L7Q5d`), and API key. Set the transcription defaults and tap
   **Test connection** if desired.
4. In **On-device storage**, tap **Allow persistent storage** and confirm that
   Android reports persistent storage is on. This reduces eviction risk but does
   not protect data from uninstalling the PWA or clearing site data.
5. Tap **New project**, enter a name, and create it.
6. Tap **Choose files** to add any sources the flow supports. Files are saved in
   IndexedDB immediately. Use a row's trash button to remove a source; removal
   asks for confirmation.
7. Tap **Run workflow**. After at least one output exists, the button becomes
   **Rerun workflow**. Every run reuploads all current sources and saves a new
   timestamped output; previous outputs are not overwritten.
8. Tap an output to preview it. Use **Share** for Android's share sheet or
   **Save Markdown** to download a timestamped copy.
9. The project-list trash button opens Delete project. Deletion permanently
   removes the **local** project, source blobs, and outputs. Files already
   uploaded to Langflow remain on the server; the app does not issue remote
   deletes.

### Long-running workflow limitation

Keep the PWA open, preferably in the foreground, until the output is saved. The
app requests a screen wake lock when available and warns before unloading during
a run. Android can still terminate a background page. The current Langflow
client waits for one HTTP response and has no orphaned-run resume/reconciliation
flow, so a page killed mid-run must be rerun. Save failures are reported rather
than silently discarded.

## Langflow API calls used

Against the documented flow, whose input is the **Read File** node
(`File-L7Q5d` by default):

1. `POST {base}/api/v1/files/upload/{flow_id}` — one request per source,
   multipart field **`file`**, header `x-api-key`. The response's `file_path`
   values are collected for that run only.
2. `POST {base}/api/v2/workflows` — JSON body:

   ```json
   {
     "flow_id": "<flow id>",
     "input_value": "",
     "tweaks": {
       "File-L7Q5d": {
         "path": ["<uploaded file paths>"],
         "transcribe_audio": true,
         "transcription_language": "no"
       }
     }
   }
   ```

   The node ID is configurable in Settings if the flow is rebuilt.
3. The result reader accepts `output.text`, output maps, and common nested
   array-shaped `outputs` responses. Failed runs and responses without text are
   shown as errors instead of being saved as Markdown.

If an upload fails with HTTP 413, raise `LANGFLOW_MAX_FILE_SIZE_UPLOAD` (MB) and
restart Langflow. Verify with one short recording first.

## Security and privacy notes

- The API key is stored only in this browser profile's `localStorage` and sent
  only to the configured Langflow server.
- Projects, sources, and outputs are origin-scoped IndexedDB data on the device.
  They are not included in the public repository or Pages artifact.
- The app ships no third-party scripts, analytics, runtime CDNs, or remote font
  requests. Figma SVG assets are served locally; fonts use system fallbacks.
- The service worker caches only the app shell. Cross-origin Langflow API
  requests always go directly to the network.
- Local deletion does not delete server-side Langflow uploads.

## Development

No packages or build step are required. Node 18+ runs the logic tests and the
local static server:

```bash
npm test
npm run serve
```

Open `http://127.0.0.1:8080`. For a real IndexedDB integration check, open
`http://127.0.0.1:8080/tests/storage.browser.html`. The page creates and deletes
its own test project and reports metadata-only reads, lazy blob loading,
timestamped output retention, and cascading local deletion. The `tests/` and
`scripts/` directories are not included in the Pages deployment.

### Files

| Path | Purpose |
| --- | --- |
| `index.html` | Projects, workspace, preview, forms, delete, and settings views |
| `css/styles.css` | Mobile-first Figma styling and safe-area layout |
| `js/app.js` | Hash router, UI controller, and run state machine |
| `js/storage.js` | Settings plus normalized IndexedDB persistence |
| `js/model.js` | Filenames, timestamps, file labels, and formatting |
| `js/langflow.js` | Lazy uploads, workflow requests, and response parsing |
| `js/markdown.js` | HTML-escaping Markdown renderer |
| `assets/figma/` | Local SVG assets downloaded from the design |
| `sw.js` / `manifest.webmanifest` | Offline shell and Android install metadata |
| `scripts/serve.mjs` | Dependency-free local static server |
| `tests/` | Node logic tests and the browser IndexedDB test page |
| `.github/workflows/pages.yml` | Test and GitHub Pages deployment |
