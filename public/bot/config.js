// ============================================================================
// ⚡ MR ALI MD — UNIFIED CONFIG FOR aligillani.dev/bot & aligillani.dev/bot/admin
// ============================================================================
// 👇 HEROKU BACKEND URL (Leave empty "" when hosted directly on Heroku for 0ms speed) 👇
// ============================================================================

window.BOT_CONFIG = {
  // 1️⃣ Live Heroku Backend URL (aligillani.dev/bot calls this; direct Heroku visits auto-use same-origin):
  BACKEND_API_URL: "https://ais-dev-zv4mwbzltopzxjubqbmign-527408117252.asia-east1.run.app",

  // 2️⃣ Branding & Navigation Links:
  BOT_NAME: "MR ALI MD",
  OWNER_NAME: "MR ALI",
  MAIN_WEBSITE_URL: "https://aligillani.dev",
  PAIRING_SITE_URL: "/bot",
  ADMIN_PANEL_URL: "./admin",
  WA_CHANNEL_URL: "https://whatsapp.com/channel/0029VaoRxGmJpe8lgCqT1T2h"
};

// Alias for Admin Panel (/bot/admin) so both share this single config file
window.ADMIN_CONFIG = window.BOT_CONFIG;
