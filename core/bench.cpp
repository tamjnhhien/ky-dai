// So sánh hiệu năng biểu diễn thế cờ bằng bitboard (hai số 9 bit) so với mảng 9 ô.
// Chỉ dùng để đo benchmark, không biên dịch vào bản web.
#include <array>
#include <chrono>
#include <cstdint>
#include <iostream>
#include <optional>
#include <vector>

#include "engine.hpp"

namespace {

using namespace kydai;

struct ArrayBoard {
  std::array<int8_t, 9> cells{};  // 0 trống, 1 là X, 2 là O
  int count = 0;

  Side side_to_move() const noexcept {
    return (count % 2 == 0) ? Side::X : Side::O;
  }

  std::optional<Side> winner() const noexcept {
    for (const auto& line : WIN_LINES) {
      const int8_t a = cells[line[0] - 1];
      if (a != 0 && a == cells[line[1] - 1] && a == cells[line[2] - 1]) {
        return a == 1 ? Side::X : Side::O;
      }
    }
    return std::nullopt;
  }

  ArrayBoard with_move(Move sq, Side side) const noexcept {
    ArrayBoard next = *this;
    next.cells[sq - 1] = (side == Side::X) ? 1 : 2;
    ++next.count;
    return next;
  }

  int heuristic(Side me) const noexcept {
    const int8_t my_v = (me == Side::X) ? 1 : 2;
    const int8_t opp_v = (me == Side::X) ? 2 : 1;
    int score = 0;
    for (const auto& line : WIN_LINES) {
      bool has_me = false;
      bool has_opp = false;
      for (Move sq : line) {
        const int8_t c = cells[sq - 1];
        if (c == my_v) has_me = true;
        if (c == opp_v) has_opp = true;
      }
      if (has_me && !has_opp) ++score;
      else if (has_opp && !has_me) --score;
    }
    return score;
  }
};

uint64_t perft_array(const ArrayBoard& b, int depth) noexcept {
  if (depth == 0 || b.winner().has_value()) return 1;
  uint64_t total = 1;
  const Side side = b.side_to_move();
  for (Move sq = 1; sq <= 9; ++sq) {
    if (b.cells[sq - 1] == 0) {
      total += perft_array(b.with_move(sq, side), depth - 1);
    }
  }
  return total;
}

template <typename Board>
int alphabeta_score(const Board& b, Side me, int ply, int depth, int alpha,
                    int beta, uint64_t& visited) noexcept {
  ++visited;
  if (const auto w = b.winner(); w.has_value()) {
    return (100 - ply) * (*w == me ? 1 : -1);
  }
  std::array<Move, 9> free_moves{};
  int free_count = 0;
  for (Move sq : SEARCH_ORDER) {
    bool empty = false;
    if constexpr (std::is_same_v<Board, Position>) {
      empty = b.is_empty(sq);
    } else {
      empty = (b.cells[sq - 1] == 0);
    }
    if (empty) free_moves[free_count++] = sq;
  }
  if (free_count == 0) return 0;
  if (ply == depth) return b.heuristic(me);

  const bool mx = (ply % 2 == 0);
  int best = mx ? -1000 : 1000;
  const Side mover = mx ? me : other(me);
  for (int i = 0; i < free_count; ++i) {
    const int s = alphabeta_score(b.with_move(free_moves[i], mover), me,
                                  ply + 1, depth, alpha, beta, visited);
    if (mx ? (s > best) : (s < best)) best = s;
    if (mx) {
      if (best > alpha) alpha = best;
    } else {
      if (best < beta) beta = best;
    }
    if (alpha >= beta) break;
  }
  return best;
}

template <typename Fn>
double measure_ms(Fn&& fn, int runs) {
  using Clock = std::chrono::steady_clock;
  const auto t0 = Clock::now();
  for (int i = 0; i < runs; ++i) fn();
  const auto t1 = Clock::now();
  return std::chrono::duration<double, std::milli>(t1 - t0).count();
}

}  // namespace

int main() {
  Position bb_empty{};
  ArrayBoard arr_empty{};

  // Kiểm chứng kết quả giống nhau trước khi đo.
  const uint64_t p_bb = Engine::perft(bb_empty, 9);
  const uint64_t p_arr = perft_array(arr_empty, 9);
  if (p_bb != p_arr) {
    std::cerr << "LỆCH perft: " << p_bb << " vs " << p_arr << "\n";
    return 1;
  }

  volatile uint64_t sink = 0;
  constexpr int PERFT_RUNS = 20;
  const double bb_perft_ms =
      measure_ms([&] { sink += Engine::perft(bb_empty, 9); }, PERFT_RUNS);
  const double arr_perft_ms =
      measure_ms([&] { sink += perft_array(arr_empty, 9); }, PERFT_RUNS);

  // Đo alpha-beta từ thế trống ở độ sâu 9 (mức 5).
  uint64_t nodes_bb = 0;
  uint64_t nodes_arr = 0;
  const int s_bb = alphabeta_score(bb_empty, Side::X, 0, 9, -1000, 1000, nodes_bb);
  const int s_arr =
      alphabeta_score(arr_empty, Side::X, 0, 9, -1000, 1000, nodes_arr);
  if (s_bb != s_arr || nodes_bb != nodes_arr) {
    std::cerr << "LỆCH alpha-beta!\n";
    return 1;
  }

  constexpr int AB_RUNS = 500;
  const double bb_ab_ms = measure_ms(
      [&] {
        uint64_t v = 0;
        sink += static_cast<uint64_t>(
            alphabeta_score(bb_empty, Side::X, 0, 9, -1000, 1000, v) + 1000);
        sink += v;
      },
      AB_RUNS);
  const double arr_ab_ms = measure_ms(
      [&] {
        uint64_t v = 0;
        sink += static_cast<uint64_t>(
            alphabeta_score(arr_empty, Side::X, 0, 9, -1000, 1000, v) + 1000);
        sink += v;
      },
      AB_RUNS);

  std::cout << "Benchmark Bitboard (2x uint16_t, sizeof=" << sizeof(Position)
            << "B) vs Mảng (array<int8_t,9>, sizeof=" << sizeof(ArrayBoard)
            << "B)\n";
  std::cout << "perft(9) = " << p_bb << " nút (" << PERFT_RUNS << " lần):\n";
  std::cout << "  Bitboard: " << (bb_perft_ms / PERFT_RUNS) << " ms/lần\n";
  std::cout << "  Mảng:     " << (arr_perft_ms / PERFT_RUNS) << " ms/lần\n";
  std::cout << "  Tỉ lệ:    bitboard nhanh hơn "
            << (arr_perft_ms / bb_perft_ms) << "x\n";
  std::cout << "alpha-beta(9) từ bàn trống = " << nodes_bb << " nút ("
            << AB_RUNS << " lần):\n";
  std::cout << "  Bitboard: " << (bb_ab_ms / AB_RUNS) << " ms/lần\n";
  std::cout << "  Mảng:     " << (arr_ab_ms / AB_RUNS) << " ms/lần\n";
  std::cout << "  Tỉ lệ:    bitboard nhanh hơn " << (arr_ab_ms / bb_ab_ms)
            << "x\n";
  return sink == 0 ? 1 : 0;
}
