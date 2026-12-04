// Supabase connection for the theory app. The publishable key is designed to be public;
// access is controlled by row-level security on the theory_ tables (added in Phase 1).
// The project is shared with the keyboard app, so every table here is named theory_*.
window.THEORY_CONFIG = {
  supabaseUrl: 'https://hexqhmvnquaejjaygtpq.supabase.co',
  supabaseKey: 'sb_publishable_1O6OvPBkAk5GEbsofzYKDA_V-MT88Nr',
  // Shown on the progress screen so you can tell which version your phone is running.
  appVersion: 'v4.1 (phase 4, review)',
};
