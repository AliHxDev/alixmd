// ============================================================================
// ⚡ MR ALI MD — UNIFIED CONFIG FOR aligillani.dev/bot & aligillani.dev/bot/admin
// ============================================================================
// 👇 SIRF IS 1 JAGAH APNA RENDER BACKEND URL SET HAI (PAIRING + ADMIN DONO KE LIYE) 👇
// ============================================================================

window.BOT_CONFIG = {
  // 1️⃣ Live Render.com Backend URL:
  BACKEND_API_URL: "https://alixmd-7de8.onrender.com",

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
