# ⚡ MR ALI MD — `/bot` Folder (`aligillani.dev/bot` & `aligillani.dev/bot/admin`)

Is **`bot`** folder ke andar **Pairing Website** aur **Admin Control Panel (`bot/admin/`)** dono ek sath mojood hain:

- **`https://aligillani.dev/bot`** → Pairing Website open hogi (`bot/index.html`)
- **`https://aligillani.dev/bot/admin`** → Admin Control Panel open hoga (`bot/admin/index.html`)

---

## 🛠️ Sirf 1 Shared Config File (`bot/config.js`)

Pairing Website (`/bot`) aur Admin Panel (`/bot/admin`) dono ek hi `bot/config.js` file use karte hain jisme aapka live Heroku URL pehle se set hai:

```js
window.BOT_CONFIG = {
  // 👇 AAPKA LIVE HEROKU URL SET HAI 👇
  BACKEND_API_URL: "https://aligillani-mdbot-50e58574e195.herokuapp.com",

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
   - Best zero-sync option: `vercel.json` me `/bot` aur `/bot/:path*` ko seedha `https://aligillani-mdbot-50e58574e195.herokuapp.com/bot/:path*` par proxy karein (bina `max-age` cache lagaye), taake har push ke baad `aligillani.dev/bot` turant update ho.
   - Ya agar static `public/bot` folder use kar rahe hain to har push par updated `bot/` folder copy karein aur `vercel.json` me ye rewrites add karein:
     ```json
     {
       "rewrites": [
         { "source": "/bot", "destination": "/bot/index.html" },
         { "source": "/bot/", "destination": "/bot/index.html" },
         { "source": "/bot/admin", "destination": "/bot/admin/index.html" },
         { "source": "/bot/admin/", "destination": "/bot/admin/index.html" },
         { "source": "/bot/create", "destination": "/bot/index.html" },
         { "source": "/bot/dashboard", "destination": "/bot/index.html" },
         { "source": "/bot/admindemohx", "destination": "/bot/index.html" },
         { "source": "/bot/pair/:slug*", "destination": "/bot/index.html" }
       ]
     }
     ```

