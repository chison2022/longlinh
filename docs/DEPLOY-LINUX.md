# Bot Long Linh trên server Linux (AWS Lightsail)

**Đã cài xong và đang chạy từ 28/11/2026 16:25 (giờ VN).**

| | |
|---|---|
| Instance | Lightsail `tieudao3006`, Mumbai Zone A (ap-south-1a) |
| Máy | Ubuntu 24.04.5 LTS, 2 vCPU, 909 MB RAM + 1 GB swap, 38 GB SSD |
| IP tĩnh | `13.205.133.179` |
| Vào server | `ssh -i $HOME\Downloads\tieudao.pem ubuntu@13.205.133.179` |
| Code | `/opt/longlinh`, branch `feature/game-id`, chạy bằng user `longlinh` |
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

## Việc còn phải làm

### 1. Kiểm tra trên Discord (bạn làm)

- Bảng điều khiển hiện số liệu, bấm 📌 vẽ lại được.
- Bấm thử: 👥 Chưa đăng ký, 🎮 Thành viên game, 📊 Báo cáo (báo cáo nặng nhất).
- Đăng ký bang chiến bằng một tài khoản thường, xem thẻ cập nhật.
- Cổng vào: nhập tên game + 🆔 ID game thử bằng một nick phụ.

### 2. Sửa kênh 🎧 Treo voice của Thiên Các

Lúc khởi động bot báo:

```
voice blocked  guild=1563996837457952853  channel=1565005675870822510  "kênh không còn tồn tại"
```

Kênh voice chọn trước đây đã bị xoá. Vào ⚙️ Nâng cao → 🎧 Treo voice chọn kênh khác, hoặc tắt tính năng ở 🧩 Tính năng.

### 3. Merge `feature/game-id` vào `main`

Server đang chạy branch. Kiểm tra xong thì mở PR, merge, rồi chuyển server sang `main`:

```bash
cd /opt/longlinh
sudo -u longlinh git fetch --all
sudo -u longlinh git checkout main
sudo -u longlinh git pull --ff-only
sudo -u longlinh npm ci --omit=dev
sudo systemctl restart longlinh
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

Rồi chép tay đúng hai file bí mật (`config/mailbox-public.pem` đã nằm trong git, không cần chép):

```powershell
# PowerShell, máy Windows
cd D:\claude\LongLinh
$KEY = "$HOME\Downloads\tieudao.pem"
scp -i $KEY .env ubuntu@<IP>:/tmp/env.new
scp -i $KEY certs\aiven-ca.pem ubuntu@<IP>:/tmp/ca.new
```

```bash
# trên server
sudo install -o longlinh -g longlinh -m 600 /tmp/env.new /opt/longlinh/.env
sudo install -d -o longlinh -g longlinh -m 750 /opt/longlinh/certs
sudo install -o longlinh -g longlinh -m 600 /tmp/ca.new /opt/longlinh/certs/aiven-ca.pem
rm -f /tmp/env.new /tmp/ca.new
sudo systemctl start longlinh
```

`PG_CA=certs/aiven-ca.pem` trong `.env` là đường dẫn tương đối, đúng được là nhờ `WorkingDirectory=/opt/longlinh` — đừng đổi thành đường dẫn tuyệt đối.

---

## Sự cố thường gặp

**Service bật rồi tắt liên tục** (`Restart=always` nên nó thử lại mỗi 5 giây):

```bash
journalctl -u longlinh -n 50 --no-pager
```

- `DISCORD_TOKEN` sai hoặc thiếu → kiểm tra `.env`.
- Không nối được database → xem IP filter của Aiven (thêm `13.205.133.179/32` nếu đang bật), và `PG_CA` có trỏ đúng file không.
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
