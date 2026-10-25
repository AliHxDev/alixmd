# 🚀 Ali-MD Pairing Portal (Vercel Frontend)

Welcome to the standalone **Ali-MD WhatsApp Bot Pairing Portal**! This frontend is designed specifically to be pushed to GitHub and hosted on **Vercel** with zero-configuration, while connecting to your **Render.com** backend where your Baileys bot and Admin Panel run.

---

## 🇵🇰 اردو گائیڈ (Urdu Step-by-Step Guide)

### 1️⃣ سٹیپ 1: رینڈر (Render.com) پر بیک اینڈ ہوسٹ کریں
1. اس مین بوٹ ریپوزٹری کو اپنے GitHub اکاؤنٹ میں اپلوڈ کریں۔
2. [Render.com](https://render.com) پر جائیں اور **New Web Service** منتخب کریں۔
3. اپنی GitHub repository سلیکٹ کریں۔
4. Render کی سیٹنگز:
   - **Build Command**: `npm install && npm run build`
   - **Start Command**: `npm start`
   - **Environment Variables**:
     - `NODE_ENV` = `production`
     - `PORT` = `10000`
     - `ADMIN_PASSWORD` = (اپنا پسندیدہ پاسورڈ رکھیں)
5. **Create Web Service** پر کلک کریں۔ رینڈر آپ کو ایک لائیو URL دے گا (مثلاً: `https://ali-md-bot.onrender.com`).
6. آپ کا **Admin Panel** اسی Render کے لنک پر اوپن ہوگا۔

---

### 2️⃣ سٹیپ 2: پیئرنگ ویب سائٹ کو GitHub اور Vercel پر ہوسٹ کریں
1. اس فولڈر (`vercel-pairing-site`) کو الگ GitHub ریپوزٹری میں پش کریں (یا ایڈمن پینل سے براہ راست ZIP ڈاؤنلوڈ کر کے GitHub میں اپلوڈ کریں)۔
2. [Vercel.com](https://vercel.com) پر جائیں اور **Add New Project** منتخب کریں۔
3. اپنی پیئرنگ سائٹ کی GitHub repository امپورٹ کریں۔
4. **Environment Variables** سیکشن میں یہ ویری ایبل شامل کریں:
   - **Key**: `VITE_BACKEND_URL`
   - **Value**: `https://ali-md-bot.onrender.com` (اپنا Render والا URL)
5. **Deploy** پر کلک کریں!
6. ورسل آپ کو چند سیکنڈ میں لائیو ڈومین دے دے گا (مثلاً: `https://ali-md-pair.vercel.app`).

---

### 3️⃣ سٹیپ 3: واٹس ایپ لنکنگ
1. یوزر آپ کی Vercel پیئرنگ سائٹ کھولے گا۔
2. اپنا نمبر انٹر کرے گا اور **Get Pairing Code** پر کلک کرے گا۔
3. سکرین پر 8 ہندسوں کا کوڈ آئے گا (مثلاً: `ABCD-EFGH`).
4. یوزر واٹس ایپ میں **Settings > Linked Devices > Link with phone number instead** میں جا کر یہ کوڈ درج کرے گا۔
5. واٹس ایپ کنیکٹ ہو جائے گا اور آپ کا بوٹ Render پر چلنا شروع ہو جائے گا!

---

## 🇬🇧 English Guide

### Deploying Frontend to Vercel:
1. Push this folder to a GitHub repository:
   ```bash
   git init
   git add .
   git commit -m "Ali-MD Pairing Site"
   git remote add origin https://github.com/YOUR_USERNAME/ali-md-pairing-site.git
   git push -u origin main
   ```
2. Go to [Vercel](https://vercel.com/new).
3. Import the repository.
4. Set Environment Variable:
   - `VITE_BACKEND_URL` = `https://your-render-service.onrender.com`
5. Click **Deploy**.

---

## ⚡ Features:
- 📱 Real-time 8-digit Baileys pairing code generator
- ⏱️ 60-second expiration bar & single-tap copy
- 🔄 Automatic polling & connection detection
- 🛡️ Direct link button to your Render Admin Panel
- 🟢 Live Render backend wake-up detector & health monitor
