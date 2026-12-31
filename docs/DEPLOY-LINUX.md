# Bot Long Linh trên server Linux (AWS Lightsail)

**Đã cài xong và đang chạy từ 28/11/2026 16:25 (giờ VN).**

| | |
|---|---|
| Instance | Lightsail `tieudao3006`, Mumbai Zone A (ap-south-1a) |
| Máy | Ubuntu 24.04.5 LTS, 2 vCPU, 909 MB RAM + 1 GB swap, 38 GB SSD |
| IP tĩnh | `13.205.133.179` |
| Vào server | `ssh -i $HOME\Downloads\tieudao.pem ubuntu@13.205.133.179` |
| Code | `/opt/longlinh`, branch `feature/game-id` (sắp chuyển sang `main`, xem mục dưới), chạy bằng user `longlinh` |
| Service | `longlinh.service` (systemd, `Restart=always`, `TZ=Asia/Ho_Chi_Minh`) |
| Log | `journalctl -u longlinh` và `/var/log/longlinh/` (giữ 14 ngày) |
| Node | v24.22.3 |

Đặt ở Mumbai vì PostgreSQL trên Aiven nằm ở Bangalore. Đo ngày 28/11 (bắt tay TCP, median 6 lần):

| Từ đâu | Tới Aiven | Tới Discord gateway |
|---|---|---|
| Máy Windows ở Việt Nam | 83.5 ms | 43.5 ms |
| Lightsail Mumbai | **14.9 ms** | **2.1 ms** |

Nhập danh sách 150 thành viên chạy khoảng 300 query nối tiếp: ở Việt Nam ~25 giây, trên server ~4,5 giây.

> **Repo GitHub `chison2022/longlinh` là PUBLIC.** Không bao giờ commit `.env`, `certs/`, `docs/demo/` hay bất kỳ key nào. `.gitignore` đã chặn sẵn, đừng dùng `git add -f`.
>
> **Chỉ được chạy MỘT bot cùng lúc.** Một token Discord = một process. Bot Windows đang tắt; đừng bật lại.

---

## Chuyển sang `main` và database mới trên Lightsail

`main` dùng schema mới (khoá theo guild, bảng `tk_links`). Bot **không chạy** trên DB Aiven cũ: lúc khởi động nó báo "Cơ sở dữ liệu đang theo schema cũ" rồi dừng. Không có migration. Database mới bắt đầu trống, nên mọi cài đặt (`/setup`, kênh, panel), danh sách game, cặp ghép tên và lịch sử đều phải làm lại.

**Không làm vào tối thứ 7 từ 17:30 đến 21:00.** Cả quá trình mất khoảng 15 phút, bot tắt khoảng 5 phút.

Chọn một trong hai chỗ đặt database:

| | A. PostgreSQL ngay trên instance (khuyên dùng) | B. Lightsail managed database |
|---|---|---|
| Giá | 0 (đã có trong instance $5) | khoảng $15/tháng |
| Độ trễ | 0 ms (cùng máy) | ~1 ms (cùng region) |
| RAM | thêm ~100 MB trên máy 909 MB + swap | không tốn RAM của bot |
| Sao lưu | `pg_dump` mỗi đêm (script cài sẵn) + snapshot instance | AWS tự làm |
| TLS | không cần (chỉ nghe 127.0.0.1) | bắt buộc, cần file CA |

### Bước 1. Lưu lại DB Aiven cũ (phòng khi cần tra lại)

```bash
# trên server
sudo apt-get install -y postgresql-client
sudo sh -c 'pg_dump "$(grep ^PG_URL= /opt/longlinh/.env | cut -d= -f2- | tr -d "\r\"")" -Fc -f /root/aiven-cuoi.dump'
sudo ls -la /root/aiven-cuoi.dump
```

File này chỉ để tra lại; bot mới không đọc nó. Bước này không bắt buộc. Nếu `pg_dump` báo `server version mismatch` (Aiven chạy bản mới hơn 16), bỏ qua bước này, hoặc tải bản sao lưu từ trang Aiven.

### Bước 2. Tắt bot, chuyển code sang `main`

```bash
sudo systemctl stop longlinh
cd /opt/longlinh
sudo -u longlinh git fetch --all
sudo -u longlinh git checkout main
sudo -u longlinh git pull --ff-only
sudo -u longlinh npm ci --omit=dev
```

### Bước 3A. PostgreSQL trên instance

```bash
bash /opt/longlinh/packaging/linux/postgres-setup.sh
```

Script này làm mấy việc sau:

- cài PostgreSQL 16 và cho nó chỉ nghe `127.0.0.1`;
- tạo user và database `longlinh` với mật khẩu ngẫu nhiên;
- ghi `PG_URL=postgres://longlinh:...@127.0.0.1:5432/longlinh` vào `.env`, xoá `PG_CA` (bản `.env` cũ lưu ở `/var/backups/longlinh-env/`, chỉ root đọc được);
- cài lịch `pg_dump` lúc 03:30 mỗi đêm vào `/var/backups/longlinh`, giữ 14 ngày.

