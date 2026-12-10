# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A Hebrew (RTL) installable PWA for studying for the Israeli driving theory test: 1802 official Ministry of Transport questions, learn/practice sessions, a timed mock exam, mistakes and saved questions, a daily goal with reminder notifications, and an in-app Gemini chat about a question. UI text addresses the learner in the feminine form; keep that in new strings.

Plain static site: vanilla JS, no framework, no build step, no package manager, no tests, no linter. To run it, serve the folder over HTTP (the service worker and `fetch('questions.json')` need it), e.g.:

```bash
python3 -m http.server 8000
```

## Releasing a change

Every user-visible change bumps two things together, so phones drop the old offline cache and show the new version:
- `CACHE` in `sw.js` (e.g. `theory-practice-v6-6`)
- `appVersion` in `config.js` (e.g. `'v6.6 (look)'`), shown on the progress screen

Any new static file (image, font, script) must also be added to the `SHELL` list in `sw.js`, or it will not work offline. The service worker is network-first; cache is only used offline.

Commit messages are short plain-English titles with a plain-language body describing what the user sees.

## Architecture

Scripts load in order from `index.html`: `config.js` → `sync.js` → `app.js` (classic scripts sharing globals, not modules).

- `index.html` holds all screens as static markup (`[data-screen]` sections, toggled with `hidden`). Two inline scripts in `<head>` apply the theme and "look" (glass style, motion) from localStorage before first paint; they duplicate logic in `app.js` (`applyTheme`, `applyLook`), so change both together.
- `app.js` is the whole UI: screen switching (`showScreen`/`swapScreen`, with `DEEP_SCREENS` sliding in over the tabs), rendering functions per tab (`renderLearn`, `renderReview`, `renderProgress`, `renderMock`, `renderSettings`), quiz sessions, the mock exam (30 questions, 40 min, 26 to pass), explanations, chat, reminders, and `init()` at the bottom.
- State lives in localStorage under `theory-practice:*` keys. Progress is per name (`progressKey()`), shape `{ answers, days, exams, bookmarks, daily, settings }`. `saveView`/`restoreView` keep the current screen and any in-progress quiz/exam in sessionStorage across refreshes.
- `sync.js` (`Sync` object): no login. Each name gets an 8-char sync code made on the first device; other devices enter it once. Progress is saved locally first, then merged with the cloud copy via `mergeProgress()`. When adding a field to progress, extend `mergeProgress` too or it will be dropped on sync.
- `questions.json`: `{ id, category, question, options[4], correct (0-based index), licences[], image }`. Images are mostly remote gov.il URLs; a few missing ones are local in `images/`.

## Server side (Supabase)

Server code is not in this repo; `supabase/README.md` describes it. The Supabase project is shared with another app ("keyboard app"), so every table/function here is prefixed `theory_`. The client talks to it with plain `fetch` to REST RPCs (`theory_progress_sync`, `theory_push_save`, `theory_push_request_test`), the `theory_explanations` table, and the edge functions `theory-ask` (Gemini chat; sent as plain-text POST to avoid a CORS preflight) and `theory-reminders` (web push, called by pg_cron). The publishable key and VAPID public key in `config.js` are meant to be public; access control is row-level security plus sync-code checks in the RPCs. Secrets live in Supabase Vault / function secrets.
