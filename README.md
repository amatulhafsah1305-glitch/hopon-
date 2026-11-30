# HopOn?
## Live Demo

Try HopOn here: https://hopon-hyderabad.onrender.com/

Know before you hop on. 🚌

HopOn? is a voice-first bus route checker prototype for Hyderabad. Say the bus, your current stop and your destination to get a clear YES or NO. If the bus cannot take you directly, the app can suggest one transfer.

The interface supports English, Hindi, Telugu and Urdu selection. The selected language is used by browser speech recognition. With optional OpenAI credentials, recorded audio is sent with the corresponding language hint; transcription quality can still vary by speaker, microphone and provider. Route decisions always use deterministic JavaScript logic.

## Run locally

Requirements: Docker with Docker Compose, or Node.js 20+.

```sh
docker compose up --build
```

Open [http://localhost:3000](http://localhost:3000). To run without Docker:

```sh
node server.js
```

The app works without an API key. Browser speech recognition requires a supported browser (typically Chrome or Edge) and microphone permission. If speech recognition is unavailable, use a sample phrase. HTTPS or localhost is required by browsers for microphone access.

## Optional OpenAI features

Copy `.env.example` to `.env`, add a valid `OPENAI_API_KEY`, then start with:

```sh
docker compose --env-file .env up --build
```

OpenAI is optional and can add selected-language audio transcription and mixed-language text parsing. The language is sent as an API language hint; it requests a language but cannot guarantee perfect transcription. If cloud requests fail, route checks still fall back to deterministic rules for text already recognized by the browser. No key is needed for demo phrases or route logic.

Environment variables:

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP server port inside the container |
| `OPENAI_API_KEY` | empty | Enables optional OpenAI parsing and transcription |
| `OPENAI_MODEL` | `gpt-4o-mini` | Optional text parsing model |
| `OPENAI_TRANSCRIBE_MODEL` | `gpt-4o-transcribe` | Optional audio transcription model |

## Data and limitations

`routes.json` contains fictional sample bus routes and landmarks. The data is not official TGSRTC data. The app has no live tracking, service alerts, fares, directions verification or arrival times. If a destination is a landmark, the result explains that the bus reaches its associated stop and gives the sample walking distance to the landmark.

## Project files

- `server.js` — built-in Node HTTP server, parsing and deterministic route logic.
- `public/index.html` — responsive voice interface and visual design.
- `routes.json` — fictional route, stop, alias and landmark data.
- `Dockerfile`, `docker-compose.yaml` — container setup.
- `.env.example` — optional configuration reference.
