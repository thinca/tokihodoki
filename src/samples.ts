export interface Sample {
  name: string;
  url: string;
}

/**
 * The intro samples of slither, nurikabe and sudoku come from pzprjs test data; the others were made
 * with scripts/generate-samples.ts. Clue positions in slither and sudoku are symmetric under a half
 * turn, as is customary, and the tiers follow the generator: intro and the unlabeled ones need no assumption, and
 * 難しめ needs a few short ones.
 */
export const samples: Sample[] = [
  { name: "スリザーリンク 5×5 (入門)", url: "slither/5/5/cbcbcddad" },
  { name: "スリザーリンク 8×8", url: "slither/8/8/g662bk21233bbgcg021dgdgc31321dk286a" },
  { name: "スリザーリンク 10×10 (難しめ)", url: "slither/10/10/g3726c11ch71bh617bg1513ci5011125bi2163bg816ch26dh10b6273c" },
  { name: "ぬりかべ 5×5 (入門)", url: "nurikabe/5/5/g5k2o1k3g" },
  { name: "ぬりかべ 8×8", url: "nurikabe/8/8/h2s1j3j7i1h3s4u5" },
  { name: "ぬりかべ 8×8 (難しめ)", url: "nurikabe/8/8/1l1k4zh4g3h4i4r3k" },
  { name: "へやわけ 6×6 (入門)", url: "heyawake/6/6/ii8ccc0fps1g0g0g20g0" },
  { name: "へやわけ 6×6", url: "heyawake/6/6/55cc550fovvog1i2121h" },
  { name: "へやわけ 8×8 (難しめ)", url: "heyawake/8/8/20g4h59aagk01vvg1s001s00g1g430g30" },
  { name: "数独 4×4 (入門)", url: "sudoku/4/4/g1k23k3g" },
  { name: "数独 9×9", url: "sudoku/9/9/g3g6i7h2h574k4i2g1m69h7g3h13m5g4i6k852h9h9i8g6g" },
];
