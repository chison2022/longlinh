# Deploy bot Long Linh lên server Linux (AWS Lightsail)

Server đang dùng: Lightsail **tieudao3006**, Ubuntu 24.04 LTS, 1 GB RAM / 2 vCPU / 40 GB, vùng **Mumbai (ap-south-1a)**, IPv4 `13.205.133.179`.

Chọn Mumbai vì PostgreSQL trên Aiven đặt ở **Bangalore**. Mỗi lần người chơi bấm nút, bot gọi database vài chục đến vài trăm lần nhưng chỉ gọi Discord 1–2 lần, nên server phải ở gần Aiven, không phải gần Việt Nam.

Đo thật ngày 28/11/2026 (thời gian bắt tay TCP, median của 6 lần):

| Từ đâu | Tới Aiven (Bangalore) | Tới Discord gateway |
|---|---|---|
| Máy Windows ở Việt Nam | 83.5 ms | 43.5 ms |
| Lightsail Mumbai | **14.9 ms** | **2.1 ms** |

Nhanh hơn 5,6 lần ở phần nặng nhất. Nhập danh sách 150 thành viên chạy khoảng 300 query nối tiếp: từ Việt Nam mất chừng 25 giây, từ Mumbai còn chừng 4,5 giây.

> **Repo GitHub `chison2022/longlinh` là PUBLIC.** Không bao giờ commit `.env`, thư mục `certs/`, hay bất kỳ key nào. Hai file đó chép tay bằng `scp` (mục 5). `.gitignore` đã chặn sẵn, đừng dùng `git add -f`.

---

## 1. Trước khi bắt đầu

- **Chỉ được chạy MỘT bot cùng lúc.** Một token Discord = một process. Bot trên máy Windows phải tắt trước khi bật bot trên server (mục 6), nếu không hai bot sẽ trả lời trùng và ghi đè dữ liệu của nhau.
- **Không deploy tối thứ 7 từ 17:30 đến 21:00** (giờ bang chiến).
- Cần có trong tay:
  - File key SSH của Lightsail: `C:\Users\ADMIN\Downloads\tieudao.pem` (RSA private key, tải về 28/11/2026).
  - File `.env` thật (đang nằm ở `D:\claude\LongLinh\.env`).
  - File `D:\claude\LongLinh\certs\aiven-ca.pem`.

### IP tĩnh — đã xong

IPv4 mặc định của Lightsail đổi mỗi lần stop/start instance, nên đã gán IP tĩnh cho `tieudao3006`:

**`13.205.133.179`** (Mumbai, Zone A). Mọi lệnh bên dưới dùng IP này.

Nếu sau này thấy IP khác, vào Lightsail → trang instance → ô **Static IP address** để lấy số hiện tại.

### Khoá quyền file key (PowerShell, trên máy Windows)

OpenSSH từ chối key mà người khác đọc được:

```powershell
icacls "$HOME\Downloads\tieudao.pem" /inheritance:r
icacls "$HOME\Downloads\tieudao.pem" /grant:r "$($env:USERNAME):(R)"
```

---

## 2. Đẩy code lên GitHub

Script cài đặt clone code từ GitHub, nên những gì chưa push thì server không thấy.

```powershell
cd D:\claude\LongLinh
npm test                       # phải 0 fail
git status --short              # xem lại, KHÔNG có .env hay certs/ trong danh sách
git add -A
git commit -m "..."
git push -u origin feature/game-id
```

Nhớ tên branch vừa push, mục 4 cần nó.

---

## 3. Vào server

```powershell
ssh -i $HOME\Downloads\tieudao.pem ubuntu@13.205.133.179
```

Lần đầu nó hỏi `Are you sure you want to continue connecting?` → gõ `yes`.

Đặt múi giờ cho server (để log và `journalctl` đọc theo giờ Việt Nam):

```bash
sudo timedatectl set-timezone Asia/Ho_Chi_Minh
```

---

## 4. Chạy script cài đặt

