# Writing hints

Hints are there to help players learn to solve, not to hand them the answer.
A hint that is true but that the player cannot follow has failed.
When finding a hint quickly and making it easy to follow pull in different directions, make it easy to follow.
This document gathers what makes hints easy or hard to follow, learned from reviewing them on real boards.
Check new puzzles, techniques and messages against it.

## What a hint claims

### State the reason that actually holds

The reason a hint gives must be true as stated, not just lead to the right conclusion.

- Bad: in Nurikabe, a hint shades a cell because "no island reaches it", while a 5 can reach it by going around. That route only fails because it would cut off a black cell.
- Instead, use a technique whose reason is the one that holds, or state the real reason.

### Make counts and amounts true to the words

- Call a number of ways "few" (少ない, 限られている, 〜しかない) only when a player can try them one by one: at most `FEW_WAYS` (3).
  Bad: 「置く方法は 8 通りです。置き方の少ない部屋は…」.
  When there are more, give another reason or none.
- Match quantifiers to the count. Bad: 「1 通りですが、どれもルールに反します」. Write 「1 通りだけですが、その置き方は…」.
- Make the numbers a hint announces agree with what it then shows.
  - Bad: 「3 通りです」 followed by 「2 通りの置き方を順に見てみましょう」, after which the finished board appears without the 2 ways.
  - Bad: 「6 手ほどで矛盾が見つかるはずです」 followed by a replay of 5 steps.

- Count what a player counts on the board, leaving out what does not count and saying why.
  Bad: 「間に置けるブロックは多くても 3 つです」 with an arrow cell beside the earlier block among those counted, where a square would be of that block and no block of its own.
  Instead: 「そのブロックとブロック A の間で、□ を置いてもそのブロックとつながらない矢印のマスは B だけで、隣り合うマスは 1 つのブロックになるので、間に置けるブロックは多くても 2 つです」, with B on the cells counted alone.

### Say something

- A sentence must tell the player something they cannot already see.
  Bad: 「? は「黒マス」・「白マス」に決まります」, which names every possible value.
  When the values differ from place to place, refer to the board, which then shows what goes where, without naming the values.
- Do not tell again what `?` becomes when the sentence before already tells it (`tellsValue`).
  Bad: 「…? には 2 本の橋が必要です。? は「橋」に決まります。」
- Do not end with a fragment that restates the result.
  Bad: 「…2 つのシマがつながってしまいます。黒マス。」

### Introduce every term before using it

- A word a player may not know must be explained where it first appears, or come from a technique the hint names.
  - Bad: a hint said 「組のどちらが黒マスでも」 where no pair (組) had been introduced, because the pairs only acted through a chain of steps the text left out.
  - Name each pair with a label, say why it is a pair, and say what follows from it, step by step.
- Do not jump to a conclusion the player cannot reproduce.
  Bad: 「4 手目: ここが白マスになります」 with no visible reason.
- Tell a reason so that the player can check it on the board: which places are compared, and by how many cells or which shape they fail.
  Bad: 「つないだブロックの大きさや形が、ほかのブロックと合わなくなります」, which names neither the other block nor whether its size or its shape is at odds.
  Instead: 「A を C につないだブロックは 5 マス以上になるので、後にあるブロック D は 6 マス以上になるはずです。しかし、そうしてできるブロックの隣を避けると、D は広がっても 5 マスまでです」.
  That a shape has no room somewhere is told by a measure seen at a glance, not as a bare 「収まりません」, which asks the player to try every place: 「少なくとも縦に 3 マス分の高さがありますが、D が広がれるマス E の高さは 2 マス分しかありません」.
