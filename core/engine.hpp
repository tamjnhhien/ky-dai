#pragma once

#include <array>
#include <bit>
#include <cstdint>
#include <functional>
#include <optional>
#include <string>
#include <string_view>
#include <vector>

namespace kydai {

using Move = uint8_t;  // Ô 1..9 (0 là nút gốc trong cây tìm kiếm)

enum class Side : uint8_t { X = 0, O = 1 };

constexpr Side other(Side s) noexcept {
  return s == Side::X ? Side::O : Side::X;
}

constexpr char side_char(Side s) noexcept {
  return s == Side::X ? 'X' : 'O';
}

constexpr uint16_t square_bit(Move sq) noexcept {
  return static_cast<uint16_t>(1u << (sq - 1));
}

constexpr uint16_t FULL_BOARD = 0x1FFu;  // 9 bit ứng với 9 ô

// 8 hàng thắng (3 ngang, 3 dọc, 2 chéo) tính sẵn tại thời điểm biên dịch.
constexpr std::array<std::array<Move, 3>, 8> WIN_LINES = {{
    {1, 2, 3},
    {4, 5, 6},
    {7, 8, 9},
    {1, 4, 7},
    {2, 5, 8},
    {3, 6, 9},
    {1, 5, 9},
    {3, 5, 7},
}};

constexpr std::array<uint16_t, 8> make_win_masks() noexcept {
  std::array<uint16_t, 8> masks{};
  for (std::size_t i = 0; i < WIN_LINES.size(); ++i) {
    masks[i] = static_cast<uint16_t>(square_bit(WIN_LINES[i][0]) |
                                     square_bit(WIN_LINES[i][1]) |
                                     square_bit(WIN_LINES[i][2]));
  }
  return masks;
}

constexpr std::array<uint16_t, 8> WIN_MASKS = make_win_masks();

// Thứ tự thử nước cố định để alpha-beta cắt sớm và khớp expected.json từng nút.
constexpr std::array<Move, 9> SEARCH_ORDER = {5, 1, 3, 7, 9, 2, 4, 6, 8};

// Độ sâu tìm kiếm theo mức 1..5: giảm độ khó bằng cắt độ sâu, không cố đi sai.
constexpr std::array<int, 6> LEVEL_DEPTH = {0, 1, 2, 3, 5, 9};

// Thế cờ lưu bằng hai bitboard 9 bit (X và O) để kiểm tra thắng/thử nước trong O(1).
struct Position {
  uint16_t x_bb = 0;
  uint16_t o_bb = 0;

  constexpr uint16_t occupied() const noexcept {
    return static_cast<uint16_t>(x_bb | o_bb);
  }

  constexpr int move_count() const noexcept {
    return std::popcount(occupied());
  }

  constexpr Side side_to_move() const noexcept {
    return (move_count() % 2 == 0) ? Side::X : Side::O;
  }

  constexpr bool is_empty(Move sq) const noexcept {
    return (occupied() & square_bit(sq)) == 0;
  }

  constexpr Position with_move(Move sq, Side side) const noexcept {
    Position next = *this;
    const uint16_t mask = square_bit(sq);
    if (side == Side::X) {
      next.x_bb = static_cast<uint16_t>(next.x_bb | mask);
    } else {
      next.o_bb = static_cast<uint16_t>(next.o_bb | mask);
    }
    return next;
  }

  constexpr std::optional<int> win_line_index(Side side) const noexcept {
    const uint16_t bb = (side == Side::X) ? x_bb : o_bb;
    for (int i = 0; i < 8; ++i) {
      if ((bb & WIN_MASKS[i]) == WIN_MASKS[i]) return i;
    }
    return std::nullopt;
  }

  constexpr std::optional<Side> winner() const noexcept {
    if (win_line_index(Side::X).has_value()) return Side::X;
    if (win_line_index(Side::O).has_value()) return Side::O;
    return std::nullopt;
  }

  constexpr bool is_draw() const noexcept {
    return occupied() == FULL_BOARD && !winner().has_value();
  }

  constexpr bool is_game_over() const noexcept {
    return winner().has_value() || occupied() == FULL_BOARD;
  }

  // Hàm lượng giá khi chạm giới hạn độ sâu: số hàng chỉ có quân mình trừ đối thủ.
  constexpr int heuristic(Side me) const noexcept {
    const uint16_t my_bb = (me == Side::X) ? x_bb : o_bb;
    const uint16_t opp_bb = (me == Side::X) ? o_bb : x_bb;
    int score = 0;
    for (uint16_t mask : WIN_MASKS) {
      const bool has_me = (my_bb & mask) != 0;
      const bool has_opp = (opp_bb & mask) != 0;
      if (has_me && !has_opp) {
        ++score;
      } else if (has_opp && !has_me) {
        --score;
      }
    }
    return score;
  }
};

enum class NodeKind : uint8_t { INNER, WIN, DRAW, LIMIT, CUT };
enum class Bound : uint8_t { EXACT, UPPER, LOWER };

struct SearchNode {
  int id = 0;
  int parent = -1;
  Move move = 0;
  int ply = 0;
  NodeKind kind = NodeKind::INNER;
  int score = 0;
  Bound bound = Bound::EXACT;
};

// Mô hình tuyến khai cuộc trong bộ nhớ (để sẵn cho đợt mở rộng kho khai cuộc).
struct OpeningLine {
  std::string name;
  std::vector<Move> moves;
};

struct SearchResult {
  int depth = 0;
  int score = 0;
  int nodes = 0;
  int cut = 0;
  Move best_move = 0;
  int64_t elapsed_ms = 0;
  std::vector<SearchNode> tree;
};

using ClockFn = std::function<double()>;

// Lõi độc lập: không đụng DOM, mạng hay đồng hồ hệ thống (đồng hồ truyền từ ngoài).
class Engine {
 public:
  explicit Engine(ClockFn clock = nullptr);

  std::vector<std::string> send(std::string_view line);
  const Position& position() const noexcept { return pos_; }
  static uint64_t perft(Position pos, int depth) noexcept;

 private:
  static constexpr int INF = 1000;

  std::vector<std::string> handle_position(
      const std::vector<std::string_view>& tokens);
  std::vector<std::string> handle_status(
      const std::vector<std::string_view>& tokens) const;
  std::vector<std::string> handle_legal(
      const std::vector<std::string_view>& tokens) const;
  std::vector<std::string> handle_go(
      const std::vector<std::string_view>& tokens);
  std::vector<std::string> handle_perft(
      const std::vector<std::string_view>& tokens) const;

  SearchResult search_iterative(int max_depth, int max_nodes,
                                int64_t movetime_ms) const;

  Position pos_{};
  ClockFn clock_;
  std::vector<OpeningLine> openings_;
};

}  // namespace kydai