Script nằm trong repo: `packaging/linux/server-setup.sh`. Nó cài Node 24, tạo swap 1 GB, tạo user hệ thống `longlinh`, clone code vào `/opt/longlinh`, cài logrotate và tạo service systemd. Script **không** chứa bí mật nào và chạy lại nhiều lần được.

Trên server:

```bash
curl -fsSL https://raw.githubusercontent.com/chison2022/longlinh/feature/game-id/packaging/linux/server-setup.sh -o /tmp/server-setup.sh
less /tmp/server-setup.sh          # đọc qua một lượt rồi q để thoát
bash /tmp/server-setup.sh feature/game-id
```

Tham số cuối là branch. Sau này deploy bản chính thì dùng `bash /tmp/server-setup.sh main`.

Mất khoảng 3–5 phút (apt upgrade là phần lâu nhất). Xong sẽ in ra bảng việc còn lại. Service đã `enable` nhưng **chưa start** — đúng ý, vì còn thiếu `.env`.

---

## 5. Chép hai file bí mật lên

Mở **một cửa sổ PowerShell khác** trên máy Windows (giữ nguyên cửa sổ SSH):

```powershell
cd D:\claude\LongLinh
$KEY = "$HOME\Downloads\tieudao.pem"
scp -i $KEY .env ubuntu@13.205.133.179:/tmp/env.new
scp -i $KEY certs\aiven-ca.pem ubuntu@13.205.133.179:/tmp/ca.new
```

Quay lại cửa sổ SSH, đặt file vào đúng chỗ với đúng quyền:

```bash
sudo install -o longlinh -g longlinh -m 600 /tmp/env.new /opt/longlinh/.env
sudo install -d -o longlinh -g longlinh -m 750 /opt/longlinh/certs
sudo install -o longlinh -g longlinh -m 600 /tmp/ca.new /opt/longlinh/certs/aiven-ca.pem
rm -f /tmp/env.new /tmp/ca.new
```

Kiểm tra:

```bash
sudo -u longlinh ls -l /opt/longlinh/.env /opt/longlinh/certs/aiven-ca.pem
sudo -u longlinh grep -c PG_URL /opt/longlinh/.env     # phải in 1
```

Trong `.env`, `PG_CA=certs/aiven-ca.pem` là đường dẫn tương đối — service chạy với `WorkingDirectory=/opt/longlinh` nên nó tự trỏ đúng, không cần sửa.

### Aiven có chặn IP không?

Nếu service Aiven đang bật IP filter (Aiven → service → **Overview** → *Allowed IP addresses*), thêm IP tĩnh của Lightsail dạng `13.205.133.179/32`. Mặc định Aiven để `0.0.0.0/0` thì bỏ qua bước này.

---

## 6. Tắt bot Windows, bật bot server

**Trên máy Windows**, tắt bot trước. Nếu đang chạy bằng Scheduled Task của bộ cài:

```powershell
Get-ScheduledTask -TaskName "*LongLinh*" | Disable-ScheduledTask
Get-Process node -ErrorAction SilentlyContinue | Stop-Process
```

Nếu đang chạy tay bằng `npm start` thì chỉ cần Ctrl+C và đóng cửa sổ đó.

**Trên server**, bật service rồi xem log chạy:

```bash
sudo systemctl start longlinh
journalctl -u longlinh -f
```

Dấu hiệu tốt trong log: dòng `boot start`, selftest không báo lỗi, bot đăng nhập Discord. Ctrl+C để thoát khỏi chế độ theo dõi log (service vẫn chạy).

Kiểm tra nhanh:

```bash
systemctl is-active longlinh          # active
curl -s localhost:3000/health         # JSON trạng thái
free -h                               # còn RAM trống, swap gần 0
```

Slash command không cần đăng ký lại: `CLIENT_ID` vẫn như cũ nên các command global đã có sẵn. Chỉ khi Discord không thấy `/setup` mới cần chạy `sudo -u longlinh env -C /opt/longlinh npm run deploy`.

