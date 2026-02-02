# SEOS — How to Run (from clone to API keys)

This repo contains **three runnable parts**:

- **Mobile app (Expo / React Native)** in the repo root
- **Jaundice detection API (Python / Flask)** in `jaundice/`
- **Voice agent web app (Next.js)** in `seos-care-voice-agent/`

You can run them independently, but the best demo is:
1) start the Python API, 2) start the Expo app, 3) optionally start the Next.js voice agent.

---

## Prerequisites

### Required
- **Git**
- **Node.js 18+** (recommended: latest LTS)
- **Python 3.8+** (recommended: 3.10+)

### Recommended
- **Expo Go** installed on your phone (for quickest mobile testing)
- Android Studio Emulator or iOS Simulator (if you prefer emulators)

---

## 1) Clone the repository

```bash
git clone <YOUR_REPO_URL>
cd SEOS
```

---

## 2) Environment variables / API keys

There are **two separate env files**:

- **Mobile app (Expo)** reads a root `.env` file using `EXPO_PUBLIC_...` variables
- **Next.js voice agent** reads `seos-care-voice-agent/.env.local`

### 2A) Mobile app env (`.env` in repo root)

Create a file at:

```
SEOS/.env
```

Example:

```env
# Jaundice Detection API base URL
# - Emulator: http://localhost:5000 usually works
# - Physical phone: use your computer's LAN IP (example below)
EXPO_PUBLIC_JAUNDICE_API_URL=http://localhost:5000

# Google Places API key (for "Find Pediatricians")
# NOTE: This still runs on-device, so this key will be present in the app bundle.
# For production, move Places queries to a backend to keep the key private/restricted.
EXPO_PUBLIC_GOOGLE_MAPS_API_KEY=YOUR_GOOGLE_PLACES_API_KEY

# OpenAI key used by mobile voice chat + optional on-device RAG embeddings
EXPO_PUBLIC_OPENAI_API_KEY=YOUR_OPENAI_API_KEY

# Optional: which embedding model the mobile on-device RAG uses
EXPO_PUBLIC_OPENAI_EMBEDDING_MODEL=text-embedding-3-small
```

#### If running the Expo app on a physical phone
`localhost` will point to the phone, not your PC. You must set:

```env
EXPO_PUBLIC_JAUNDICE_API_URL=http://YOUR_PC_IP:5000
```

To find your PC IP on Windows:

```bash
ipconfig
```

Look for **IPv4 Address** (often `192.168.x.x`).

### 2B) Next.js voice agent env (`seos-care-voice-agent/.env.local`)

Create a file at:

```
SEOS/seos-care-voice-agent/.env.local
```

Example:

```env
# Server-side OpenAI key (required for realtime-token + RAG + validator)
OPENAI_API_KEY=YOUR_OPENAI_API_KEY

# Optional: embeddings model used by the Next.js RAG endpoint
OPENAI_EMBEDDING_MODEL=text-embedding-3-small

# Optional: model used by the /api/validate safety gate
OPENAI_VALIDATE_MODEL=gpt-4.1-mini
```

---

## 3) Start the Jaundice Detection API (Python / Flask)

The mobile app’s `Video Consultation` screen calls this API.

### 3A) Install Python dependencies

From repo root:

```bash
cd jaundice
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
```

### 3B) Run the server

```bash
python api_server.py
```

It should start on:
- `http://localhost:5000`

### 3C) Quick health check (optional)

Open in a browser:
- `http://localhost:5000/health`

Expected JSON:
```json
{"status":"healthy","service":"jaundice-detection-api"}
```

> Note: the YOLO model `yolo11n.pt` is expected in the repo root (it is already present in this repo).

---

## 4) Start the Mobile App (Expo)

From repo root:

```bash
npm install
npm start
```

Then:
- **Expo Go (phone)**: scan the QR code
- **Android emulator**: press `a`
- **Web**: press `w` (not all native features work on web)

### What to test
- Home → **Video Consultation**
  - Camera opens
  - Tap **Start Analysis**
  - It should call the Python API `/health` and `/detect`
- Home → **Cry Analysis**
  - Record a short clip
  - See an analysis result + optional voice chat
- Home → **Find Pediatricians**
  - Requires location permission

---

## 5) Start the Voice Agent Web App (Next.js)

This is a separate web app in `seos-care-voice-agent/`.

```bash
cd seos-care-voice-agent
npm install
npm run dev
```

Open the printed local URL (usually `http://localhost:3000`).

### What to test
- Click **Start Voice**
  - It calls `POST /api/realtime-token` (server uses `OPENAI_API_KEY`)
  - Browser connects to OpenAI Realtime using an ephemeral key
- Ask a question
  - The agent can call `POST /api/rag` and show citations

---

## Troubleshooting

### “Network request failed” in mobile video consultation
- The phone cannot reach `http://localhost:5000`.
- Fix: set `EXPO_PUBLIC_JAUNDICE_API_URL=http://YOUR_PC_IP:5000` in `SEOS/.env`
- Restart Expo (`npm start`) so env changes are picked up.

### API works on PC but not on phone
- Ensure your PC firewall allows inbound connections to Python on port `5000`.
- Ensure phone + PC are on the same Wi‑Fi network.
- Ensure Flask is running on host `0.0.0.0` (this repo’s `api_server.py` defaults to `0.0.0.0`).

### Missing OpenAI key
- Mobile voice chat / RAG: set `EXPO_PUBLIC_OPENAI_API_KEY` in `SEOS/.env`
- Next.js voice agent: set `OPENAI_API_KEY` in `SEOS/seos-care-voice-agent/.env.local`

### Missing Google Places key (pediatrician search)
- Set `EXPO_PUBLIC_GOOGLE_MAPS_API_KEY` in `SEOS/.env`
- Restart Expo (`npm start`) after changing env files.

---

## Security notes (important)

- **Do not commit** `.env` or `.env.local` files.
- The pediatrician finder uses the **Google Places API key from env**. Because it runs in the mobile client, treat it as **public** and restrict it (HTTP referrer restrictions won’t apply to mobile; prefer Android/iOS app restrictions or move calls server-side for real deployments).