- A reason that holds whichever way something goes is told by a few cases that cover every way, each with a measure of its own (`reasonCases`).
  Bad: 「A を C につないだブロックの形は、どうつないでも、後にあるブロック D が広がれるマス E に収まりません」, which leaves the player to try every way to join them.
  Split the ways by a cell beside the block that it takes or leaves out, put each case on the board with the cells it then has to pass, and tell the measure that case fails by: 「点線で囲んだマスを通らない場合を考えます。その場合、ひとつながりのブロックにするには、盤面に □ を置いたマスをすべて通るしかありません。…いちばん下の行に □ が 2 つ以上入りますが、… E のいちばん下の行には 1 マスしかありません」. Call the cells a case is about by the dotted frame around them, as the labeled cells of the same view are framed too.
  The hint shows the cases one after another before what they decide, as a step of an assumption too.
  Before the cases it tells, with no case number, what they share and what they cover between them (`reasonCasesIntro`), and each case starts with what it supposes.
  Bad: 「ケース 1/5: A はまだ矢印のマスを含まないので、矢印のマスまで広げます。…」, a premise of all five told as the first of them.
  Instead: 「A はまだ矢印のマスを含まないので、矢印のマスまで広げます。…つなぎ方を 5 つのケースに分けて、順に確かめます。ケース 1〜2 は A を B につなぐとき、…です」, then 「ケース 1/5: A を B につなぐとき、点線で囲んだマスを通る場合を考えます。…」.
  What the fills are is told where they first show, in the first case.
  After the cases the hint tells only what they lead to (`afterCases`), with the reasons it has for ways no case covers, and draws only the places that names.
  Bad: 「A はまだ矢印のマスを含まないので、矢印のマスまで広げます。…A を B につないだブロックは、ケース 1〜2 で確かめたとおり、どうつないでも、…収まりません。…」, the premise and what each case found once more.
  Instead: 「ケース 1〜5 のつなぎ方はどれもできません。A が届く矢印のマスはほかにないので、A を E につなぐには D を通るしかありません。D は「□」に決まります。」
  Where the reason is read without its cases, as in the example of a technique or as the contradiction of a board, it is told whole and refers to no case.
  A case takes into account what it supposes: the cells its block passes are of that block, so that another block spreads neither over them nor beside them, nor past them.
  Bad: a case of a block going up from C, measured against all the cells D might spread over, most of which that very block has cut off.
  Instead, fill only the cells still left to the other block and tell by them: 「D は、そうしてできるブロックの □ の隣のマスを通れないので、広がれるのは E のうち水色で塗ったマスだけで、広がっても 4 マスまでです」.
- A count of cells is told by the cells it counts, shown on the board.
  Bad: 「そうしてできるブロックは 9 マス以上になる」 on a board that fills 3 cells of the block.
  Instead, fill a shortest way joining them in a lighter color and count it: 「黄色の 3 マスをつなぐのに、薄い黄色で示したように最短でもあと 6 マスが必要なので、9 マス以上になります」.
  What follows from the count goes in a sentence of its own: 「すると、矢印でそれより後にあるブロック C は 10 マス以上になるはずですが、…広がっても 4 マスまでです」.
- That something goes one way only is told by where it goes, not by how many ways were tried.
  Bad: 「…重なるずらし方は 17 通りあります。…しかし、15 通りでは、はみ出す B の □ が…接しないので、加えた □ になれません。1 通りでは、…。残るのは、右に 3 マス・下に 1 マスだけです」, which leaves the player to find the 17 and to try each.
  Instead, fill the room and the shape laid in it and tell what the place has that no other has: 「A は横に 3 マス並んでいます。B の □ と B が広がれるマス（水色）で横に 3 マス並び、B の □ に重なるか接するところは、黄色で塗った 1 か所だけです」.
  A shape that is no line is told by its longest run where that alone finds the place: 「A の □ には縦に 3 マス並ぶところがあります。…水色で縦に 3 マス並ぶところは、黄色で塗ったところにある 1 か所だけです」.
  What rules out the other places by how far a block spreads names the cells it may spread over, framed and lettered, so that the player can move them along, and tells which of them it may take there: 「ほかの場所では、A が広がれるマス C をいっしょにずらし、水色に重なるところだけを通って A をどう広げても、B の □ に重なりも接しもしません」.
  Bad: 「ほかの場所では、A が広がる分をいっしょにずらして考えても、…」, which shows no cell of what it speaks of.
  Bad: 「ほかの場所では、A が広がれるマス C をいっしょにずらして考えても、…」, where C moved along does come onto the □ of B, past cells B may not take.
  The few other places a shape may be laid are each put on the board as a case, with the cells that rule it out in a dotted frame and the cells the shape may spread over there filled lighter: 「ずらした A が広がれるのは、A が広がれるマスをずらした先のうち、B も広がれる薄い黄色のマスまでです。点線で囲んだ B の □ は、どちらも黄色のマスにも薄い黄色のマスにもありません」.
  Where the places a shape lies within the room are many, count instead those that also lay the other shape back within the room of the first, and go through these.
