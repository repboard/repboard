# Privacy Policy — LiftTrace

**Last updated:** May 24, 2026

## Overview

LiftTrace is a self-hosted weightlifting and training tracker. Your data is stored on **your own server** — not on our servers, not in the cloud, and not shared with third parties.

## Data Collection

### What LiftTrace stores on YOUR server:
- Workout logs (exercises, sets, reps, weights, RPE, warm-ups, supersets, free-text notes)
- Body stats (weight, body composition, custom metrics) and progress trends
- Custom exercises with uploaded images / GIFs / videos
- Imported workout history from Strong / Hevy / FitNotes / Jefit
- Radio settings (station presets, library server credentials)
- AI chat history (if Trace is enabled)
- User account information (username, email, avatar)
- App settings and preferences

### What LiftTrace does NOT collect:
- We do not operate any central server that receives your data
- We do not collect analytics, telemetry, or usage statistics
- We do not serve advertisements
- We do not sell, share, or transmit your data to third parties
- We do not use tracking cookies or fingerprinting
- We do not load fonts, scripts, or styles from a CDN; the page is served entirely by your instance

## Third-Party Services

LiftTrace connects to the following external services **only when you explicitly enable them**:

- **GitHub.** Update checks, off until you turn them on: setup asks, and Settings, Updates can change it at any time. When on, your server asks github.com for the latest release every few hours, so you hear about new features, fixes and security updates. Nothing about you, your instance or your data is sent. Set `UPDATE_CHECK=off` to keep it off whatever the setting says.
- **wger / free-exercise-db / exercisedb** — Exercise library data, fetched once at server startup to seed the local exercise table. Subject to each project's respective terms.
- **Radio Browser** ([radio-browser.info](https://www.radio-browser.info/)) — Internet radio station discovery, queried when you browse stations in the Radio tab.
- **Subsonic / Jellyfin / Plex / Emby** — Music library sources for the Radio player. You connect to your own self-hosted server with your own credentials; LiftTrace stores those credentials encrypted on your server.
- **OIDC providers (Authentik, Keycloak, Google, etc.)** — If admins configure OIDC SSO, sign-in is delegated to your chosen identity provider. Client secrets are stored encrypted at rest.
- **AI providers (Claude / OpenAI / Gemini / OpenAI-compatible)** — If Trace is enabled, your conversation and relevant workout context is sent to the AI provider you choose. Subject to their respective privacy policies. Your API key is stored on your server, not ours. The "OpenAI Compatible" provider (Ollama, LM Studio, DeepSeek, Groq, etc.) connects directly from the browser to the endpoint you configure — LiftTrace never sees those requests.
- **Push notification services (Gotify / ntfy / Apprise)** — If configured, notification content (rest timer alerts, goal reminders) is sent to your self-hosted push server.

## Data Retention

Your data is retained on your server until you delete it. You can:
- Delete individual workouts, exercises, or custom exercises at any time
- Export all your data via JSON export or full backup (ZIP)
- Delete your account and all associated data
- Wipe the database entirely

## Children's Privacy

LiftTrace is not directed at children under 13. We do not knowingly collect data from children.

## Changes to This Policy

This privacy policy may be updated from time to time. Changes will be noted in the changelog.

## Contact

For privacy questions, open an issue at [github.com/traceapps/lifttrace](https://github.com/traceapps/lifttrace).
