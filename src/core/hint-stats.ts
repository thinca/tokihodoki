import { NESTED_TECHNIQUE_ID, type Hint } from "./engine.ts";
import type { Problem, PuzzleDefinition, Technique } from "./types.ts";

/**
 * Figures of how hard the hints found a board, gathered while advancing by them: how often and how
 * far they had to assume, and how hard the techniques they needed were. They tell how hard a puzzle
 * is, and an improvement of the hints shows as smaller figures on the same puzzles.
 */
export class HintStats {
  private deductions = 0;
  private patterns = 0;
  /** The steps of each assumption, the assumption and its contradiction included, as the grader counts them. */
  private hypothesisLengths: number[] = [];
  private nestedSteps = 0;
  private insteadOfTechnique = 0;
  private decidedByTechniques = 0;
  private decidedByHypotheses = 0;
  private used = new Map<string, number>();
  private searchMs: number[] = [];

  private readonly techniques: readonly Technique<Problem>[];

  constructor(techniques: readonly Technique<Problem>[]) {
    this.techniques = techniques;
  }

  add(hint: Hint, searchMs: number): void {
    this.searchMs.push(searchMs);
    if (hint.type === "deduction") {
      this.deductions++;
      this.decidedByTechniques += hint.deduction.changes.length;
      this.use(hint.deduction.techniqueId);
      if (this.technique(hint.deduction.techniqueId)?.kind === "pattern") this.patterns++;
    } else if (hint.type === "hypothesis") {
      const { steps, conclusion } = hint.hypothesis;
      this.hypothesisLengths.push(steps.length + 1);
      this.decidedByHypotheses += conclusion.length;
      if (hint.insteadOfTechnique) this.insteadOfTechnique++;
      for (const step of steps) {
        if (step.techniqueId === NESTED_TECHNIQUE_ID) this.nestedSteps++;
        else this.use(step.techniqueId);
      }
    }
  }

  /** The figures, one per line. */
  lines(): string[] {
    const hypotheses = this.hypothesisLengths;
    const total = (values: number[]) => values.reduce((sum, v) => sum + v, 0);
    const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} 秒`;
    const hardest = [...this.used.keys()]
      .map((id) => this.technique(id))
      .filter((t) => t !== undefined)
      .sort((a, b) => b.difficulty - a.difficulty)[0];
    const lines = [
      `ヒント ${this.deductions + hypotheses.length} 回（手筋 ${this.deductions} 回、うち定石 ${this.patterns} 回／仮置き ${hypotheses.length} 回）`,
      hypotheses.length === 0
        ? "仮置きの手数: なし"
        : `仮置きの手数: 合計 ${total(hypotheses)}、最大 ${Math.max(...hypotheses)}、平均 ${(total(hypotheses) / hypotheses.length).toFixed(1)}`,
    ];
    if (this.nestedSteps > 0) lines.push(`1 段深い仮置き: ${this.nestedSteps} 回`);
    if (this.insteadOfTechnique > 0) lines.push(`手筋でも決まるのに仮置きで示したもの: ${this.insteadOfTechnique} 回`);
    lines.push(
      `決めた要素: 手筋で ${this.decidedByTechniques}、仮置きの結論で ${this.decidedByHypotheses}`,
      `使った手筋: ${this.used.size} 種類${hardest ? `（最も難しいもの: ${hardest.name}、難度 ${hardest.difficulty}）` : ""}`,
      `探索時間: 合計 ${seconds(total(this.searchMs))}、最長 ${seconds(Math.max(0, ...this.searchMs))}`,
    );
    return lines;
  }

  private use(id: string): void {
    this.used.set(id, (this.used.get(id) ?? 0) + 1);
  }

  private technique(id: string): Technique<Problem> | undefined {
    return this.techniques.find((t) => t.id === id);
  }

  static of<P extends Problem>(def: PuzzleDefinition<P>): HintStats {
    return new HintStats(def.techniques as unknown as readonly Technique<Problem>[]);
  }
}