- Among the reasons that hold, tell the one checked most easily: a count of cells before a shape, and of shapes a height or a width, then cells on end, then how many cells lie in a row or a column, then two cells apart, then a run of cells laid over each place of the room that holds one.
  Bad: 「あるマスと、そこから上に 1 マス・右に 4 マスずれたマスを含みますが、…」 where the other block is simply too small: 「D は広がっても 4 マスまでです」.
- Name the cells a reason speaks of.
  Bad: 「あるマスと、そこから上に 2 マス・右に 4 マスずれたマスを含みます」, which leaves the player to find the two cells.
  Instead: 「G と C を含みます。C は G から上に 2 マス・右に 4 マスずれたマスです」.
  Where no few cases cover every way, the bare claim stays, without fills.
- A contradiction is told like any reason: which places are at odds, and by what count or measure.
  Bad: 「矢印で A のすぐ次のブロック B を、A に □ を 1 つ加えた形にできません」, which leaves the player to lay one block over the other in every way.
  Instead: 「前にあるブロック A は横に 3 マス並び、その 1 つ上の行にも □ があります。しかし、後にあるブロック B が広がれるマス C で横に 3 マス並ぶ行の 1 つ上の行には、広がれるマスがありません」, with A and C filled.
  Where no measure tells it but the shape lies nowhere in the room, say so with the two filled; name the two places alone only where not even that holds.
  A rule broken by more than two places is told by the one place that cannot be, with what it needs and why each place that might give it does not.
  Bad: 「この矢印の上に、前のブロックに □ を 1 つ加えた形で続くブロックを並べられません」, which names no block and leaves the whole arrow to try.
  Instead: 「矢印でブロック A より後にブロック B があるので、A のすぐ後に、A に □ を 1 つ加えた形のブロックが必要です。A は 2 マスなので、すぐ後のブロックは 3 マスです。しかし、ブロック B は 4 マスで、その大きさになりません。矢印のマス C に □ を置いても、その大きさのブロックにはなりません」, or a count of what fits between: 「A と B の間で □ を置ける矢印のマスは C の 1 マスだけなので、間に置けるブロックは多くても 1 つです。…B は 3 マス以下になるはずです。しかし、B はすでに 5 マスあります」.
  A bound that a third place gives is told with that place: 「ブロック A は 3 マス以上あるので、矢印でそれより後にあるブロック B は、4 マス以上になります。しかし、B のすぐ次のブロック C を、B に □ を 1 つ加えた形にできるのは、B が 3 マス以下のときだけです」.
  Where none of these holds, name the narrowest places the rule is broken between, with the numbers known of them: 「ブロック A は 1 マス、ブロック B は 6 マスで、どちらもこれ以上広がれません。…A と B の間に、2 マスから 5 マスまで 1 マスずつ大きくなるブロックがちょうど 4 つ必要です。しかし、間の矢印のマス C に □ をどう置いても、…続くようにはできません」.
  Places too many to tell one by one share a letter, so that the player still sees which they are.
  Reasons too many to tell one by one are told together, those of a kind in one sentence that names what each place is compared with.
  Bad: 「B、C、D、E、F、G と H までつなぐと、できるブロックの大きさや形が、同じ矢印の上のほかのブロックと合わなくなります」, which leaves the player to find the other block for each of the seven.
  Instead: 「B と C、D と E、F と G、H と I は、それぞれ同じ矢印の上で前後に続きます。A を B、C、D、E、F、G、I のどれにつないでも、できるブロックは、前後に続く相手と 1 マス違いの同じ形にできません」.
  Places a player sets aside at a glance are told together by what makes them do so, with what holds of them told as such and not as following from it: far apart is no proof.
  Bad: 「A を F と G のどちらにつないでも、できるブロックは、前後に続く相手と 1 マス違いの同じ形にできません」 of blocks ten cells away, which sends the player to check shapes they would never try.
  Bad: 「F と G は遠いので、つなげません」, as a block that far may well fit.
  Instead, fill a shortest way to the nearest of them and count it, then tell what a block that large asks of its arrow and that nothing gives it: 「B、C、F、G、I は、A とつなぐと、いちばん近い I でも、薄い黄色で示したように、すでにある □ も含めて少なくとも 6 マス増えます。どれにつないでも、前後に続く相手にも、それに合わせた大きさと形が要りますが、合うものはありません」.
  A block counts as far from `FAR_JOIN` cells more than the two it joins, the squares it takes in on the way among them.
  The count is told as what the block grows by, and the squares among them as on the board already, where there are any.
  Bad: 「最短であと 6 マスが必要です」 of a way that takes in two squares, which reads as six cells to place.
  A block that the blocks which might go right beside it rule out without their shapes is told by that, however near, in as few words as are true of what was checked: 「A を B までどうつないでも、できるブロックは同じ矢印でほかに □ を置けるマスすべてに接するので、前後に続くブロックを置けません」, or 「A を B までどうつないでも、同じ矢印でほかに □ を置けるマスは、できるブロックに接するか、□ を置いても 1 マス違いの大きさのブロックにならないので、前後に続くブロックを置けません」.
  Bad: 「できるブロックは、つなぎ方によらず、同じ矢印の上でそのすぐ前やすぐ後に置けるブロックのどれともつながってしまうので、前後に続くブロックがなくなります」, which takes three turns to say that it touches them.
  Where a block on the arrow lies among them, the cells past it are not looked at, and the hint speaks of 「そのすぐ前やすぐ後に来るブロックや □ を置けるマス」 and not of every cell of the arrow.
  A few such are told one by one with their sizes, each in a sentence: 「A を C までつないだブロックは 6〜9 マスですが、□ を置くとそのブロックとつながるマスには、別のブロックを置けず、矢印のマス B と D に □ を置いても、1 マス違いの大きさのブロックにはなりません」.
  A block near enough to try that no one reason is told of is told by a count where one tells of it (`Counts`): how many cells it has, or how many rows or columns it spans, or cells it has on end, against those the block right beside it may spread over.
  It takes a sentence or two of the hint's own text, with no fills and no cases: 「A を F までつなぐと、できるブロックは少なくとも横に 3 マス分の幅があります。前後に続くブロックを置ける矢印のマスは、それより後にある C と D だけですが、どちらに置いても横に 2 マス分までしか広がれません」, or of a block on the arrow 「A を C までつないだブロックは、□ を 1 つ除いても縦に 4 マス分の高さがありますが、矢印ですぐ前のブロック B は縦に 3 マス分までしか広がれません」.
  The cells that touch the block made or go with it by no size are spoken of only as not among those that may hold the block beside it, and the side is told, as the later block holds the shape of the earlier.
  The cells it names are drawn with the message alone, so that the hint rests on the same reasons with or without them.
  Bad: laying the block made over the block beside it in each place it might lie, one case a place, which takes some twenty lines a block and three fills over one another. A block that only this tells of keeps the bare claim.
  Where one shape lies nowhere in one room, the hint slides it over the room instead (`slides`): the cells every way of making the block holds, where they are in one piece, over the room of a later block.
  The shape is one that holds whichever way the block is made, never one way shown for all, and in one piece, as parts moved together do not read as one block: a block told only by ways that differ, or by cells lying apart, keeps the bare claim.
  The text beside it stays the same at every stop and tells in two sentences only what the movement does not show: what the yellow shape is, why the room has to hold it, and how many stops there are: 「黄色は、? に □ を置くとブロックに必ず入る形で、後にあるブロック B もこの形を含みます。B が広がれる水色の範囲でどうずらしても、× がはみ出します（4 通り）」.
  Bad: 「…に必ず入るマス（黄色）を、そのままずらして、B が広がれるマス（水色）に重ねます。水色のある行と列に収まる重ね方は 4 通りですが、どれも × のマスが水色から外れます」, which tells what the player is watching, and names the block twice.
  The stops are all the shifts that keep the shape within the rows and columns of the room, so that the player sees none is left out, and at most `MOST_SLIDE_STOPS`: past that the stops in the middle are watched no more than a claim is read.
  A shape with one such place is shown laid there, as a picture with nothing to play: 「…B が広がれる水色の範囲に置けるのは 1 か所だけで、そこでも × がはみ出します」.
  The letters stay over the copy, and the room keeps its edge drawn over it, so that both are read while the copy lies on them.
  Blocks that slides tell of by the room of one block are told together where the hint tells what it decides: 「B と C のどちらとつないでも、できるブロックの形は、どうずらしても、矢印で後にあるブロック E が広がれるマスに収まりません」.
  Such a block still counts as unchecked, as its message is read without the slide in a step of an assumption.
  Blocks whose reasons are alike but for a count are told together, by the count that holds of all.
  Bad: 「A を D までつないだブロックは 5 マス以上になるので、矢印でそれより後にあるブロック E は、6 マス以上になるはずです。しかし、そうしてできるブロックの隣を避けると、E は広がっても 4 マスまでです。A を F までつないだブロックは 4 マス以上になるので、…」 for five blocks.
  Instead: 「A を D、F、G、H、I のどれにつないでも、できるブロックは 4 マス以上になるので、矢印でそれより後にあるブロック E は、5 マス以上になるはずです。しかし、そうしてできるブロックの隣を避けると、E は広がっても 4 マスまでです」.
  A rule of the puzzle that such a reason rests on is told where the technique is described, not with each reason.
  Bad: 「矢印の上にはブロックが 2 つ以上あり、続くブロックは 1 マスずつ大きくなるので、どのブロックにも、すぐ前に 1 マス小さいブロックか、すぐ後に 1 マス大きいブロックが必要です。A を C までつないだブロックは 6〜9 マスです。…」 in a hint that goes on to three more blocks.
  A contradiction, which names no technique, tells the rule once.
