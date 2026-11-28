---
title: Karaoke Studio
emoji: 🎤
colorFrom: pink
colorTo: purple
sdk: docker
app_port: 3000
pinned: false
---

# 🎤 Karaoke Studio

Webapp karaoke self-hosted: importa un brano (link o file), scrivi e sincronizza il testo, cambia tonalità ed esporta il file modificato.

## Funzioni
- **Import da link** (YouTube e altri siti supportati da `yt-dlp`) come video MP4 o MP3. Se il video ha sottotitoli, vengono importati come base del testo.
- **Upload** di MP3, WAV, M4A, FLAC, MP4, MKV, MOV (drag & drop).
- **Editor testo karaoke**: scrivi/incolla il testo, sincronizza ogni verso con *Invio* durante la riproduzione, ritocca i tempi (±0,1 s, "imposta ad ora", sposta tutto), importa/esporta `.lrc`.
- **Palco**: testo con riempimento progressivo, versi successivi, countdown, schermo intero, video sullo sfondo.
- **Tonalità**: da −12 a +12 semitoni senza cambiare velocità (ffmpeg + Rubber Band, formanti preservate).
- **Export**: MP3 trasposto, MP4 con video originale + audio trasposto, testo `.lrc`.

Scorciatoie: `Spazio` play/pausa · `Invio` tap sync · `←/→` ±5 s.

## Avvio locale
Requisiti: Node 20+, `ffmpeg` con rubberband, `yt-dlp`.
```bash
npm install
npm start          # http://localhost:3000
```

## Docker (consigliato per l'online)
```bash
APP_PASSWORD=sceglila docker compose up -d --build
```
I brani vengono salvati nel volume `/data`.

## Variabili d'ambiente
| Variabile | Default | Descrizione |
|---|---|---|
| `PORT` | 3000 | porta HTTP |
| `DATA_DIR` | `./data` | dove salvare brani e testi |
| `APP_PASSWORD` | vuota | se impostata, chiede una password (HTTP Basic) |
| `MAX_UPLOAD_MB` | 300 | dimensione massima file |

## Hosting
Serve un server con disco persistente (niente hosting "serverless"): ad es. Railway, Render (con disco), Fly.io (volume) o una VPS (Hetzner, DigitalOcean) con Docker. Nessun database necessario: ogni brano è una cartella con `meta.json` e i file audio.

## Deploy gratuito su Hugging Face Spaces
1. Crea uno Space su huggingface.co/new-space con SDK **Docker** (template *Blank*), nome `karaoke-studio`.
2. Crea un token con permesso *Write* su huggingface.co/settings/tokens.
3. Nel repository GitHub, in *Settings → Secrets and variables → Actions*, aggiungi il secret `HF_TOKEN` (il token) e la variabile `HF_SPACE` (es. `tuonome/karaoke-studio`).
4. A ogni push su `main` la GitHub Action `.github/workflows/hf-deploy.yml` aggiorna lo Space.

Nota: sul piano gratuito i brani si cancellano quando lo Space si riavvia.

## Cookie YouTube
Se YouTube risponde "Sign in to confirm you're not a bot", esporta i cookie del browser (estensione *Get cookies.txt LOCALLY*) e caricali dal link **🍪 Cookie YouTube** nella home. Per renderli permanenti su Render: *Environment → Secret Files* con nome `cookies.txt` (letto da `/etc/secrets/cookies.txt`, oppure dal percorso in `YTDLP_COOKIES_FILE`).

## Nota legale
Scaricare da YouTube può violare i Termini di servizio della piattaforma e il diritto d'autore. Usa l'import da link solo per contenuti di cui hai i diritti o che sono distribuiti con licenza libera.
