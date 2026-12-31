#!/usr/bin/env bash
# Cai PostgreSQL ngay tren may chu Lightsail cho bot Long Linh (thay cho Aiven).
# Chay SAU server-setup.sh, bang user thuong co quyen sudo:  bash postgres-setup.sh
# - Cai PostgreSQL cua Ubuntu (24.04 = ban 16), chi nghe localhost, chinh nho cho may 1 GB RAM.
# - Tao user + database "longlinh". Moi lan chay dat mat khau ngau nhien MOI va ghi PG_URL vao /opt/longlinh/.env
#   (bo PG_CA / PG_CA_PEM: DB cung may, khong can TLS). Ban .env cu luu o /var/backups/longlinh-env (chi root doc duoc).
# - Sao luu pg_dump moi dem 03:30, giu 14 ban, o /var/backups/longlinh.
# Bang duoc bot tu tao luc chay lan dau (db/schema.sql). Chay lai script khong mat du lieu: database da co thi giu nguyen.
set -euo pipefail

APP="/opt/longlinh"
ENV_FILE="$APP/.env"
ENV_BACKUPS="/var/backups/longlinh-env"
DB="longlinh"
ROLE="longlinh"
BACKUPS="/var/backups/longlinh"

say() { printf '\n== %s ==\n' "$1"; }

say "Cai PostgreSQL"
sudo apt-get update -y
sudo apt-get install -y postgresql openssl
sudo systemctl enable --now postgresql
PGVER="$(ls /etc/postgresql | sort -V | tail -1)"
echo "PostgreSQL $PGVER"

say "Chinh cho may nho (1 GB RAM), chi nghe localhost"
CONF="/etc/postgresql/$PGVER/main/conf.d/longlinh.conf"
WANT="$(cat <<'EOF'
listen_addresses = 'localhost'
max_connections = 30
shared_buffers = 96MB
effective_cache_size = 256MB
work_mem = 4MB
maintenance_work_mem = 32MB
timezone = 'UTC'
EOF
)"
if [ "$(sudo cat "$CONF" 2>/dev/null || true)" != "$WANT" ]; then
  printf '%s\n' "$WANT" | sudo tee "$CONF" >/dev/null
  echo "Cau hinh moi: khoi dong lai PostgreSQL (bot dang chay se mat ket noi vai giay roi tu noi lai)."
  sudo systemctl restart postgresql
else
  echo "Cau hinh da dung, khong khoi dong lai."
fi
for _ in $(seq 1 30); do sudo -u postgres pg_isready -q && break; sleep 1; done

say "User va database $DB"
PASSWORD="$(openssl rand -hex 24)"
# Mat khau di qua stdin (printf la lenh co san cua bash: khong nam tren dong lenh, khong vao log cua sudo).
{
  printf '\\set pw %s\n' "$PASSWORD"
  cat <<'SQL'
select format('create role %I login', :'role') where not exists (select 1 from pg_roles where rolname = :'role') \gexec
select format('alter role %I with login password %L', :'role', :'pw') \gexec
SQL
} | sudo -u postgres psql -v ON_ERROR_STOP=1 -q -v role="$ROLE"
if [ "$(sudo -u postgres psql -tAc "select 1 from pg_database where datname = '$DB'")" != 1 ]; then
  sudo -u postgres createdb -O "$ROLE" "$DB"
fi

say "Ghi PG_URL vao $ENV_FILE"
if [ -f "$ENV_FILE" ]; then
  sudo install -d -o root -g root -m 700 "$ENV_BACKUPS"
  BAK="$ENV_BACKUPS/env-$(date +%Y%m%d-%H%M%S)"
  sudo cp -p "$ENV_FILE" "$BAK"
  echo "Ban .env cu: $BAK"
  sudo sed -i -E '/^[[:space:]]*(export[[:space:]]+)?(PG_URL|PG_CA|PG_CA_PEM)[[:space:]]*=/d' "$ENV_FILE"
  sudo sed -i -e '$a\' "$ENV_FILE" # dong cuoi chua co xuong dong (file chep tu Windows): them vao, de PG_URL khong dinh vao dong cuoi
else
  sudo install -o longlinh -g longlinh -m 600 /dev/null "$ENV_FILE"
  echo "Chua co .env: da tao file moi, nho them DISCORD_TOKEN va cac bien khac."
fi
echo "PG_URL=postgres://$ROLE:$PASSWORD@127.0.0.1:5432/$DB" | sudo tee -a "$ENV_FILE" >/dev/null
sudo chown longlinh:longlinh "$ENV_FILE"
sudo chmod 600 "$ENV_FILE"
if ! sudo grep -q "^PG_URL=postgres://$ROLE:[0-9a-f]*@127.0.0.1:5432/$DB\$" "$ENV_FILE"; then
  echo "LOI: PG_URL trong $ENV_FILE khong dung. Xem lai file nay." >&2
  exit 1
fi

say "Sao luu moi dem"
sudo install -d -o postgres -g postgres -m 700 "$BACKUPS"
sudo tee /etc/cron.d/longlinh-pgdump >/dev/null <<EOF
30 3 * * * postgres f=$BACKUPS/$DB-\$(date +\%Y\%m\%d).dump; pg_dump -Fc $DB > \$f.tmp && mv \$f.tmp \$f && find $BACKUPS \( -name '*.dump' -o -name '*.dump.tmp' \) -mtime +14 -delete || logger -t longlinh-pgdump "nightly backup of $DB failed"
EOF

cat <<DONE

== Xong PostgreSQL ==
Database: $DB tren 127.0.0.1:5432 (chi trong may). Sao luu: $BACKUPS (03:30 moi dem, giu 14 ngay).
Con lai:
  1. sudo systemctl restart longlinh && journalctl -u longlinh -f
     (lan dau log phai co "PostgreSQL connected", "Database tables created (empty database)" va "Bot logged in as ...")
  2. curl -s localhost:3000/health  ->  {"ok":true,"db":true,"bot":true}
  3. Tren Discord: /setup lai cho tung server (cau hinh cu nam o DB Aiven, khong mang sang).
DONE
