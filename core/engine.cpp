#include "engine.hpp"

#include <limits>
#include <algorithm>
#include <charconv>
#include <cmath>

namespace kydai {
namespace {

std::vector<std::string_view> split_ws(std::string_view line) {
  std::vector<std::string_view> out;
  std::size_t i = 0;
  while (i < line.size()) {
    while (i < line.size() &&
           (line[i] == ' ' || line[i] == '\t' || line[i] == '\r' ||
            line[i] == '\n')) {
      ++i;
    }
    if (i >= line.size()) break;
    std::size_t start = i;
    while (i < line.size() && line[i] != ' ' && line[i] != '\t' &&
           line[i] != '\r' && line[i] != '\n') {
      ++i;
    }
    out.push_back(line.substr(start, i - start));
  }
  return out;
}

// Ép nguyên nghiêm ngặt bằng from_chars để từ chối rác đuôi như "1abc" mà không ném ngoại lệ.
std::optional<int64_t> parse_int(std::string_view sv) noexcept {
  if (sv.empty()) return std::nullopt;
  int64_t value = 0;
  const char* first = sv.data();
  const char* last = sv.data() + sv.size();
  auto [ptr, ec] = std::from_chars(first, last, value);
  if (ec != std::errc{} || ptr != last) return std::nullopt;
  return value;
}

const char* kind_str(NodeKind kind) noexcept {
  switch (kind) {
    case NodeKind::INNER:
      return "INNER";
    case NodeKind::WIN:
      return "WIN";
    case NodeKind::DRAW:
      return "DRAW";
    case NodeKind::LIMIT:
      return "LIMIT";
    case NodeKind::CUT:
      return "CUT";
  }
  return "INNER";
}

const char* bound_str(Bound bound) noexcept {
  switch (bound) {
    case Bound::EXACT:
      return "EXACT";
    case Bound::UPPER:
      return "UPPER";
    case Bound::LOWER:
      return "LOWER";
  }
  return "EXACT";
}

Move best_move_from_tree(const std::vector<SearchNode>& nodes) noexcept {
  Move best_move = 0;
  int best_score = -10000;
  for (const auto& n : nodes) {
    if (n.parent == 0 && n.kind != NodeKind::CUT) {
      if (best_move == 0 || n.score > best_score) {
        best_score = n.score;
        best_move = n.move;
      }
    }
  }
  return best_move;
}

}  // namespace

Engine::Engine(ClockFn clock) : clock_(std::move(clock)) {
  if (!clock_) {
    clock_ = []() noexcept { return 0.0; };
  }
}

uint64_t Engine::perft(Position pos, int depth) noexcept {
  if (depth == 0 || pos.winner().has_value()) return 1;
  const uint16_t occ = pos.occupied();
  const Side side = pos.side_to_move();
  uint64_t total = 1;
  for (Move m = 1; m <= 9; ++m) {
    if ((occ & square_bit(m)) == 0) {
      total += perft(pos.with_move(m, side), depth - 1);
    }
  }
  return total;
}

std::vector<std::string> Engine::send(std::string_view line) {
  const auto tokens = split_ws(line);
  if (tokens.empty()) return {"error BAD_COMMAND"};

  const std::string_view cmd = tokens[0];
  if (cmd == "uci") {
    if (tokens.size() != 1) return {"error BAD_COMMAND"};
    return {"id name KyDai", "uciok"};
  }
  if (cmd == "position") return handle_position(tokens);
  if (cmd == "status") return handle_status(tokens);
  if (cmd == "legal") return handle_legal(tokens);
  if (cmd == "go") return handle_go(tokens);
  if (cmd == "perft") return handle_perft(tokens);

  return {"error BAD_COMMAND"};
}

std::vector<std::string> Engine::handle_position(
    const std::vector<std::string_view>& tokens) {
  if (tokens.size() < 2 || tokens[1] != "startpos") {
    return {"error BAD_COMMAND"};
  }

  // Dựng trên bản sao tạm để nếu có nước sai thì thế cờ cũ của engine giữ nguyên.
  Position next{};
  if (tokens.size() > 2) {
    if (tokens[2] != "moves" || tokens.size() == 3) {
      return {"error BAD_COMMAND"};
    }
    for (std::size_t i = 3; i < tokens.size(); ++i) {
      const auto parsed = parse_int(tokens[i]);
      if (!parsed.has_value()) return {"error BAD_COMMAND"};
      const int move_idx = static_cast<int>(i - 2);  // đánh số từ 1
      if (*parsed < 1 || *parsed > 9) {
        return {"error ILLEGAL_MOVE " + std::to_string(move_idx)};
      }
      const Move sq = static_cast<Move>(*parsed);
      if (next.is_game_over() || !next.is_empty(sq)) {
        return {"error ILLEGAL_MOVE " + std::to_string(move_idx)};
      }
      next = next.with_move(sq, next.side_to_move());
    }
  }

  pos_ = next;
  return {};
}

std::vector<std::string> Engine::handle_status(
    const std::vector<std::string_view>& tokens) const {
  if (tokens.size() != 1) return {"error BAD_COMMAND"};

  for (Side s : {Side::X, Side::O}) {
    if (const auto idx = pos_.win_line_index(s); idx.has_value()) {
      const auto& l = WIN_LINES[*idx];
      return {std::string("status WIN ") + side_char(s) + " " +
              std::to_string(l[0]) + " " + std::to_string(l[1]) + " " +
              std::to_string(l[2])};
    }
  }
  if (pos_.occupied() == FULL_BOARD) {
    return {"status DRAW"};
  }
  return {std::string("status PLAYING ") + side_char(pos_.side_to_move())};
}

std::vector<std::string> Engine::handle_legal(
    const std::vector<std::string_view>& tokens) const {
  if (tokens.size() != 1) return {"error BAD_COMMAND"};

  std::string out = "legal";
  if (!pos_.is_game_over()) {
    const uint16_t occ = pos_.occupied();
    for (Move sq = 1; sq <= 9; ++sq) {
      if ((occ & square_bit(sq)) == 0) {
        out += ' ';
        out += static_cast<char>('0' + sq);
      }
    }
  }
  return {out};
}

std::vector<std::string> Engine::handle_perft(
    const std::vector<std::string_view>& tokens) const {
  if (tokens.size() != 2) return {"error BAD_COMMAND"};
  const auto depth = parse_int(tokens[1]);
  if (!depth.has_value() || *depth < 0 || *depth > 9) {
    return {"error BAD_COMMAND"};
  }
  const uint64_t count = perft(pos_, static_cast<int>(*depth));
  return {"perft " + std::to_string(count)};
}

std::vector<std::string> Engine::handle_go(
    const std::vector<std::string_view>& tokens) {
  std::optional<int64_t> level;
  std::optional<int64_t> max_nodes;
  std::optional<int64_t> movetime_ms;
  std::optional<int64_t> tree_depth;

  for (std::size_t i = 1; i < tokens.size(); i += 2) {
    if (i + 1 >= tokens.size()) return {"error BAD_COMMAND"};
    const std::string_view key = tokens[i];
    const auto val = parse_int(tokens[i + 1]);
    if (!val.has_value()) return {"error BAD_COMMAND"};

    if (key == "level") {
      if (level.has_value()) return {"error BAD_COMMAND"};
      level = *val;
    } else if (key == "nodes") {
      if (max_nodes.has_value() || *val <= 0) return {"error BAD_COMMAND"};
      max_nodes = *val;
    } else if (key == "movetime") {
      if (movetime_ms.has_value() || *val < 0) return {"error BAD_COMMAND"};
      movetime_ms = *val;
    } else if (key == "tree") {
      if (tree_depth.has_value() || *val < 0) return {"error BAD_COMMAND"};
      tree_depth = *val;
    } else {
      return {"error BAD_COMMAND"};
    }
  }

  if (!level.has_value()) return {"error BAD_COMMAND"};
  if (*level < 1 || *level > 5) return {"error BAD_LEVEL"};
  if (pos_.is_game_over()) return {"error GAME_OVER"};

  const int target_depth =
      std::min(LEVEL_DEPTH[static_cast<std::size_t>(*level)],
               9 - pos_.move_count());
  // Kẹp trước khi ép về int: số quá lớn mà ép thẳng sẽ tràn thành số âm hoặc số nhỏ.
  constexpr int64_t INT_LIMIT = std::numeric_limits<int>::max();
  const int node_budget =
      static_cast<int>(std::min(max_nodes.value_or(0), INT_LIMIT));
  const int64_t time_budget = movetime_ms.value_or(-1);

  const SearchResult res =
      search_iterative(target_depth, node_budget, time_budget);

  std::vector<std::string> out;
  if (tree_depth.has_value()) {
    const int max_ply = static_cast<int>(std::min(*tree_depth, INT_LIMIT));
    out.reserve(res.tree.size() + 2);
    for (const auto& n : res.tree) {
      if (n.ply > max_ply) continue;
      std::string row = "info node " + std::to_string(n.id) + " " +
                        std::to_string(n.parent) + " " +
                        std::to_string(n.move) + " " + std::to_string(n.ply) +
                        " " + kind_str(n.kind);
      if (n.kind == NodeKind::CUT) {
        row += " - -";
      } else {
        row += " " + std::to_string(n.score) + " " + bound_str(n.bound);
      }
      out.push_back(std::move(row));
    }
  }

  out.push_back("info depth " + std::to_string(res.depth) + " score " +
                std::to_string(res.score) + " nodes " +
                std::to_string(res.nodes) + " cut " + std::to_string(res.cut) +
                " time " + std::to_string(res.elapsed_ms));
  out.push_back("bestmove " + std::to_string(res.best_move));
  return out;
}

SearchResult Engine::search_iterative(int max_depth, int max_nodes,
                                      int64_t movetime_ms) const {
  const double start_ms = clock_();
  const Side me = pos_.side_to_move();

  SearchResult kept{};
  int total_nodes = 0;

  // Đào sâu dần từ 1 tới max_depth; lượt 1 luôn chạy xong để luôn có nước đi.
  for (int d = 1; d <= max_depth; ++d) {
    const bool can_abort = (d > 1);
    if (can_abort && movetime_ms >= 0 && (clock_() - start_ms) >= movetime_ms) {
      break;
    }

    std::vector<SearchNode> tree;
    tree.reserve(256);
    int iter_nodes = 0;
    int iter_cut = 0;
    bool aborted = false;

    auto rec = [&](auto&& self, Position p, int parent, Move move, int ply,
                   int alpha, int beta) -> int {
      if (can_abort) {
        if (max_nodes > 0 && (total_nodes + iter_nodes + 1) > max_nodes) {
          aborted = true;
          return 0;
        }
        if (movetime_ms >= 0 && (clock_() - start_ms) >= movetime_ms) {
          aborted = true;
          return 0;
        }
      }

      const int id = static_cast<int>(tree.size());
      tree.push_back(
          SearchNode{id, parent, move, ply, NodeKind::INNER, 0, Bound::EXACT});
      ++iter_nodes;

      if (const auto w = p.winner(); w.has_value()) {
        const int s = (100 - ply) * (*w == me ? 1 : -1);
        tree[id].kind = NodeKind::WIN;
        tree[id].score = s;
        return s;
      }

      std::array<Move, 9> free_moves{};
      int free_count = 0;
      const uint16_t occ = p.occupied();
      for (Move sq : SEARCH_ORDER) {
        if ((occ & square_bit(sq)) == 0) {
          free_moves[free_count++] = sq;
        }
      }

      if (free_count == 0) {
        tree[id].kind = NodeKind::DRAW;
        tree[id].score = 0;
        return 0;
      }

      if (ply == d) {
        const int s = p.heuristic(me);
        tree[id].kind = NodeKind::LIMIT;
        tree[id].score = s;
        return s;
      }

      // Fail-soft alpha-beta: ghi nhớ cửa sổ gốc a0/b0 để phân biệt UPPER/LOWER/EXACT.
      const bool maximizing = (ply % 2 == 0);
      const int a0 = alpha;
      const int b0 = beta;
      int best = maximizing ? -INF : INF;
      const Side mover = maximizing ? me : other(me);

      for (int i = 0; i < free_count; ++i) {
        const Move sq = free_moves[i];
        const int s = self(self, p.with_move(sq, mover), id, sq, ply + 1, alpha,
                           beta);
        if (aborted) return 0;

        if (maximizing ? (s > best) : (s < best)) best = s;
        if (maximizing) {
          if (best > alpha) alpha = best;
        } else {
          if (best < beta) beta = best;
        }

        if (alpha >= beta) {
          for (int j = i + 1; j < free_count; ++j) {
            tree.push_back(SearchNode{static_cast<int>(tree.size()), id,
                                      free_moves[j], ply + 1, NodeKind::CUT, 0,
                                      Bound::EXACT});
            ++iter_cut;
          }
          break;
        }
      }

      tree[id].score = best;
      tree[id].bound = (best <= a0)   ? Bound::UPPER
                       : (best >= b0) ? Bound::LOWER
                                      : Bound::EXACT;
      return best;
    };

    const int root_score = rec(rec, pos_, -1, 0, 0, -INF, INF);
    total_nodes += iter_nodes;
    if (aborted || (can_abort && max_nodes > 0 && total_nodes > max_nodes)) {
      break;
    }

    kept.depth = d;
    kept.score = root_score;
    kept.nodes = iter_nodes;
    kept.cut = iter_cut;
    kept.best_move = best_move_from_tree(tree);
    kept.tree = std::move(tree);
  }

  const double elapsed = clock_() - start_ms;
  kept.elapsed_ms = elapsed > 0.0 ? static_cast<int64_t>(std::llround(elapsed)) : 0;
  return kept;
}

}  // namespace kydai