- A step concluded from assuming further inside an assumption tells the rule that further assumption breaks, and where.
  Bad: 「A をさらに「□」と仮定すると、すぐに矛盾が見つかるので、…」 with no word of the contradiction.

### Name a technique only where it applies

- The technique a hint names must match the board as the player sees it.
  Bad: a pattern 「角から入る線（1 と 3）」 named where there is only a 1.
- When a deduction needs a variation of a technique, explain how the variation fits.
  An example is a 2-room that, with one black cell and some white cells decided, acts as a 1-room.
  Do not name the technique as if it applied directly.

### Do not mislead with the first step

- The first level steers what the player expects.
  - Bad: 「8 に注目しましょう」 ending in 「ここに 2 が入ります」. The player expects to place an 8.
  - Point at what gets decided, or at something that does not suggest a wrong answer.

### Never rely on uniqueness

- Do not decide anything because the puzzle has a single solution.
- Every deduction must follow from the rules.

## How a hint reasons

### Follow the path a person would take

- Prefer reasoning that goes forward by the rules over reasoning that lists every case.
  - Bad: 「この部屋には…黒マスを置く方法がありません」 found by listing all placements.
  - A player instead sees that, once the 3-room is decided, the cells above it are white. A cell of the 4-room then has to be black, and a split follows.
