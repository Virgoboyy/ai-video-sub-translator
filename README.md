# AI Video Sub Translator (Anh / Trung → Tiếng Việt)

Extension Chrome / Edge (Manifest V3) giúp **dịch trực tiếp phụ đề video đang hiển thị trên màn hình** từ **Tiếng Anh / Tiếng Trung sang Tiếng Việt** bằng AI.

## Tính năng chính

1. **Hỗ trợ cả 2 loại phụ đề trên màn hình:**
   - **Phụ đề mềm (Softsub / CC):** Tự động bắt phụ đề trên YouTube, Bilibili, Netflix, Udemy, Coursera, Vimeo, Video.js, Plyr, DPlayer, HTML5 `<track>`... và hỗ trợ **Chọn chữ phụ đề (Element Picker)** để click chọn dòng phụ đề trên *bất kỳ* trang web nào (tự lưu selector dự phòng nếu player thay đổi DOM). Tự động xóa khung dịch khi hết câu thoại và tùy chọn **Ẩn phụ đề gốc của web**.
   - **Phụ đề cứng (Hardsub OCR bằng AI Vision):** Kéo chuột **Khoanh vùng phụ đề** trên màn hình video (hữu ích cho video Trung Quốc, Douyin, Bilibili không CC, phim hardsub). Tự động căn tọa độ theo tỷ lệ thực của `<video>` (`object-fit`), giữ chuẩn vùng khoanh khi phóng to **Fullscreen** hoặc đổi kích thước cửa sổ, tự dừng quét khi video đang tạm dừng (Pause).
2. **Dịch bằng AI tốc độ cao & giữ ngữ cảnh:**
   - Hỗ trợ **Google Gemini** (`gemini-3.5-flash` mặc định) và **OpenAI / API tương thích** (`gpt-4o-mini`, DeepSeek, OpenRouter, Ollama...).
   - Giữ ngữ cảnh 4 câu liền trước để dịch xưng hô và nội dung nhất quán.
   - Cache bản dịch (LRU 500 câu) cho cả Softsub và Hardsub để tua lại không gọi lại API.
   - Timeout mạng 15s và tự động giãn nhịp (backoff) khi gặp lỗi/rate-limit.
3. **Điều khiển linh hoạt theo từng tab & bảo mật:**
   - Bật/tắt độc lập theo từng tab đang xem, kèm phím tắt **`Alt+T`** và tùy chọn **Tự động bật trên trang này**.
   - Tự động chèn script vào tab đang mở sẵn (không cần F5 tải lại trang).
   - Lưu API Key cục bộ trong `chrome.storage.local` trên máy người dùng.
   - Overlay phụ đề dùng **Shadow DOM** (không vỡ giao diện web), kéo thả tự do vị trí và hiển thị tốt ở chế độ **Fullscreen**.

## Cách cài đặt vào Chrome / Edge

1. Mở trình duyệt Chrome hoặc Edge, truy cập `chrome://extensions` (hoặc `edge://extensions`).
2. Bật **Chế độ dành cho nhà phát triển (Developer mode)** ở góc trên bên phải.
3. Bấm **Tải tiện ích đã giải nén (Load unpacked)**.
4. Chọn thư mục `d:\Transtale-video`.
5. Ghim icon **AI Video Sub Translator** lên thanh công cụ để sử dụng nhanh.

## Cách sử dụng

1. Bấm vào icon extension → chọn **Google Gemini** (hoặc OpenAI/Compatible), dán **API Key** của bạn → bấm **Lưu & Kiểm tra kết nối**.
   - Bạn có thể lấy Gemini API Key miễn phí tại [Google AI Studio](https://aistudio.google.com/apikey).
2. Mở trang web có video đang phát phụ đề và bật công tắc ở góc trên Popup (hoặc nhấn **`Alt+T`**):
   - **Nếu video có phụ đề mềm (YouTube, Bilibili CC, web học tập...):** Mặc định chế độ **Tự động (CC / HTML)** sẽ tự bắt và dịch. Nếu trang web lạ không tự bắt được, bấm **🎯 Chọn chữ phụ đề** rồi click trực tiếp vào dòng phụ đề đang hiện.
   - **Nếu video có phụ đề cứng (chữ dính trong hình ảnh video):** Bấm **📐 Khoanh vùng Hardsub** → kéo chuột khoanh khung chữ nhật quanh vùng phụ đề trên video.
3. Kéo thả khung phụ đề Tiếng Việt đến vị trí bạn muốn; rê chuột lên khung phụ đề để hiện thanh công cụ nhanh.
