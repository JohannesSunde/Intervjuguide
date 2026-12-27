# Interview Studio

A static, installable web app (PWA) for your phone: upload any number of interview
recordings plus optional documents, run them through your **Langflow** workflow
("Intervjuguide"), and get back a finished text you can review, copy, share or
download as Markdown.

## Architecture

- **Hosting:** GitHub Pages (static files only, no build step, no dependencies).
- **Data path:** the browser on your phone talks **directly to your Langflow
  server** over Tailscale. Interview audio and documents never touch any third
  party — they travel point-to-point inside your WireGuard tunnel.
- **Credentials:** server URL, flow ID and API key are entered once in the app's
  Settings and stored in the phone browser's `localStorage`. Nothing secret is
  committed to this repository.
- **Langflow access:** all API calls live in [`js/langflow.js`](js/langflow.js),
  so if your Langflow version expects different endpoints, that one file is the
  only place to adjust. The client is verified against the **Langflow 1.14.1**
  source.

## Prerequisites (one-time, on the Langflow server)

Your phone and the Langflow server must both be on your Tailscale tailnet, and
Langflow must be reachable over **HTTPS** — browsers block plain-HTTP API calls
from an HTTPS page like GitHub Pages.

### 1. HTTPS via Tailscale Serve

On a normal Linux host running Langflow on port 8862:

```bash
sudo tailscale serve --bg :8862
tailscale serve status    # shows the HTTPS URL, https://<machine>.<tailnet>.ts.net
```

**On umbrelOS 1.x (Tailscale + Langflow as App Store apps):** the Tailscale app
UI has no terminal, so run the CLI inside the Tailscale container over SSH:

```bash
ssh umbrel@umbrel.local        # or ssh umbrel@100.80.68.102; password = your Umbrel password

# Find the Tailscale container name:
docker ps --format '{{.Names}}' | grep -i tailscale

# Confirm which address reaches Langflow from the host:
curl -s http://localhost:8862/health        # should print "ok"

# Start the HTTPS proxy (replace <container> with the name from above):
docker exec <container> tailscale serve --bg http://localhost:8862
docker exec <container> tailscale serve status
```

If the dashboard already occupies port 443 and serve fails with "address
already in use", use a custom port instead:

```bash
docker exec <container> tailscale serve --bg --https=8443 http://localhost:8862
```

Use the URL from `tailscale serve status` as the **server URL** in the app.
The setting persists across reboots; to undo: `tailscale serve reset` (in the
same container). If certificate provisioning complains, enable **HTTPS
Certificates** in the Tailscale admin console (DNS tab).

### 2. Allow the app's origin in Langflow CORS

The variable is **`LANGFLOW_CORS_ORIGINS`** (comma-separated list of origins,
no paths or trailing slashes):

```bash
LANGFLOW_CORS_ORIGINS="https://<you>.github.io"
```

- **Langflow 1.14.x defaults to `*`,** so the app may work without this step.
  Setting it explicitly is recommended: the Langflow docs warn that the
  allow-all default is a security risk in production.
- **umbrelOS 2.0:** right-click the Langflow app → **Settings → Environment
  variables** → add the variable → restart the app.
- **umbrelOS 1.x:** SSH in, then edit the app's compose file and restart:

  ```bash
  ls ~/umbrel/app-data | grep -i langflow     # note the exact folder name
  nano ~/umbrel/app-data/langflow/docker-compose.yml
  # under the Langflow service's "environment:" section, add:
  #   - LANGFLOW_CORS_ORIGINS=https://<you>.github.io
  ~/umbrel/scripts/app restart langflow
  ```

  Caveat: on umbrelOS 1.x, app updates can overwrite manual compose edits, so
  re-check this after updating the Langflow app.

### 3. Restrict access with Tailscale ACLs (recommended)

Limit which devices/users can reach the Langflow port in your tailnet's ACL
policy, so only your own devices can hit the API. Keep Langflow authentication
enabled (API key required) rather than auto-login.