- When cases must be compared, keep them few. Show each on the board with the rule it breaks.
  Pruning cases with several rules at once (「4 通りあり、どの置き方でも ? は同じ」) is hard to follow, so break it into steps.
- Choose places to assume as a player would.
  - Prefer rooms with few placements, line ends with few ways on, and islands with few ways to grow.
  - Say why only when the reason is one a player can see and that holds (see `FEW_WAYS`).
  - Stay where the last move was made while an assumption there is about as short as any (`near`), by the steps the hint tells and not only those the search followed: a player works on one block until it is done.
    Bad: in Evolmino, assuming at a cell a block may spread to, then on the arrow far from it, then at that block again.
  - Tell what the assumption looks into, by the places on the board it is about, and that the hints go on there when the last move was made there: 「仮 は、ブロック A が広がれるマスです。引き続き、A がどこまで広がるかを調べます。」, 「仮 は、矢印でブロック A とブロック B の間にあるマスです。A と B の間にブロックをどう置けるかを調べます。」.
    Tell nothing where the element assumed lies at no such place, and give no reason it was not chosen by.
    Bad: 「置ける場所の少ないブロックです」 of a place the hints came to for another reason.

### Keep the steps that help and drop the rest

- An assumption replays only the steps its contradiction needs.
  Leave out moves that do not lead to it.
  - Bad: a step assuming further at a corner of the board, far from everything the contradiction rests on.
