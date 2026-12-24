import { describe, expect, it } from "vitest";
import { decodeSharedBoard } from "../src/core/board-code.ts";
import { decodeRecord, replay } from "../src/core/play-record.ts";
import { parsePzprUrl } from "../src/core/pzpr-url.ts";
import { statesEqual } from "../src/core/types.ts";
import { findPuzzleByPzprId, puzzles } from "../src/puzzles/registry.ts";

/**
 * Texts as players shared them. Never replace one to make a test pass: it stands for the URLs
 * already out there, which would stop opening too. A new format adds its own beside these.
 */
const SHARED = [
  {
    url: "slither/5/5/cbcbcddad",
    board: "10U3XEMdMxJriRBA_vPAyivdWdW",
    record: "2p2JclqpjxFQrEdGSe75wNmRdowWaiqvp0oHtZdnqpu4Mp-3yzgxdT0WVeI8HBLKBVt",
  },
  {
    url: "nurikabe/5/5/g5k2o1k3g",
    board: "10ABEml75DMo_Qj",
    record: "2VRDaoVpY2-iOtEBfou6fvmTDyeXDSlxBVmUxr9",
  },
  {
    url: "heyawake/6/6/3jjjj0u001pvg2h5h",
    board: "1kQPk8TRSuii_mUzhDlD",
    record: "2flE2_CDYHJlTrtTXvaxXLoKagV9GwCEslYjdw2WOAqPs1J2r9",
  },
  {
    url: "sudoku/4/4/g1k23k3g",
    board: "1SBBLeJR2cMxm0_CDZ",
    record: "263OFujq3OBLix7MlNjVJNFCtJaVp1BVr3Wj6GRf",
  },
  {
    url: "akari/6/6/nekcakbl",
    board: "1gfGNX4Cmo_7OGZR2uj",
    record: "2EKGucPcyuwefIB8QHy7xbVJVrLKXvoAOxt2sQ9yfUkaWb9",
  },
  {
    url: "shikaku/6/6/j3g56h6t6h23g5j",
    board: "1qo3XEMdMxJriRC588Mmv3oXnoG",
    record: "2wQJ0UzYmL1z9Q4rm6qUMUWMOEAwtPryEUUAbkTDce5_ek0PBMDGUETlQJL_oVpvBVt",
  },
  {
    url: "hashikake/7/7/i2h1m4h6g3h2n2i2m3g3g2g",
    board: "1Y9HOM-PjdDWla",
    record: "2BRBpRI7uvQ--GbliZEQ8S_V4WKV9BzLrUt",
  },
  {
    url: "mashu/6/6/i90366003000",
    board: "12m3XEMdMxJriRGyhEcxrSQifC2",
    record: "27-QflRiXolY946PePAU6wu13QwzG9XBQk-dkrgkFxU9CMOMB8yqc8_hjneSJxIkBVt",
  },
  {
    url: "yajilin/6/6/g21a31a11b21h3110c41b31a11a33",
    board: "1JJQXGplqTQ-Gw07k25SnpDjD",
    record: "26Yes3F1_cwK4e7YVy0uYrb4-Q1hbpfzLYWNMbPTkRbIeTcsKhwq6J2FIWy9",
  },
  {
    url: "numlin/6/6/i3g3g6h52o1g241l4g65",
    board: "1T43XEMdMxJriRELaY3QHCJlM52",
    record: "2EvQHxa3uT0uTUv_Qz9dqpe7CAYcQGj0mUa9hWW_D60KxhAbRzRpCudZsF_itKgIBVt",
  },
  {
    url: "evolmino/6/6/000090i02210f8p16j00qb",
    board: "1QGYFU2dfmalzff__D",
    record: "2OtX8X0b6qVnjBwjMzbeYUIXuqAdCcUtUhHfo1FsNC6Wb9",
  },
];

function load(url: string) {
  const parsed = parsePzprUrl(url)!;
  const def = findPuzzleByPzprId(parsed.pid)!;
  return { def, problem: def.decode(parsed) };
}

it("pins a text of every puzzle", () => {
  const pinned = new Set(SHARED.map(({ url }) => load(url).def));
  expect(puzzles.filter((def) => !pinned.has(def)).map((def) => def.name)).toEqual([]);
});

// Whether the board is solved tells the order of the elements apart from the numbers they have now.
describe.each(SHARED)("$url", ({ url, board, record }) => {
  const { def, problem } = load(url);
  const shared = decodeSharedBoard(def, problem, board);
  const decoded = decodeRecord(def, problem, record);

  it("opens the board, solved, with its last move and hint", () => {
    expect(shared).not.toBeNull();
    expect(def.check(problem, shared!.state).solved).toBe(true);
    expect(shared!.hint).toEqual({ level: 4, step: 2 });
    const last = decoded!.record.moves.findLast((m) => m.kind === "changes")!;
    const indices = (changes: { index: number }[]) => changes.map((ch) => ch.index).sort((a, b) => a - b);
    expect(indices(shared!.lastMove)).toEqual(indices(last.changes));
  });

  it("replays the record to that board", () => {
    expect(decoded!.precision).toBe("second");
    const kinds = decoded!.record.moves.map((m) => m.kind).join(" ");
    expect(kinds).toMatch(/^(changes )?changes hint trial changes reject trial changes accept changes changes$/);
    expect(decoded!.record.moves.every((m, i, moves) => i === 0 || m.time > moves[i - 1].time)).toBe(true);
    expect(statesEqual(replay(def, problem, decoded!.record).state, shared!.state)).toBe(true);
  });
});

describe("a board with few cells decided", () => {
  const { def, problem } = load("nurikabe/5/5/g5k2o1k3g");
  const decided = (cells: number[]) => cells.flatMap((value, index) => (def.isEditable(problem, "cells", index) && value !== 0 ? [[index, value]] : []));

  it("opens", () => {
    const shared = decodeSharedBoard(def, problem, "1MUNijr")!;
    expect(decided(shared.state.cells)).toEqual([
      [2, 1],
      [24, 2],
    ]);
    expect(shared.lastMove).toEqual([]);
    expect(shared.hint).toBeUndefined();
  });

  it("starts a record, with the times roughly told", () => {
    const { record, precision } = decodeRecord(def, problem, "2ShJ0mJtQWrRGCZHW")!;
    expect(precision).toBe("rough");
    expect(record.moves.map((m) => m.time)).toEqual([6000, 30000]);
    expect(decided(replay(def, problem, record).state.cells)).toEqual([
      [2, 1],
      [3, 1],
      [4, 2],
      [24, 2],
    ]);
  });
});
