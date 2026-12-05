---
title: ALI-MD BOT
emoji: ⚡
colorFrom: green
colorTo: blue
sdk: docker
app_port: 7860
pinned: false
---

# ALI-MD BOT 🤖

A clean, modern, and simple WhatsApp Bot platform built with **React**, **TypeScript**, **Node.js + Express**, and **@whiskeysockets/baileys**.

---

## 🌟 Key Features

1. **Simple Website Interface**
   - Clean, mobile-responsive layout optimized for Android and desktop.
   - Minimalist dark navy background with blue and cyan accents.
   - Strictly contains only:
     - ALI-MD BOT title/logo
     - WhatsApp phone number input with country code
     - Single "Generate Pairing Code" button
     - Pairing code display area
     - Simple connection status
     - Short 4-step instructions explaining how to link WhatsApp
   - Zero clutter (no login, no dashboards, no start/stop buttons, no unnecessary cards).

2. **Real WhatsApp Pairing Authentication**
   - Direct pairing code generation using Baileys multi-device protocol with `makeCacheableSignalKeyStore`.
   - Resolves "Couldn't link device" errors by ensuring proper WebSocket handshakes and signal key caching.
   - Normalizes international numbers (E.164 format).
   - Generates and displays the real 8-character pairing code returned by WhatsApp servers.
   - Guards against duplicate simultaneous socket connections.
   - Persists session credentials safely in `./session/` outside public web directories.

3. **Automatic Bot Startup**
   - Once WhatsApp is authenticated and connected, the bot starts handling commands immediately and automatically.
   - No manual "Start Bot" button required.

4. **Working Commands**
   - All commands use the `.` prefix.
   - **`.menu`**: Displays the official ALI-MD command menu:
     ```text
     ╭━━━〔 ALI-MD BOT 〕━━━╮
     ┃
     ┃ 👋 Hello, User!
     ┃
     ┃ 🤖 Bot: ALI-MD
     ┃ ⚡ Status: Online
     ┃ 🔧 Prefix: .
     ┃
     ┣━━━〔 GENERAL 〕━━━
     ┃ .menu
     ┃ .alive
     ┃ .ping
     ┃ .runtime
     ┃ .owner
     ┃ .help
     ┃
     ╰━━━━━━━━━━━━━━━━━━╯
     ```
   - **`.alive`**: Replies with bot status and verification:
     ```text
     ╭━━━〔 ALI-MD BOT 〕━━━╮
     ┃
     ┃ ✅ ALI-MD IS ONLINE
     ┃
     ┃ 🤖 Bot: ALI-MD
     ┃ ⚡ Status: Running
     ┃ ❤️ WhatsApp: Connected
     ┃
     ╰━━━━━━━━━━━━━━━━━━━━╯
     ```
   - **`.ping`**: Calculates response latency (e.g. `🏓 Pong! Latency: 12ms`).
   - **`.runtime`**: Calculates actual bot process uptime (e.g. `⏱️ ALI-MD Runtime: 1h 24m 10s`).
   - **`.owner`**: Displays bot administrator details.
   - **`.help`**: Provides guidance on command usage.
   - **Loop Prevention**: Ignores its own outgoing messages (`fromMe`).
   - **Duplicate Suppression**: Prevents duplicate message processing via message ID caching.
   - Works seamlessly in both private 1-on-1 chats and group chats.

5. **Automatic Connection Welcome Message**
   - Automatically dispatches an official connection banner to the connected bot account as soon as the session opens:
     ```text
     ╭━━━〔 ALI-MD BOT 〕━━━╮
     ┃
     ┃ ✅ WhatsApp Connected!
     ┃
     ┃ Your bot is successfully
     ┃ connected.
     ┃
     ┃ 🤖 ALI-MD is ready!
     ┃
     ╰━━━━━━━━━━━━━━━━━━━━╯
     ```
   - Protected against sending duplicate messages during reconnections.

---

## 🛠 Project Structure

```text
├── package.json               # Dependencies and npm scripts
├── server.ts                  # Express backend entry point with Vite middleware
├── src/
│   ├── App.tsx                # Clean single-flow pairing dashboard
│   ├── index.css              # Tailwind styling and typography
│   ├── types.ts               # Shared TypeScript interfaces
│   ├── components/
│   │   ├── Navbar.tsx         # Simple header with logo and connection status
│   │   └── PairingSection.tsx # Phone input, pairing code, and link instructions
│   ├── bot/
│   │   ├── commands.ts        # Command parser (.menu, .alive, .ping, .runtime, etc.)
│   │   └── commands.test.ts   # Unit tests for bot commands
│   ├── utils/
│   │   ├── phone.ts           # Phone validation & code formatters
│   │   └── phone.test.ts      # Unit tests for phone parsing
│   └── server/
│       ├── whatsapp.ts        # Baileys WhatsApp client & connection manager
│       └── routes.ts          # REST API endpoints (/api/status, /api/pair, etc.)
└── session/                   # Ignored local auth session directory
```

---

## 🚀 Getting Started Locally

### 1. Install Dependencies
```bash
npm install
```

### 2. Run Unit Tests
```bash
npm test
```

### 3. Run Development Server
```bash
npm run dev
```
Open [http://localhost:3000](http://localhost:3000) in your browser.

---

## 📱 How to Link WhatsApp

1. On the web dashboard, enter your WhatsApp phone number with country code (e.g. `15551234567`).
2. Click **Generate Pairing Code**.
3. Copy the 8-character code shown on screen (e.g. `ABCD-1234`).
4. On your phone:
   - Open **WhatsApp**.
   - Tap **Settings** (iOS) or **⋮ More options** (Android).
   - Tap **Linked Devices** → **Link a Device**.
   - Tap **Link with phone number instead** at the bottom.
   - Enter the 8-character code.
5. The web dashboard will automatically update to:
   `"Connected Successfully! ✅"`
6. The bot will send you the automatic connection message and start listening for `.menu` and `.alive` commands automatically.

---

## 🌐 Production Deployment Guide

WhatsApp sockets require a persistent Node.js environment (not serverless functions like Vercel/Netlify) and a persistent disk volume to retain the `./session/` directory across server restarts.

### Option A: Railway / Render (Docker or Node.js with Volume)
1. Set build command:
   ```bash
   npm run build
   ```
2. Set start command:
   ```bash
   npm start
   ```
3. Attach a Persistent Volume to mount at `/app/session` so WhatsApp credentials persist between restarts.

### Option B: Linux VPS with PM2
1. Clone the repository and install dependencies:
   ```bash
   git clone <repo-url>
   cd ali-md-bot
   npm install
   npm run build
   ```
2. Start using PM2:
   ```bash
   pm2 start "npm start" --name ali-md-bot
   pm2 save
   pm2 startup
   ```

### Option C: Docker
```dockerfile
FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build
EXPOSE 3000
VOLUME ["/app/session"]
CMD ["npm", "start"]
```
Run with:
```bash
docker build -t ali-md-bot .
docker run -d -p 3000:3000 -v ali_session:/app/session --name ali-md ali-md-bot
```