---

## 7. Kiểm tra trên Discord

- Bảng điều khiển hiện số liệu, bấm 📌 vẽ lại được.
- Bấm thử: 👥 Chưa đăng ký, 🎮 Thành viên game, 📊 Báo cáo (báo cáo nặng nhất — nó vẽ HTML kèm ảnh nên tốn RAM nhất).
- Đăng ký bang chiến bằng một tài khoản thường, xem thẻ cập nhật.
- Cổng vào: nhập tên game thử bằng một nick phụ.

Nếu 📊 Báo cáo hoặc ảnh đội hình bị chậm/lỗi, xem `free -h` ngay lúc đó: RAM 1 GB là mức sát, swap đã bật nhưng chậm.

---

## 8. Lệnh vận hành

| Việc | Lệnh (trên server) |
|---|---|
| Trạng thái | `systemctl status longlinh` |
| Xem log đang chạy | `journalctl -u longlinh -f` |
| Log 1 giờ qua | `journalctl -u longlinh --since "1 hour ago"` |
| Log file của bot | `sudo ls /var/log/longlinh/` |
| Khởi động lại | `sudo systemctl restart longlinh` |
| Tắt | `sudo systemctl stop longlinh` |
| Tắt luôn khi reboot | `sudo systemctl disable --now longlinh` |

### Cập nhật code

```bash
cd /opt/longlinh
sudo -u longlinh git fetch --all
sudo -u longlinh git pull --ff-only
sudo -u longlinh npm ci --omit=dev
sudo systemctl restart longlinh
journalctl -u longlinh -f
```

### Quay về bản cũ

```bash
cd /opt/longlinh
sudo -u longlinh git log --oneline -10          # chọn commit tốt
sudo -u longlinh git checkout <commit>
sudo -u longlinh npm ci --omit=dev
sudo systemctl restart longlinh
```

### Đổi branch

```bash
bash /tmp/server-setup.sh <ten-branch>
sudo systemctl restart longlinh
```

---

## 9. Sự cố thường gặp

**Service bật rồi tắt liên tục** (`Restart=always` nên nó thử lại mỗi 5 s):

```bash
journalctl -u longlinh -n 50 --no-pager
```

- `DISCORD_TOKEN` sai hoặc thiếu → kiểm tra `.env`.
- Không nối được database → xem IP filter của Aiven (mục 5), và `PG_CA` có đúng file không.
- `Cannot find module` → thiếu bước `npm ci --omit=dev`.

**Bot trả lời trùng, hai lần một câu**: còn bot chạy ở máy Windows. Tắt nó.

**Lỗi khi vẽ ảnh (`@napi-rs/canvas`)**: package này có bản biên dịch sẵn cho `linux-x64-gnu`, Ubuntu 24.04 dùng được luôn. Nếu vẫn lỗi, chạy `sudo -u longlinh env -C /opt/longlinh npm ls @napi-rs/canvas` và cài lại.

**Hết RAM / OOM killer**: `journalctl -k | grep -i oom`. Nếu gặp thật thì tăng swap lên 2 GB hoặc nâng instance lên bản 2 GB RAM.

**Giờ sai trong thông báo**: service đã đặt `TZ=Asia/Ho_Chi_Minh`; kiểm tra bằng `systemctl show longlinh -p Environment`.

**Mất SSH sau khi stop/start instance**: chưa gán IP tĩnh (mục 1).

---

## 10. Những gì KHÔNG cần nữa

- **Không cần key Google.** Toàn bộ phần Google Sheet và Google Doc đã bị gỡ khỏi code ngày 28/11/2026. Báo cáo bây giờ là file HTML bot tự gửi vào Discord (📊 Báo cáo).
- Không cần mở port nào trên firewall Lightsail ngoài SSH: `/health` chỉ bind `127.0.0.1`.
- Không cần nginx, Docker hay reverse proxy: bot là một process Node duy nhất, không nhận request từ ngoài.