- An assumption ends at the first step that leaves the board breaking a rule, and names that rule.
  - Bad: going on after an island group is cut off, to end at bridges crossing.
- Prefer the assumption that reaches a contradiction in fewer steps, when a player can follow both alike.
- Among assumptions about as short as one another, prefer the one whose conclusion lets the board go on the furthest.
  An assumption that decides only its own place is followed by another assumption.
- Keep a step that makes the board easier to read even if the contradiction does not strictly need it.
  - An example is marking the cells beside a new black cell white, which shows how few places are left.
  - Only marks a player puts down at once after a move are such steps (`madeAtOnce`).
    - Bad: in Hashikake, counting the bridges of an island the contradiction does not go through.
  - Judge this by readability, not by step count alone.
- Steps that a single move asks for in the same way make one hint.
  An example is whitening around every black cell a move placed at once (`mergesAfterMove`).

### Ask for no mark the board already shows

- A hint that only marks what a player sees on the board without marking it is no help.
  - Bad: crossing out a link in 橋をかけろ because a bridge drawn across it closes it.
  - Bad: crossing out the links left at an island whose number is reached, which the board shows by the island's color.
  - Bad: in ましゅ, a cross on each side left of a cell the line has passed, which made half the hints of a board.
  - Give such marks in `evidentMarks`: the hints then take them as made, and neither put them nor count them as steps.
  - A mark that only serves the next step is told as a reason of that step instead.
    Bad: in ナンバーリンク, a cross between two lines from different numbers, then a line drawn the one way left.
    Instead: 「B へ進むと 3 と 5 がつながってしまうので、進める向きは ? しか残っていません」.
  - Put a mark that seldom helps only where a later move needs it (`onlyTowardKeyChange`).
    An example is a cross where a line would run into a dead end: two thirds of them in ましゅ led to no line.
  - Keep the marks a player has to count or compare for, as the sides left of a number reached in スリザーリンク.
  - Let the techniques treat such a place as decided, and leave it unmarked.

### Decide in one hint all that its reason decides

- A player who has followed a hint sees everything the same reason decides. Decide it in the same hint.
  - Bad: a hint that says 「B には多くても 0 本しかかけられません」 without crossing out B.
  - Decide every cell a room settles the same way in both ways the hint compares, and the cells beside both ends of a room when both ends stand alike.
- Leave out what another clue or an easier technique decides, even if right after.
  - A cell that is white because its room's number is reached is not decided by 「黒マスのとなりは白」 of a black cell next to it.
