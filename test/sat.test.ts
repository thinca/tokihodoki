import { describe, expect, it } from "vitest";
import { SatSolver, addCount, negative, positive, solveUniquely, type Literal } from "../src/core/sat.ts";

/** A small linear congruential generator, so that failures can be replayed. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2 ** 31;
    return state / 2 ** 31;
  };
}

function randomClauses(next: () => number, variables: number, count: number): Literal[][] {
  return Array.from({ length: count }, () =>
    Array.from({ length: 1 + Math.floor(next() * 3) }, () => {
      const v = Math.floor(next() * variables);
      return next() < 0.5 ? positive(v) : negative(v);
    }),
  );
}

const holds = (lit: Literal, values: boolean[]) => values[lit >> 1] === !(lit & 1);
const satisfies = (clauses: Literal[][], values: boolean[]) => clauses.every((clause) => clause.some((lit) => holds(lit, values)));

function assignments(variables: number): boolean[][] {
  return Array.from({ length: 2 ** variables }, (_, bits) => Array.from({ length: variables }, (_, v) => ((bits >> v) & 1) === 1));
}

function solverWith(variables: number, clauses: Literal[][]): SatSolver {
  const solver = new SatSolver();
  for (let v = 0; v < variables; v++) solver.newVariable();
  for (const clause of clauses) solver.addClause(clause);
  return solver;
}

describe("SAT solver", () => {
  it("agrees with trying every assignment on random clauses", () => {
    const next = random(1);
    for (let round = 0; round < 300; round++) {
      const variables = 3 + Math.floor(next() * 8);
      const clauses = randomClauses(next, variables, Math.floor(next() * variables * 5));
      const solver = solverWith(variables, clauses);
      const found = solver.solve();
      expect(found).toBe(assignments(variables).some((values) => satisfies(clauses, values)));
      if (found) expect(satisfies(clauses, Array.from({ length: variables }, (_, v) => solver.value(v)))).toBe(true);
    }
  });

  it("solves again with clauses added after a solve", () => {
    const next = random(2);
    for (let round = 0; round < 100; round++) {
      const variables = 4 + Math.floor(next() * 6);
      const clauses: Literal[][] = [];
      const solver = solverWith(variables, []);
      for (let step = 0; step < 6; step++) {
        const added = randomClauses(next, variables, variables);
        clauses.push(...added);
        for (const clause of added) solver.addClause(clause);
        expect(solver.solve()).toBe(assignments(variables).some((values) => satisfies(clauses, values)));
      }
    }
  });

  it("agrees with trying every assignment on hard random 3-SAT", () => {
    const next = random(3);
    for (let round = 0; round < 40; round++) {
      const variables = 12;
      const clauses = Array.from({ length: 51 }, () =>
        Array.from({ length: 3 }, () => (next() < 0.5 ? positive : negative)(Math.floor(next() * variables))),
      );
      expect(solverWith(variables, clauses).solve()).toBe(assignments(variables).some((values) => satisfies(clauses, values)));
    }
  });

  it("finds a solution hidden in many clauses, learning and forgetting on the way", () => {
    const next = random(4);
    const variables = 250;
    const hidden = Array.from({ length: variables }, () => next() < 0.5);
    const clauses: Literal[][] = [];
    while (clauses.length < variables * 4.2) {
      const clause = Array.from({ length: 3 }, () => (next() < 0.5 ? positive : negative)(Math.floor(next() * variables)));
      if (satisfies([clause], hidden)) clauses.push(clause);
    }
    const solver = solverWith(variables, clauses);
    expect(solver.solve()).toBe(true);
    expect(satisfies(clauses, Array.from({ length: variables }, (_, v) => solver.value(v)))).toBe(true);
  });

  it("refutes the pigeonhole principle", () => {
    const holes = 5;
    const solver = new SatSolver();
    const at = (pigeon: number, hole: number) => pigeon * holes + hole;
    for (let v = 0; v < (holes + 1) * holes; v++) solver.newVariable();
    for (let p = 0; p <= holes; p++) solver.addClause(Array.from({ length: holes }, (_, h) => positive(at(p, h))));
    for (let h = 0; h < holes; h++) {
      for (let p = 0; p <= holes; p++) for (let q = p + 1; q <= holes; q++) solver.addClause([negative(at(p, h)), negative(at(q, h))]);
    }
    expect(solver.solve()).toBe(false);
  });

  it.each([
    [5, 0, 0],
    [5, 2, 2],
    [6, 3, 3],
    [4, 4, 4],
    [3, 4, 4],
    [5, 0, 1],
    [5, 2, 5],
    [6, 1, 3],
    [4, 3, 2],
  ])("makes between %i literals true at least %i and at most %i", (n, least, most) => {
    const solver = solverWith(n, []);
    const lits = Array.from({ length: n }, (_, v) => (v % 2 ? negative(v) : positive(v)));
    addCount(solver, lits, least, most);
    const trueCount = (values: boolean[]) => lits.filter((lit) => holds(lit, values)).length;
    const allowed = (values: boolean[]) => trueCount(values) >= least && trueCount(values) <= most;
    const ways = assignments(n).filter(allowed).length;
    const variables = Array.from({ length: n }, (_, v) => v);
    const result = solveUniquely(solver, variables, () => [], Infinity);
    expect(result.status).toBe(ways === 0 ? "contradiction" : ways === 1 ? "solved" : "multiple");
    if (result.values) expect(allowed(result.values)).toBe(true);
    const counting = solverWith(n, []);
    addCount(counting, lits, least, most);
    let found = 0;
    while (counting.solve()) {
      found++;
      counting.addClause(variables.map((v) => (counting.value(v) ? negative(v) : positive(v))));
    }
    expect(found).toBe(ways);
  });

  it("counts the solutions left by the cuts", () => {
    // Two variables, a cut ruling out both false: three solutions, so not unique.
    const solver = solverWith(2, []);
    const cut = (value: (v: number) => boolean) => (!value(0) && !value(1) ? [[positive(0), positive(1)]] : []);
    expect(solveUniquely(solver, [0, 1], cut, Infinity).status).toBe("multiple");
    const only = solverWith(2, [[negative(0)], [negative(1)]]);
    expect(solveUniquely(only, [0, 1], cut, Infinity).status).toBe("contradiction");
  });
});
