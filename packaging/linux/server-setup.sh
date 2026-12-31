#!/usr/bin/env bash
# Dung may chu Ubuntu 24.04 de chay bot Long Linh (Lightsail / VPS bat ky).
# Chay bang user thuong co quyen sudo:  bash server-setup.sh [branch]
# Khong chua bi mat nao: .env chep rieng sau. Database: postgres-setup.sh (PostgreSQL ngay tren may nay).
set -euo pipefail

REPO="https://github.com/chison2022/longlinh.git"
BRANCH="${1:-main}"
APP="/opt/longlinh"
LOGS="/var/log/longlinh"
SERVICE_USER="longlinh"

say() { printf '\n== %s ==\n' "$1"; }

say "Cap nhat he thong"
sudo apt-get update -y
sudo apt-get upgrade -y
sudo apt-get install -y curl git ca-certificates logrotate

say "Swap 1GB (RAM 1GB, luc ve anh bang thanh vien can them)"
if ! swapon --show | grep -q '/swapfile'; then
  sudo fallocate -l 1G /swapfile
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile
  sudo swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
  sudo sysctl -w vm.swappiness=10
  grep -q '^vm.swappiness' /etc/sysctl.conf || echo 'vm.swappiness=10' | sudo tee -a /etc/sysctl.conf >/dev/null
fi

say "Node.js 24"
if ! command -v node >/dev/null || [ "$(node -v | cut -c2-3)" != "24" ]; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi
node -v

say "User he thong $SERVICE_USER"
id "$SERVICE_USER" >/dev/null 2>&1 || sudo useradd --system --create-home --home-dir "/home/$SERVICE_USER" --shell /usr/sbin/nologin "$SERVICE_USER"

say "Ma nguon ($BRANCH)"
if [ -d "$APP/.git" ]; then
  sudo -u "$SERVICE_USER" git -C "$APP" fetch --all
  sudo -u "$SERVICE_USER" git -C "$APP" checkout "$BRANCH"
  sudo -u "$SERVICE_USER" git -C "$APP" pull --ff-only
else
  sudo mkdir -p "$APP"
  sudo chown "$SERVICE_USER:$SERVICE_USER" "$APP"
  sudo -u "$SERVICE_USER" git clone --branch "$BRANCH" "$REPO" "$APP"
fi
sudo -u "$SERVICE_USER" npm --prefix "$APP" ci --omit=dev

say "Thu muc log"
sudo mkdir -p "$LOGS"
sudo chown "$SERVICE_USER:$SERVICE_USER" "$LOGS"
sudo tee /etc/logrotate.d/longlinh >/dev/null <<EOF
$LOGS/*.log {
  daily
  rotate 14
  compress
  missingok
  notifempty
  copytruncate
  su $SERVICE_USER $SERVICE_USER
}
EOF

say "Dich vu systemd"
sudo tee /etc/systemd/system/longlinh.service >/dev/null <<EOF
[Unit]
Description=Long Linh Discord bot
After=network-online.target postgresql.service
Wants=network-online.target

[Service]
Type=simple
User=$SERVICE_USER
WorkingDirectory=$APP
Environment=NODE_ENV=production
Environment=LONGLINH_LOG_DIR=$LOGS
Environment=TZ=Asia/Ho_Chi_Minh
ExecStart=/usr/bin/node $APP/app.js
Restart=always
RestartSec=5
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=$LOGS
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable longlinh

cat <<'DONE'

== Xong phan may chu ==
Con lai (xem docs/DEPLOY-LINUX.md):
  1. scp .env len /tmp, roi sudo install -o longlinh -g longlinh -m 600 /tmp/env.new /opt/longlinh/.env
  2. bash /opt/longlinh/packaging/linux/postgres-setup.sh   (database ngay tren may nay, ghi PG_URL vao .env)
  3. TAT moi bot khac dang chay cung token
  4. sudo systemctl start longlinh && journalctl -u longlinh -f
DONE
