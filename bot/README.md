# ⚡ MR ALI MD — `/bot` Folder for `aligillani.dev/bot`

Ye **`bot`** folder خاص طور پر aapki existing website **`aligillani.dev`** (jo GitHub + Vercel par hosted hai) ke liye banaya gaya hai. Isay apni `aligillani.dev` repo me add karne se **`https://aligillani.dev/bot`** par aapki Pairing Website open hogi.

---

## 🛠️ Step 1: Sirf 1 Jagah Apna Render Backend URL Lagayein (`bot/config.js`)

`bot/config.js` file open karein aur line 10 par apna Render.com (ya Railway/Koyeb) ka URL paste kar dein:

```js
window.BOT_CONFIG = {
  // 👇 SIRF YAHAN APNA RENDER URL PASTE KAREIN 👇
  BACKEND_API_URL: "https://your-bot-backend.onrender.com",

  BOT_NAME: "MR ALI MD",
  OWNER_NAME: "MR ALI",
  MAIN_WEBSITE_URL: "https://aligillani.dev",
  ADMIN_PANEL_URL: "https://your-admin-panel.vercel.app"
};
```

---

## 🚀 Step 2: `aligillani.dev` Repo Me `bot` Folder Kaise Rakhein?

Aapki `aligillani.dev` website jis framework par bhi bani ho, ye `bot` folder zero-build (ultra-lightweight) hai:

1. **Agar `aligillani.dev` HTML / CSS / Static website hai**:
   - Is **`bot`** folder ko seedha apni `aligillani.dev` repo ke **root** me rakh dein (`aligillani.dev/bot/index.html`).
2. **Agar `aligillani.dev` Next.js, Vite, React, ya Astro par bani hai**:
   - Is **`bot`** folder ko apni `aligillani.dev` repo ke **`public/bot`** folder me rakh dein (`public/bot/index.html`, `public/bot/config.js`, `public/bot/app.js`).
   - Agar SPA rewrite (`/(.*) -> /index.html`) laga ho to `vercel.json` me `/bot` ke liye ye chhota sa rewrite add kar dein:
     ```json
     {
       "rewrites": [
         { "source": "/bot", "destination": "/bot/index.html" },
         { "source": "/bot/", "destination": "/bot/index.html" }
       ]
     }
     ```

GitHub par push karte hi **`https://aligillani.dev/bot`** live ho jayega!
