export interface Sample {
  name: string;
  url: string;
}

/** Small samples come from pzprjs test data; the others were made with scripts/generate-samples.ts. */
export const samples: Sample[] = [
  { name: "スリザーリンク 5×5 (入門)", url: "slither/5/5/cbcbcddad" },
  { name: "スリザーリンク 8×8", url: "slither/8/8/aakb01ac381daac068105b1ah0bg32c" },
  { name: "スリザーリンク 10×10", url: "slither/10/10/jaiabk6bj6b2dk61agaagbag132265akbg5b66b11b" },
  { name: "ぬりかべ 5×5 (入門)", url: "nurikabe/5/5/g5k2o1k3g" },
  { name: "ぬりかべ 8×8", url: "nurikabe/8/8/q2h1h2i2j5j2t1k4h11j1h" },
  { name: "ぬりかべ 8×8 (難しめ)", url: "nurikabe/8/8/g3x2h51g5p2v3i1k" },
  { name: "へやわけ 6×6 (入門)", url: "heyawake/6/6/lll155007rs12222j" },
  { name: "へやわけ 6×6", url: "heyawake/6/6/llllll067o0ug13i2h0" },
  { name: "へやわけ 8×8", url: "heyawake/8/8/518a2om5h8a00000fu000s000g0i42" },
  { name: "数独 4×4 (入門)", url: "sudoku/4/4/g1k23k3g" },
  { name: "数独 9×9", url: "sudoku/9/9/876k4l7k2h58h34g1g8h21h69l3g5g7m6i4h769j8j4g" },
];
