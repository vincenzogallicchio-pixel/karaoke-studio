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

## Nota legale
Scaricare da YouTube può violare i Termini di servizio della piattaforma e il diritto d'autore. Usa l'import da link solo per contenuti di cui hai i diritti o che sono distribuiti con licenza libera.
