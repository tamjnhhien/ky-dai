# Kỳ Đài: Games

Bàn cờ có đối thủ máy, và máy chịu cho bạn xem nó đang nghĩ gì.

> Sinh từ `web-ci/catalog`. Muốn đổi bản sắc thì sửa catalog rồi sinh lại, đừng sửa tay ở đây.

## Lát cắt đầu tiên (làm xong mới được mở rộng)
Cờ caro 3×3 với minimax và cây suy nghĩ vẽ đủ nhánh

## Tính năng chữ ký
Cây suy nghĩ: xem các nhánh máy đã xét và chỗ nó cắt bỏ

Hành động đầu tiên người dùng làm khi mở trang: **Đi một quân**.

## Business
Game cờ kiếm tiền từ gói phân tích ván đấu và học thế cờ, không bán lợi thế trong trận.

Luật nghiệp vụ, mỗi luật phải có ít nhất một test mang đúng tên luật:
1. Chỉ sinh nước đi hợp lệ, hết nước là xử thua hoặc hòa
2. Máy có ngân sách thời gian cho mỗi nước
3. Độ khó giảm bằng cách cắt độ sâu, không đi bậy

Thuật ngữ cần học: Minimax, Cắt tỉa alpha-beta, Hàm lượng giá, Elo

## Tính năng
- Đấu máy 5 mức
- Lùi nước và rẽ nhánh
- Lưu ván dạng PGN
- Câu đố chiếu hết

## Kỹ thuật
| Phần | Chọn |
|---|---|
| Ngôn ngữ chính | C++ |
| Frontend | Pixi.js |
| Backend | C++20 engine cờ chạy trong Web Worker |
| Nơi chạy | Trình duyệt (WASM hoặc JS) |
| Database | Bảng băm Zobrist trong bộ nhớ |
| Mô hình dữ liệu | Position, Move, SearchNode, OpeningLine |
| Kiến trúc | Engine và giao diện nói chuyện qua giao thức dòng lệnh kiểu UCI |
| Dữ liệu | Tự viết thế cờ; kho ván Lichess (CC0) cho khai cuộc |

## Thiết kế
| Phần | Chọn |
|---|---|
| Ẩn dụ | Bàn gỗ ở quán cờ vỉa hè |
| Bố cục | Bàn cờ chiếm 70%, lề phải là cây suy nghĩ |
| Điều hướng | Không menu, mở ra là đang giữa ván |
| Font | Podkova |
| Màu nền, chữ, chính, nhấn | #c99a62 · #2a1a10 · #7a2e1d · #f4e3c1 |
| Chuyển động | Quân cờ đặt xuống có sức nặng và tiếng gỗ |

Học UX từ: Lichess (không quảng cáo, vào là chơi); Chessable (học bằng lặp lại ngắt quãng)

## Cấm ở trang này
Không làm danh sách game hay cửa hàng game

## Học được gì
Bitboard, profile hiệu năng, constexpr, so benchmark
