export interface Sample {
  name: string;
  url: string;
}

/**
 * The intro samples of slither, nurikabe, sudoku, Light Up and Shikaku come from pzprjs test data; the others were made
 * with scripts/generate-samples.ts. Clue positions in slither and sudoku are symmetric under a half
 * turn, as is customary, and the tiers follow the generator: intro and the unlabeled ones need no assumption, and
 * some of 難しめ need a few short ones.
 */
export const samples: Sample[] = [
  { name: "スリザーリンク 5×5 (入門)", url: "slither/5/5/cbcbcddad" },
  { name: "スリザーリンク 8×8", url: "slither/8/8/g662bk21233bbgcg021dgdgc31321dk286a" },
  { name: "スリザーリンク 10×10 (難しめ)", url: "slither/10/10/g3726c11ch71bh617bg1513ci5011125bi2163bg816ch26dh10b6273c" },
  { name: "ぬりかべ 5×5 (入門)", url: "nurikabe/5/5/g5k2o1k3g" },
  { name: "ぬりかべ 8×8", url: "nurikabe/8/8/h2s1j3j7i1h3s4u5" },
  { name: "ぬりかべ 8×8 (難しめ)", url: "nurikabe/8/8/1l1k4zh4g3h4i4r3k" },
  { name: "へやわけ 6×6 (入門)", url: "heyawake/6/6/iiqqqo07o00fg202g31" },
  { name: "へやわけ 6×6", url: "heyawake/6/6/3jjjj0u001pvg2h5h" },
  { name: "へやわけ 8×8 (難しめ)", url: "heyawake/8/8/410838q6hk8003vhvo7000fg01g32g3g11" },
  { name: "数独 4×4 (入門)", url: "sudoku/4/4/g1k23k3g" },
  { name: "数独 9×9", url: "sudoku/9/9/g3g6i7h2h574k4i2g1m69h7g3h13m5g4i6k852h9h9i8g6g" },
  { name: "美術館 6×6 (入門)", url: "akari/6/6/nekcakbl" },
  { name: "四角に切れ 6×6 (入門)", url: "shikaku/6/6/j3g56h6t6h23g5j" },
  { name: "橋をかけろ 7×7 (入門)", url: "hashikake/7/7/i2h1m4h6g3h2n2i2m3g3g2g" },
  { name: "橋をかけろ 10×10", url: "hashikake/10/10/h2g3g4g4g1w4k1m4i3g3g3i2q1m3i4g4g6h4g2i1h2i3g" },
  { name: "橋をかけろ 10×10 (難しめ)", url: "hashikake/10/10/p2g4h4h2t1h2g4i2m4h4g6h5i1p2l3g2h3g2i1g2h2g4g" },
  { name: "ましゅ 6×6 (入門)", url: "mashu/6/6/i90366003000" },
  { name: "ヤジリン 6×6 (入門)", url: "yajilin/6/6/g21a31a11b21h3110c41b31a11a33" },
  { name: "ナンバーリンク 6×6 (入門)", url: "numlin/6/6/i3g3g6h52o1g241l4g65" },
  { name: "シンカミノ 6×6 (入門)", url: "evolmino/6/6/000090i02210f8p16j00qb" },
];
