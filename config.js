// Supabase connection for the theory app. The publishable key is designed to be public;
// access is controlled by row-level security on the theory_ tables (added in Phase 1).
// The project is shared with the keyboard app, so every table here is named theory_*.
window.THEORY_CONFIG = {
  supabaseUrl: 'https://hexqhmvnquaejjaygtpq.supabase.co',
  supabaseKey: 'sb_publishable_1O6OvPBkAk5GEbsofzYKDA_V-MT88Nr',
  // Shown on the progress screen so you can tell which version your phone is running.
  // Public key for reminder notifications (the private key stays on the server).
  vapidPublicKey: 'BEIin8gJSuC3_a7CgXYOtd5s9ON5ewZSp5nd0vwDwXFkgLZ6Xfv5VbxD8kjRyq6Th_AaIrqaVQywrtCPVq6U4yE',
  appVersion: 'v6.1 (reminders)',
};
