# 🛡️ MR ALI MD — Standalone Admin Panel (For Separate Vercel Hosting)

Ye **`admin-panel`** folder aap alag se Vercel par host kar sakte hain. Ye ultra-lightweight hai aur seedha aapke Render.com wale Bot Backend se connect hota hai.

---

## 🛠️ Step 1: Sirf 1 Jagah Apna Render Backend URL Lagayein (`admin-panel/config.js`)

`admin-panel/config.js` open karein aur line 10 par apna Render URL paste kar dein:

```js
window.ADMIN_CONFIG = {
  // 👇 SIRF YAHAN APNA RENDER URL PASTE KAREIN 👇
  BACKEND_API_URL: "https://your-bot-backend.onrender.com",

  BOT_NAME: "MR ALI MD",
  PAIRING_SITE_URL: "https://aligillani.dev/bot"
};
```

---

## 🚀 Step 2: Vercel Par Host Karein

1. Is **`admin-panel`** folder ko ek alag GitHub repo me push karein (ya Vercel project me Root Directory = `admin-panel` select karein).
2. Vercel par **Deploy** dabayein — zero-build hone ki wajah se 3 seconds me deploy ho jayega!
3. Apne Render wale `ADMIN_PASSWORD` (default: `admin123`) se login karein aur bot ko mukammal control karein.