- A message that tells what differs from board to board where the reasoning does not, as how many cells apart two blocks lie, gives what it reads as without that (`alike`).
  Steps of an assumption are found again on boards without the steps left out, and those reading alike are told as one.
  Bad: two cells that no arrow cell takes, told in two steps because one lies 5 cells from the nearest block and the other 6.

### Tell a step that repeats once

- When a chain goes on by the same step, show the first step in full and then name only what each step makes.
  - Bad: 「B を黒マスにすると、E が白マスになるので、F が黒マスになります。F を黒マスにすると、G が白マスになるので、H が黒マスになります。…」.
  - Instead: 「…同じように、B から F、F から H が黒マスになります」.
- Do not split a cause and its result into sentences of their own when one sentence tells both.
  Bad: 「A が黒マスだと、白マスが分断されてしまいます。そのため B が黒マス…」. Write 「A が黒マスだと白マスが分断されてしまうので、B が黒マス…」.
- Keep a hint about as long as what it has to tell. A hint twice as long as another technique's for the same reasoning, with about as many steps, says something more than once.

### Choose what to show next

- Prefer the easiest technique, then the place that follows the player's last move.
- A deduction that tells part of its reason by nothing a player can check on the board (`unchecked`), as 「できるブロックの大きさや形が、同じ矢印の上のほかのブロックと合わなくなります」 of a block two cells away, gives way to any deduction told in full, though of a harder technique.
  It is given where there is no such deduction, and not turned into an assumption, which is no easier to follow.
- Prefer deductions that lead to visible progress (`isKeyChange`), such as lines rather than crosses in Slitherlink.
  A run of crosses that never leads to a line feels like no progress.

## Text

### Wording

- Write full sentences in the polite form (です／ます), in the same voice across puzzles.
- List two names as 「A と B」 and more as 「A、B、C」 (`listed` in `src/puzzles/common.ts`).
  Bad: 「B、C と D」, which reads as B and C on one side and D on the other.
  Tell that something holds of any of them as such: 「B、C、D のどれにつないでも」, not 「B、C、D までつなぐと」.
- Use Nikoli's terms, or the names commonly used among solvers when Nikoli has none.
- Link the explanation a name and idea come from (`source`). Mark links that download a file, such as （PDF）.
- Tell a technique that is a case of a more general one as such (`principles`), and name the case in the general one's description.
  Two techniques that reason the same way are learned once that way.
- Classify techniques consistently.
  - A basic rule (基本ルール) applies a rule to one place, whatever the numbers or shapes.
  - A pattern (定石) is a conclusion worth memorizing for particular numbers or shapes.
    A 0-room in Heyawake and the placements of a room are patterns.

### Refer by label, never by "this" or "here"

- Refer to places only by labels drawn on the board.
  - `?` marks what is decided.
    A step of an assumption names it by a letter instead, or by the letter of a reason on exactly the same places, since its answer is already on the board and nothing is left to ask.
  - Letters mark the reasons.
    They go in the order the player reads them: a text names A before B, and the cases shown before a step come before its message.
    Bad: 「E に □ を置くと、…ブロック A とつながります。…D と E を含みます。…B が広がれるマス C…」.
  - `仮` marks an assumption.
  - `!` marks a contradiction.
- Bad: 「ここを「線」と仮定した場合…8 手目: ここをつなぐと…」, where the two 「ここ」 are different places.
- Every label drawn must be named in the text, and every label in the text must be drawn.
- Give each label one place.
  When one cell has two roles (for example in two pairs), name the roles separately and do not stack letters on it.
  Cells a step of an assumption decides apart from each other, which only the sentence telling what they become names, get a letter for each group: 「D と E は盤面に示したとおりに決まります」.
  Bad: 「C は盤面に示したとおりに決まります」 with C drawn at two places, which reads as two places of one name.
  One place lying in parts, as the cells a block may spread over on both sides of it, carries its letter once, on the largest part (`whole`).
  When choosing among places to label, avoid cells that already carry one.
  Bad: an arrow cell lettered D as one a block cannot join, and marked `?` as what the hint decides. Name it `?` in both roles.