## Deploy to GitHub Pages

1. Push this repository to GitHub and merge to `main`.
2. In the repo: **Settings → Pages → Source: "GitHub Actions"**.
3. The included workflow (`.github/workflows/pages.yml`) deploys on every push
   to `main`. Your app lives at `https://<you>.github.io/<repo>/`.

## Using the app on your phone

1. Install Tailscale on the phone, log in, and connect.
2. Open the Pages URL in the browser. Optionally use **Add to Home Screen** to
   install it as a standalone app.
3. Open **Settings** (gear icon): enter the Langflow HTTPS URL, the flow ID
   (pre-filled with `75144173-de7e-40dd-8ff9-5188d0e33918`) and your API key.
   Tap **Test connection** to verify reachability, key and flow.
4. Back on the main screen: tap the upload area, choose any number of audio
   files and documents, toggle **Transcribe audio** if needed, and tap
   **Start workflow**.
5. Wait for the run (the app shows upload progress and elapsed time and tries to
   keep the screen awake). Keep the page open — long transcriptions can take
   many minutes. Cancelling stops waiting for the result; the workflow may still
   finish on the server.
6. Review the result, then **Copy**, **Share** or **Download .md**.

## Langflow API calls used (verified against Langflow 1.14.1)

Against flow `75144173-de7e-40dd-8ff9-5188d0e33918`, whose input is the
**Read File** node (`File-L7Q5d`) rather than a chat input:

1. `POST {base}/api/v1/files/upload/{flow_id}` — **one request per file**,
   multipart form with the field name **`file`** (singular), header `x-api-key`.
   The 1.14.1 endpoint rejects other field names and accepts a single file per
   request. Response: `{"flow_id": "...", "file_path": "..."}` — the app collects
   the `file_path` values.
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
3. The response is read from `output.text`; if that is null, the app falls back
   to the `outputs` map. A run with `status: "failed"` (still HTTP 200) shows
   the `errors` array in the app.

**Verify with one short recording first.** If your Langflow version differs,
adjust `js/langflow.js` (`uploadFiles`, `runWorkflow`, `FILE_NODE_ID`).

**If an upload fails with HTTP 413,** the recording exceeds Langflow's upload
size limit: raise `LANGFLOW_MAX_FILE_SIZE_UPLOAD` (MB) and restart Langflow.

## Security notes

- The API key never appears in the repository, in URLs, or in logs; it is stored
  only in `localStorage` on your device and sent only to your Langflow server.
- The GitHub Pages site is public, but it contains no secrets and no data. All
  interview content flows directly between your phone and your server over
  Tailscale.
- `localStorage` is origin-scoped: any script running on the Pages origin could
  read it. This app ships no third-party scripts, no CDNs and no analytics —
  keep it that way.
- Use a dedicated Langflow API key for the app so it can be rotated or revoked
  independently.
- The service worker caches only the app shell (HTML/CSS/JS/icons) on your
  device; API requests always go to the network.

## Development

No build step and no dependencies. To run locally:

```bash
python3 -m http.server 8080   # then open http://localhost:8080
```

`http://localhost` is allowed as a server URL for local development; anything
else must be HTTPS.

Run the logic tests (Node 18+):

```bash
npm test
```

### Files

| Path | Purpose |
| --- | --- |
| `index.html` | All views (upload, settings, run, result) |
| `css/styles.css` | Mobile-first styling |
| `js/app.js` | UI controller and run state machine |
| `js/langflow.js` | Langflow API client (upload, run, response parsing) |
| `js/storage.js` | Settings persistence in `localStorage` |
| `js/markdown.js` | Small, HTML-escaping Markdown renderer for results |
| `sw.js` / `manifest.webmanifest` | PWA offline shell and install metadata |
| `icons/` | App icons (SVG + PNG, incl. maskable) |
| `tests/` | Node test runner tests for the pure logic |
| `.github/workflows/pages.yml` | GitHub Pages deployment |