DB nằm cùng máy nên bot không cần CA. Bot chỉ cho phép bỏ TLS khi host là `127.0.0.1`, `localhost` hoặc Unix socket.

Chạy lại script lúc nào cũng được: nó đặt mật khẩu mới, ghi lại `PG_URL`, nhưng giữ nguyên dữ liệu. Nếu bot đang chạy thì sau đó phải `sudo systemctl restart longlinh`, vì mật khẩu cũ không còn dùng được.

Service cũ trên server được tạo trước khi có PostgreSQL. Nên cho nó chờ PostgreSQL lúc khởi động máy:

```bash
sudo mkdir -p /etc/systemd/system/longlinh.service.d
printf '[Unit]\nAfter=postgresql.service\nWants=postgresql.service\n' | sudo tee /etc/systemd/system/longlinh.service.d/postgres.conf
sudo systemctl daemon-reload
```

### Bước 3B. Lightsail managed database (nếu không chọn 3A)

1. Lightsail → Databases → Create: PostgreSQL 16, cùng region Mumbai, đặt tên database `longlinh`. Bật **Public mode: tắt** (bot cùng region tự vào được).
2. Lấy CA của AWS và đặt vào `certs/`:
   ```bash
   sudo -u longlinh curl -fsSL https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem -o /opt/longlinh/certs/aws-rds-ca.pem
   ```
3. Sửa `.env` (`sudo -u longlinh nano /opt/longlinh/.env`):
   ```
   PG_URL=postgres://<user>:<mật khẩu>@<endpoint>:5432/longlinh
   PG_CA=certs/aws-rds-ca.pem
   ```

### Bước 4. Bật bot và kiểm tra

```bash
sudo systemctl start longlinh
journalctl -u longlinh -f
```

Nếu DB chưa sẵn sàng khi bot lên, bot tự thử nối lại sau 15 giây, 30 giây, 1 phút..., nên không cần khởi động lại. Lần chạy đầu log phải có đủ ba dòng: `PostgreSQL connected`, `Database tables created (empty database)` và `Bot logged in as ...`. Thấy chúng rồi thì `Ctrl+C` và kiểm tra tiếp:

```bash
curl -s localhost:3000/health    # {"ok":true,"db":true,"bot":true}
```

### Bước 5. Làm lại cài đặt trên Discord

- `/setup` cho từng server: kênh admin, panel, kênh bang chiến, sự kiện, cổng vào, hòm thư, treo voice. Kênh 🎧 Treo voice của Thiên Các cũ đã bị xoá, nên chọn kênh mới.
- Nhập lại danh sách thành viên game từ file `.json` mới nhất (skill `dong-bo-video`, hoặc `npm run roster:import`).
- Ghép lại tên game ↔ Discord ở 🎮 Thành viên game nếu bot không tự khớp được.

### Quay lại DB cũ nếu có sự cố

Code `main` không chạy được trên DB Aiven. Muốn quay lại thì chạy cả code cũ lẫn `.env` cũ. Lệnh dưới lấy bản `.env` mới nhất trong `/var/backups/longlinh-env/` mà còn trỏ ra ngoài (tức là bản Aiven) do bước 3A để lại. Nếu đã làm 3B thì tự sửa `PG_URL` / `PG_CA` về giá trị Aiven.

```bash
sudo systemctl stop longlinh
cd /opt/longlinh
sudo -u longlinh git checkout feature/game-id
sudo -u longlinh npm ci --omit=dev
OLD_ENV="$(sudo sh -c "grep -L '@127.0.0.1:5432/' /var/backups/longlinh-env/env-* | tail -1")"
echo "Bản Aiven: $OLD_ENV"
if [ -n "$OLD_ENV" ]; then sudo cp -p "$OLD_ENV" /opt/longlinh/.env && sudo systemctl start longlinh; else echo "Không có bản .env Aiven: bot KHÔNG được bật. Sửa PG_URL / PG_CA tay rồi mới start."; fi
```

---

## Vận hành hằng ngày

| Việc | Lệnh (trên server) |
|---|---|
| Trạng thái | `systemctl status longlinh` |
| Xem log đang chạy | `journalctl -u longlinh -f` |
| Log 1 giờ qua | `journalctl -u longlinh --since "1 hour ago"` |
| Log file của bot | `sudo ls /var/log/longlinh/` |
| Sức khoẻ | `curl -s localhost:3000/health` → `{"ok":true,"db":true,"bot":true}` |
| RAM | `free -h` và `systemctl show longlinh -p MemoryCurrent` |
| Khởi động lại | `sudo systemctl restart longlinh` |
| Tắt | `sudo systemctl stop longlinh` |

### Cập nhật code

```bash
cd /opt/longlinh
sudo -u longlinh git pull --ff-only
sudo -u longlinh npm ci --omit=dev
sudo systemctl restart longlinh
journalctl -u longlinh -f
```