### Name techniques instead of quoting them

- A hint names the technique and tells how it applies to this board (`guide`).
  The player can open the description by pressing the name.
  Quoting the whole description at every hint makes hints long to read.
- Write the `guide` so that it reads on its own, without the description.
- Set an opened description apart from the hint, so that it does not read as part of it.

### Make descriptions stand on their own

- A technique's description is read on its own, from the list or from a hint.
  It must explain the idea step by step: what to look for, why it holds, and what it decides.
  Bad: an early description of 「どちらかの黒の壁」 that only a reader who already knew it could follow.
- Give each pattern an `example` board. Label it like a hint and explain it in text below it, since a board alone is hard to read.
- Show example boards only in the technique list.
  In a hint, a board unrelated to the one being solved confuses.
- Size an example board so that nothing it needs is cut off. Keep it small otherwise.

## Board

- Mark the board with frames and labels, not colors.
  The board already uses colors for its own states (shaded, decided, trial).
  A hint must not change colors elsewhere while it highlights.
- Frame exactly the cells the text calls by the frame, in several frames where they lie apart.
  Bad: 「枠で囲んだ 2 つの島」 with one rectangle around both, which takes in the islands between them.
- Where a hint compares a shape with the room it would have to lie in, fill the two in colors of their own, used for nothing else, and say which is which.
  Cells counted with the shape that are only one way of several to join it are filled lighter than the shape.
  Frames around both run into each other, while two fills show at a glance that the shape goes nowhere in the room.
- Fills that show where the answer lies are given apart from the reasons (`fills`), and shown with the message only: the guide before it must not give the answer away.
  A place the message alone names goes with them, lettered as the reasons are, as a reason more would change which hint follows the last move.
- A light band along a row or column may lead the eye from a reason to what it rules out, where the rule is "the same in a line", as in sudoku.
  Keep it lighter than the frames, so that it does not read as a place to look at.
- Show what a hint decides lightly before it is applied, keeping the board's own colors.
- Scroll an enlarged board to the places a hint points at.
- Keep the board's size and the position of controls fixed while hints open, advance and close.

## Checking

- `test/hint-texts.test.ts` follows the hints to the end on the samples and on boards on the way through puzzles (`midwayBoards` in `test/hint-views.ts`), and checks every level and step.
  It checks that the labels drawn and named match, that the wording passes the checks that can be told from the text (`wordingProblems`), and that each step of an assumption says what its technique says on the board the step comes to (`untoldSteps`).
  It also checks that the `guide` and `message` of every technique example name exactly the labels drawn, `?` included.
  The `?` must be named because a step of an assumption shows the message alone, and otherwise only adds a plain sentence telling what its letter becomes.
- Turn each reported problem into a test. The puzzle it was found on is usually someone else's work and must not be committed, so build a small board of your own that shows the same, and add it to `midwayBoards` where the hints should be checked whole.
- After changing messages, read the hints of every technique on the samples and on boards from reports.
  Check them against this document.
- `scripts/find-improvements.ts` looks for what goes against this document with no one pointing it out: the analysis suggests where hints decide less than their reasoning, where techniques share one, where a hint is long, and `scripts/check-hints.ts` what can be told of the hints without a reader, such as an assumption going on past a contradiction or a step it does not need. With `--review`, Claude also reads the hints themselves (`scripts/review-hints.ts`) for what a person would see at once. Claude, given this document, judges each on the boards.
  What a reading finds that can be told without a reader becomes a check of `check-hints.ts`, so that it is caught from then on with no reading.
  Run it before and after a change (`--against`) to see that the change takes one away without bringing another.
- When a judgment here changes, change this document first, so that the checks and the fixes after it follow the new one rather than turning back to the old.
