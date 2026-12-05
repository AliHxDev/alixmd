#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# ALI-MD BOT — Oracle Cloud Always Free (Ubuntu 22.04/24.04)
# Supports BOTH 1GB VM.Standard.E2.1.Micro (auto 2GB Swap) & 24GB A1.Flex
# One-Command Production Installer (Node.js 22 + FFmpeg + PM2 + Free HTTPS SSL)
# ==============================================================================

DOMAIN="${1:-}"
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_NAME="alimd-bot"
TOTAL_RAM_MB="$(free -m | awk '/^Mem:/{print $2}')"
TOTAL_RAM_MB="${TOTAL_RAM_MB:-1024}"

echo "============================================================"
echo "  ⚡ ALI-MD BOT — Oracle Cloud Always-Free Setup"
echo "============================================================"
echo "  📁 App Directory : $APP_DIR"
echo "  🧠 Detected RAM  : ${TOTAL_RAM_MB} MB"

# 0. Auto-create 2GB Swap on 1GB-2GB instances (e.g., VM.Standard.E2.1.Micro) so Vite build & runtime never OOM
if [ "$TOTAL_RAM_MB" -le 2048 ]; then
  if ! swapon --show | grep -q '/swapfile'; then
    echo ""
    echo "[0/6] Detected ${TOTAL_RAM_MB}MB RAM (E2.1.Micro) — creating 2GB Swap RAM for smooth builds & 24/7 stability..."
    sudo fallocate -l 2G /swapfile 2>/dev/null || sudo dd if=/dev/zero of=/swapfile bs=1M count=2048
    sudo chmod 600 /swapfile
    sudo mkswap /swapfile
    sudo swapon /swapfile
    if ! grep -q '^/swapfile ' /etc/fstab; then
      echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
    fi
    sudo sysctl vm.swappiness=20 >/dev/null 2>&1 || true
    echo "✅ 2GB Swap enabled!"
  else
    echo "✅ 2GB Swap already active."
  fi
fi

# Choose optimal Node heap & PM2 restart ceiling for detected RAM
if [ "$TOTAL_RAM_MB" -ge 20000 ]; then
  NODE_HEAP_MB=16384
  PM2_MAX_MEM="20G"
  SEMI_SPACE_FLAG=""
elif [ "$TOTAL_RAM_MB" -ge 8000 ]; then
  NODE_HEAP_MB=8192
  PM2_MAX_MEM="10G"
  SEMI_SPACE_FLAG=""
elif [ "$TOTAL_RAM_MB" -ge 3000 ]; then
  NODE_HEAP_MB=2560
  PM2_MAX_MEM="3200M"
  SEMI_SPACE_FLAG="--max-semi-space-size=16"
else
  NODE_HEAP_MB=768
  PM2_MAX_MEM="900M"
  SEMI_SPACE_FLAG="--max-semi-space-size=16"
fi

# 1. System packages (git, curl, ffmpeg, build tools, ufw/iptables)
echo ""
echo "[1/6] Installing system dependencies (curl, git, ffmpeg, build-essential)..."
sudo apt-get update -y
sudo apt-get install -y curl git ffmpeg build-essential ca-certificates gnupg debian-keyring debian-archive-keyring apt-transport-https