### Quay về bản cũ

```bash
cd /opt/longlinh
sudo -u longlinh git log --oneline -10
sudo -u longlinh git checkout <commit>
sudo -u longlinh npm ci --omit=dev
sudo systemctl restart longlinh
```

### Cài lại từ đầu (khi dựng server mới)

`packaging/linux/server-setup.sh` làm hết phần máy chủ (Node 24, swap, user `longlinh`, clone, logrotate, systemd) và không chứa bí mật nào:

```bash
curl -fsSL https://raw.githubusercontent.com/chison2022/longlinh/main/packaging/linux/server-setup.sh -o /tmp/server-setup.sh
bash /tmp/server-setup.sh main
```

Rồi chép tay `.env`, file bí mật duy nhất (`config/mailbox-public.pem` đã nằm trong git, không cần chép):

```powershell
# PowerShell, máy Windows
cd D:\claude\LongLinh
$KEY = "$HOME\Downloads\tieudao.pem"
scp -i $KEY .env ubuntu@<IP>:/tmp/env.new
```

```bash
# trên server
sudo install -o longlinh -g longlinh -m 600 /tmp/env.new /opt/longlinh/.env
rm -f /tmp/env.new
bash /opt/longlinh/packaging/linux/postgres-setup.sh   # PostgreSQL trên máy, ghi PG_URL vào .env
```

Muốn mang dữ liệu từ server cũ sang thì nạp bản sao lưu **trước** khi bật bot. Thư mục sao lưu chỉ user `postgres` đọc được:

```bash
# trên server CŨ: lấy bản mới nhất ra chỗ scp đọc được
sudo sh -c 'cp "$(ls -t /var/backups/longlinh/*.dump | head -1)" /tmp/longlinh.dump && chgrp ubuntu /tmp/longlinh.dump && chmod 640 /tmp/longlinh.dump'
# máy Windows: scp từ server cũ về rồi lên server mới, vào /tmp/longlinh.dump
# trên server MỚI
sudo -u postgres pg_restore --clean --if-exists --no-owner --role=longlinh -d longlinh /tmp/longlinh.dump
rm -f /tmp/longlinh.dump   # xoá luôn bản ở /tmp của server cũ
```

Rồi bật bot:

```bash
sudo systemctl start longlinh
```

DB ở ngoài máy (Aiven, Lightsail managed database) thì cần thêm file CA trong `certs/` và `PG_CA=certs/<tên file>.pem` trong `.env`. Đây là đường dẫn tương đối, đúng được là nhờ `WorkingDirectory=/opt/longlinh`, nên đừng đổi thành đường dẫn tuyệt đối.

---

## Sự cố thường gặp

**Service bật rồi tắt liên tục** (`Restart=always` nên nó thử lại mỗi 5 giây):

```bash
journalctl -u longlinh -n 50 --no-pager
```

- `DISCORD_TOKEN` sai hoặc thiếu → kiểm tra `.env`.
- Không nối được database → PostgreSQL trên máy: `systemctl status postgresql`, và `PG_URL` trong `.env` có trỏ `127.0.0.1` không. DB ở ngoài: `PG_CA` có trỏ đúng file không (Aiven: xem IP filter, thêm `13.205.133.179/32` nếu đang bật).
- `Cơ sở dữ liệu đang theo schema cũ` → `PG_URL` vẫn trỏ DB Aiven cũ. Làm theo mục "Chuyển sang `main` và database mới".
- `Cannot find module` → thiếu bước `npm ci --omit=dev`.

**Bot trả lời trùng, hai lần một câu**: còn một bot nữa đang chạy ở máy khác (máy Windows, hoặc cái laptop deploy hồi 11/10). Tắt nó.

**Hết RAM / OOM killer**: `journalctl -k | grep -i oom`. Bot ăn khoảng 120 MB lúc rảnh; nếu đụng trần thì tăng swap lên 2 GB hoặc đổi plan 2 GB RAM.

**Cảnh báo `sslmode 'require' treated as alias for 'verify-full'`** trong log: vô hại, pg đang xác thực chặt hơn mức `.env` yêu cầu. Muốn hết cảnh báo thì đổi `sslmode=require` thành `sslmode=verify-full` trong `PG_URL`.

**Mất SSH sau khi stop/start instance**: đã gán IP tĩnh nên không xảy ra; nếu vẫn mất thì xem lại tab Networking của instance.

---

## Những gì KHÔNG cần nữa

- **Không cần key Google.** Google Sheet và Google Doc đã gỡ khỏi code ngày 28/11/2026 (commit `db01d91`). Báo cáo bây giờ là file HTML bot gửi thẳng vào Discord.
- Không cần mở port nào trên firewall Lightsail ngoài SSH: `/health` chỉ bind `127.0.0.1`.
- Không cần nginx, Docker hay reverse proxy: bot là một process Node duy nhất, không nhận request từ ngoài.
