# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is (למידת תאוריה)

An app Yarden built for his girlfriend to study for the Israeli driving theory test. It should help her learn and encourage her to keep studying. Same look and format as the keyboard app (יומן נגינה).

- Repo: yardenraz1-debug/theory-practice (public, which is fine). Hosted on GitHub Pages.
- She uses an iPhone (home-screen web app). Yarden tests on his Android.

## Rules

- UI is Hebrew, right-to-left, written to her in the feminine form.
- Must cost nothing. No Claude subscription and no paid API key linked to the app.
- Never ask Yarden to paste keys, passwords or secrets into the chat. Walk him through entering them himself.
- Work phase by phase, and stop after each one to explain how to test it on the phone.
- Test before every push: headless browser at phone size, no console errors.
- Write explanations in plain, simple language. Never use en or em dashes; use only the plain hyphen "-".

## Stack and running it

Plain static site: vanilla HTML/JS/CSS installable web app (PWA) with a service worker. No framework, no build step, no package manager, no test suite, no linter. To run it, serve the folder over HTTP (the service worker and `fetch('questions.json')` need it):

```bash
python3 -m http.server 8000
```

## Releasing a change

Every release bumps two things together, or phones keep the old version:
- `CACHE` in `sw.js` (e.g. `theory-practice-v6-6`)
- `appVersion` in `config.js` (e.g. `'v6.6 (look)'`), shown on the progress screen

Any new static file (image, font, script) must also be added to the `SHELL` list in `sw.js`, or it will not work offline. The service worker is network-first; the cache is only used offline. Fetches use `cache: 'no-cache'` / `'reload'` because GitHub Pages caches for 10 minutes.

Commit messages are short plain-English titles with a plain-language body describing what she sees.

## Architecture

Scripts load in order from `index.html`: `config.js`, then `sync.js`, then `app.js` (classic scripts sharing globals, not modules).

- `index.html` holds all screens as static markup (`[data-screen]` sections, toggled with `hidden`). Two inline scripts in `<head>` apply the theme and "look" (glass style, motion) from localStorage before first paint; they duplicate logic in `app.js` (`applyTheme`, `applyLook`), so change both together.
- `app.js` is the whole UI: screen switching (`showScreen`/`swapScreen`, with `DEEP_SCREENS` sliding in over the tabs), rendering functions per tab (`renderLearn`, `renderReview`, `renderProgress`, `renderMock`, `renderSettings`), quiz sessions, the mock exam (30 questions, 40 min, 26 to pass), explanations, chat, reminders, and `init()` at the bottom.
- State lives in localStorage under `theory-practice:*` keys. Progress is per name (`progressKey()`), shape `{ answers, days, exams, bookmarks, daily, settings }`. `saveView`/`restoreView` keep the current screen, scroll position and any in-progress quiz or exam (with its timer) in sessionStorage across refreshes.
- `sync.js` (`Sync` object): no login. Each name gets an 8-character sync code made on the first device; other devices enter it once. Progress is saved locally first, then merged with the cloud copy via `mergeProgress()`. When adding a field to progress, extend `mergeProgress` too or it will be dropped on sync.
- `questions.json`: `{ id, category, question, options[4], correct (0-based index), licences[], image }`.

## Content

- Source: the Ministry of Transport's official question bank from gov.il, 1802 questions (RSS and xlsx exports, cross-checked). Images use the official gov.il HTTPS links; a few missing ones are local in `images/`.
- Licence B is the default filter.
- Every question has a stored "why?" explanation written in advance (table `theory_explanations`), including general reminders such as sign colour meanings. About 586 picture-based explanations were never checked against the images. Yarden is okay with that.

## Features

- Learn / practice, jump to a question by number, mistakes and saved questions.
- Mock exam in the standard format, plus review mode with images and explanations.
- Home dashboard: daily goal ring, streak, 7-day bars, readiness score from exams, tips.
- Sync across devices through Supabase with the per-name sync code.
- Daily reminders: one at a time she chooses, and a second (e.g. 19:00) only if she hasn't met her daily goal. Notifications show only the app's name.
- "💬 לשאול את Gemini" chat under each explanation for follow-up questions. Uses Gemini's free tier (`GEMINI_API_KEY` as a function secret), 40 questions a day, falls back across free models with time limits. Only the question and what she types are sent.

## Server side (Supabase)

Server code is not in this repo; `supabase/README.md` describes it. The app shares the keyboard app's free Supabase project, so every table and function here is prefixed `theory_`. Don't touch the keyboard app's tables.

The client talks to it with plain `fetch`: REST RPCs (`theory_progress_sync`, `theory_push_save`, `theory_push_request_test`), the `theory_explanations` table, and the edge functions `theory-ask` (Gemini chat; sent as a plain-text POST to avoid a CORS preflight) and `theory-reminders` (web push, called every 5 minutes by pg_cron). The publishable key and VAPID public key in `config.js` are meant to be public; access control is row-level security plus sync-code checks in the RPCs. Secrets (VAPID private key, scheduler secret) live in Supabase Vault and function secrets.
