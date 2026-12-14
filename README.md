# 💣 BOMB IT! Online (2-4 Người + Voice Call)

Game đặt bom phong cách **Bomb It** cổ điển, hỗ trợ chơi Online qua phòng (WebSocket), chơi 2 người trên 1 máy, đấu Bot AI, và **Voice Call (WebRTC)** gọn nhẹ ngay trong phòng chơi.

## Tính năng chính
- **Online 2–4 người:** Tạo phòng lấy mã 4 ký tự hoặc copy link mời (`?room=XXXX`).
- **Mini Voice Call (WebRTC):** Bật/tắt mic ngay góc trên như game bài, hiển thị vòng sáng khi nói.
- **2 Người (1 Máy):** P1 `WASD + Space` · P2 `Phím mũi tên + Enter`.
- **1 Người vs Bot AI:** Bot tự né bom, phá thùng, nhặt vật phẩm.
- **3 bản đồ:** Kẹo Ngọt, Đồ Chơi, Băng Giá · **2 chế độ:** Sinh Tồn (có Sudden Death) & Nhặt Xu.

## Chạy trên máy cá nhân
```bash
pip install -r requirements.txt
python server.py
```
Mở trình duyệt tại `http://localhost:8080`.

## Deploy Online miễn phí để bạn bè chơi cùng (Render)
> Lưu ý: GitHub Pages chỉ chạy web tĩnh, không chạy được server WebSocket Python. Hãy nối repo GitHub này với **Render.com** (miễn phí, có sẵn HTTPS để dùng Voice Call):

1. Up thư mục này lên một repo GitHub của bạn.
2. Vào [render.com](https://render.com) → **New +** → **Blueprint** (hoặc **Web Service**) → chọn repo GitHub vừa tạo.
3. Render sẽ tự đọc `render.yaml` và deploy ra link `https://<ten-app>.onrender.com`.
4. Gửi link đó cho bạn bè cùng vào tạo phòng và bật mic chiến thôi!