# 2. Install Node.js 22 LTS (required for built-in node:sqlite + Baileys v7)
echo ""
echo "[2/6] Installing Node.js 22 LTS..."
if ! command -v node >/dev/null 2>&1 || [ "$(node -v | sed 's/v//' | cut -d. -f1)" -lt 22 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi
echo "✅ Node version: $(node -v) | npm version: $(npm -v)"

# 3. Install PM2 (24/7 Process Guardian with Auto-Restart on Reboot)
echo ""
echo "[3/6] Installing PM2 24/7 Process Manager..."
if ! command -v pm2 >/dev/null 2>&1; then
  sudo npm install -g pm2
fi

# 4. Install dependencies & build frontend/bot bundle
echo ""
echo "[4/6] Installing bot dependencies & building production bundle..."
cd "$APP_DIR"
npm install --no-audit --no-fund
NODE_OPTIONS="--max-old-space-size=1536" npm run build
mkdir -p "$APP_DIR/data"

# 5. Open Oracle Ubuntu OS Firewall ports (80, 443, 3000)
echo ""
echo "[5/6] Opening Ubuntu firewall ports (80, 443, 3000)..."
if command -v iptables >/dev/null 2>&1; then
  sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT 2>/dev/null || true
  sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT 2>/dev/null || true
  sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 3000 -j ACCEPT 2>/dev/null || true
  sudo netfilter-persistent save 2>/dev/null || true
fi
if command -v ufw >/dev/null 2>&1 && sudo ufw status | grep -q "Status: active"; then
  sudo ufw allow 80/tcp || true
  sudo ufw allow 443/tcp || true
  sudo ufw allow 3000/tcp || true
fi

# 6. Start ALI-MD Bot with PM2 (Auto-tuned V8 Heap for detected Oracle RAM)
echo ""
echo "[6/6] Starting ALI-MD BOT via PM2 (Heap: ${NODE_HEAP_MB}MB | Restart Limit: ${PM2_MAX_MEM})..."
pm2 delete "$APP_NAME" 2>/dev/null || true
NODE_ENV=production \
PORT=3000 \
ORACLE_CLOUD=true \
pm2 start "npx tsx --max-old-space-size=${NODE_HEAP_MB} ${SEMI_SPACE_FLAG} --expose-gc server.ts" \
  --name "$APP_NAME" \
  --cwd "$APP_DIR" \
  --max-memory-restart "${PM2_MAX_MEM}" \
  --time

pm2 save
sudo env PATH=$PATH:/usr/bin pm2 startup systemd -u "$USER" --hp "$HOME" >/dev/null 2>&1 || true

# Optional: Install Caddy for Automatic Free HTTPS SSL
PUBLIC_IP="$(curl -4 -sS --max-time 5 https://api.ipify.org || hostname -I | awk '{print $1}')"
HTTPS_DOMAIN="$DOMAIN"
if [ -z "$HTTPS_DOMAIN" ] && [ -n "$PUBLIC_IP" ]; then
  HTTPS_DOMAIN="$(echo "$PUBLIC_IP" | tr '.' '-').sslip.io"
fi

if [ -n "$HTTPS_DOMAIN" ]; then
  echo ""
  echo "[Bonus] Setting up automatic free HTTPS SSL via Caddy for: https://${HTTPS_DOMAIN}"
  if ! command -v caddy >/dev/null 2>&1; then
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
    sudo apt-get update -y
    sudo apt-get install -y caddy
  fi
  sudo tee /etc/caddy/Caddyfile >/dev/null <<EOF
${HTTPS_DOMAIN} {
    reverse_proxy 127.0.0.1:3000
}
EOF
  sudo systemctl enable caddy >/dev/null 2>&1 || true
  sudo systemctl restart caddy || true
fi

echo ""
echo "============================================================"
echo "  ✅ ALI-MD BOT IS NOW LIVE 24/7 ON ORACLE CLOUD!"
echo "============================================================"
echo "  🌐 Direct IP URL  : http://${PUBLIC_IP}:3000"
if [ -n "$HTTPS_DOMAIN" ]; then
  echo "  🔒 Free HTTPS URL : https://${HTTPS_DOMAIN}"
  echo "  🩺 Health Check   : https://${HTTPS_DOMAIN}/api/health"
fi
echo ""
echo "  📌 Useful PM2 Commands:"
echo "     pm2 status          -> Check bot status & RAM"
echo "     pm2 logs alimd-bot  -> View live bot logs"
echo "     pm2 restart alimd-bot -> Restart bot anytime"
echo "============================================================"
