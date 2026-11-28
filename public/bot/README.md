# ⚡ MR ALI MD — `/bot` Folder (`aligillani.dev/bot` & `aligillani.dev/bot/admin`)

Is **`bot`** folder ke andar **Pairing Website** aur **Admin Control Panel (`bot/admin/`)** dono ek sath mojood hain:

- **`https://aligillani.dev/bot`** → Pairing Website open hogi (`bot/index.html`)
- **`https://aligillani.dev/bot/admin`** → Admin Control Panel open hoga (`bot/admin/index.html`)

---

## 🛠️ Sirf 1 Shared Config File (`bot/config.js`)

Pairing Website (`/bot`) aur Admin Panel (`/bot/admin`) dono ek hi `bot/config.js` file use karte hain jisme aapka live Render URL pehle se set hai:

```js
window.BOT_CONFIG = {
  // 👇 AAPKA LIVE RENDER URL SET HAI 👇
  BACKEND_API_URL: "https://alixmd-7de8.onrender.com",

  BOT_NAME: "MR ALI MD",
  OWNER_NAME: "MR ALI",
  MAIN_WEBSITE_URL: "https://aligillani.dev",
  PAIRING_SITE_URL: "/bot",
  ADMIN_PANEL_URL: "./admin",
  WA_CHANNEL_URL: "https://whatsapp.com/channel/0029VaoRxGmJpe8lgCqT1T2h"
};
```

---

## 🚀 `aligillani.dev` Repo Me `bot` Folder Kaise Rakhein?

1. **Agar `aligillani.dev` HTML / CSS / Static website hai**:
   - Is **`bot`** folder ko seedha apni `aligillani.dev` repo ke **root** me rakh dein (`bot/index.html` aur `bot/admin/index.html`).
2. **Agar `aligillani.dev` Next.js, Vite, React, ya Astro par bani hai**:
   - Is **`bot`** folder ko apni `aligillani.dev` repo ke **`public/bot`** folder me rakh dein (`public/bot/index.html` aur `public/bot/admin/index.html`).
   - Agar aapki repo me SPA rewrite (`/(.*) -> /index.html`) laga ho to `vercel.json` me `/bot` aur `/bot/admin` ke liye ye rewrites add kar dein:
     ```json
     {
       "rewrites": [
         { "source": "/bot", "destination": "/bot/index.html" },
         { "source": "/bot/", "destination": "/bot/index.html" },
         { "source": "/bot/admin", "destination": "/bot/admin/index.html" },
         { "source": "/bot/admin/", "destination": "/bot/admin/index.html" }
       ]
     }
     ```
