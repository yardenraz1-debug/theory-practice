# Server side of the theory app (Supabase project shared with the keyboard app)

- `theory_explanations`: stored "why?" explanations (read by everyone).
- `theory_progress`: each learner's progress, reached only through `theory_progress_sync`, which checks the name's sync code.
- `theory_push`: phones that turned on reminders, saved through `theory_push_save` (checks the sync code).
- Edge function `theory-reminders`: sends reminder notifications. The database scheduler (pg_cron job `theory-reminders`) calls it every 5 minutes with a secret header; `theory_push_claim_due` picks the reminders due now (first reminder at the chosen time, the second later, each only while today's goal is not reached) and marks them, so each is sent at most once a day.
- Keys (web push and the scheduler secret) are kept in Supabase Vault, not in this repo. Only the public web push key is in `config.js`.
- Edge function `theory-ask`: the in-app chat ("💬 לשאול את Gemini"). It checks the sync code and a daily cap (`theory_ask_begin`, table `theory_ask_usage`), adds the stored explanation, and asks Gemini (free tier) with the `GEMINI_API_KEY` function secret. The app sends a plain-text POST, so browsers send no CORS preflight.
