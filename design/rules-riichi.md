# Riichi rules for Tile Coach

Spec for the riichi engine: ready check, waits, distance, score. Tile and case format: `NOTATION.md`.
Names in `code` are the exact yaku keys used in the test data.
"Closed" hand = no chow, pung or open kong (a concealed kong keeps the hand closed). "Set" = run, triplet or kong.

## 1. Rule choices

Letters in the last column refer to section 13.

| # | Point | Tile Coach | Same as | Different at | Source |
|---|---|---|---|---|---|
| 1 | All simples with an open hand | counts, 1 han | Tenhou standard, EMA since 2016 | some house rules | T2 E16 K |
| 2 | Red fives | 1 han for each tile entered as `0m 0s 0p`, at most one per suit; a plain 5 is never red | Tenhou | EMA, WRC: none (then just never enter a 0) | T2 E16 W22 K |
| 3 | 4 han 30 fu and 3 han 60 fu | stay 7700 / 11600 (kiriage mangan OFF) | Tenhou, most online clients | WRC 2022 and the EMA 2025 rulebook round up to mangan | T2 RS W22 E25 K |
| 4 | Pair that is seat AND round wind | 4 fu | Tenhou, Mahjong Soul, EMA 2016 | 2 fu: EMA 2025, WRC, M.League | T1 RC E16 E25 K |
| 5 | Self-drawn pinfu | 20 fu, both yaku count | Tenhou | | T1 K |
| 6 | Open hand with no extra fu, win on a discard | 30 fu | usual rule | 20 fu in a few local rules | RF L K |
| 7 | Seven pairs | 2 han, always 25 fu, seven DIFFERENT pairs | Tenhou (25 fu, no self-draw fu) | | T1 L K |
| 8 | 13 or more han without a yakuman | counted yakuman = one yakuman | Tenhou, WRC 2025 | EMA 2016: sanbaiman | T1 RW E16 K |
| 9 | Several yakuman in one hand | add up | Tenhou, WRC | EMA 2016: one only | T1 W22 E16 K |
| 10 | Double yakuman: `kokushi 13-wait`, `suuankou tanki`, `chuuren 9-wait`, `daisuushii` | count 2 | default of the reference library, Mahjong Soul | single on Tenhou, EMA and WRC | L K M T1 E16 W22 |
| 11 | Renhou (win on a discard in the first go-around) | not used | Tenhou, Mahjong Soul | | RR |
| 12 | All green | needs no green dragon | Tenhou | | T1 K |
| 13 | Thirteen orphans on another player's concealed kong | not allowed | Tenhou | some rules allow it | T1 |
| 14 | Self-draw after a kong | gets the 2 self-draw fu | Tenhou | a few variants | T1 RF |
| 15 | Waiting only for a tile whose four copies are in the own hand and melds | NOT ready | EMA 2026 | Tenhou: only if all four are in the concealed part | RE RK |

Points 1-10 are also exactly the default rule set of majiang-core (K). Point 10 is the one a Tenhou, EMA or WRC table
will notice: there those four hands pay a single yakuman.

Not part of the score: honba, riichi sticks, draws (including nagashi mangan), liability payments, open riichi, local yaku.

## 2. Complete, ready, waits, distance

- Complete hand: four sets and a pair (own melds are sets), or seven different pairs, or thirteen orphans (1 and 9 of
  each suit and all seven honors, one of them twice). The last two need a hand without any meld; a concealed kong is a meld.
- `held(k)` = copies of kind k in the concealed tiles plus the own melds. A red five is a five.
- Waits = every kind k with `held(k) < 4` that completes the hand. Order m, s, p, z, written tile by tile: `"3m6m"`.
  Kinds that would give no yaku are listed too.
- Ready = at least one wait. Distance 0.
- Distance = (fewest tiles missing from any complete hand) - 1. That complete hand may use at most
  4 - (copies in own melds) of each kind in its concealed part. The largest possible value is 6.

Computing the distance exactly:
1. Per suit: `cost[sets 0-4][pair 0-1]` = fewest missing tiles. Walk the ranks 1 to 9; at each rank choose 0-2 new runs
   (three equal runs equal three triplets), 0-1 triplet, 0-1 pair; tiles used at the rank = runs still passing through +
   new choices; reject if above the cap; add `max(0, used - have)`. Honors: triplets and pairs only.
2. Combine the four suit tables for (4 - melds) sets and one pair. Subtract 1.
3. No meld: also seven pairs = `13 - min(7, kinds) - min(7, pairs)` and thirteen orphans =
   `13 - orphan kinds held - (1 if one of them is held twice)`. Take the minimum. (`pairs` = kinds held at least twice.)

Usual shanten code ignores own melds and calls these hands ready; here they are one away:
ri-180 (`5z` behind `pung:555z`), ri-181, ri-182 (wait locked in the own kong), ri-183 (`1122m` behind two 123m runs).
Regrouping matters too: `7777s8899s 123m 55p` does not wait for a fifth 7 but for 5p (ri-094).

## 3. Reading a finished hand

1. Split concealed tiles + winning tile into sets and a pair in every possible way. Declared melds stay as they are.
   Four equal concealed tiles are a kong only when declared.
2. In each split the winning tile can belong to any concealed run, triplet or pair that contains it. Try each; this is the
   "finished group". Never put it into a declared meld.
3. A triplet finished by a DISCARD counts as open (fu, `sanankou`, `suuankou`). Every other triplet made of concealed
   tiles is concealed, also in an open hand. Example: 444 78999 p + 9 on a discard: 789 is the finished run, 999 stays
   concealed (ri-054).
4. Score every combination and keep the highest payment. On equal payment: a real yakuman before a counted one, then more
   han, then more fu (ri-085, ri-113). With this order the result was unique in all 30,256 random wins checked.
5. No yaku in any combination: the win may not be declared. `score` is `null` (ri-146 to ri-149). Dora are no yaku.

## 4. Yaku

| Key | Closed | Open | Condition |
|---|---|---|---|
| `riichi` | 1 | - | declared with a closed ready hand |
| `double riichi` | 2 | - | riichi on the own first turn before any call; replaces `riichi` |
| `ippatsu` | 1 | - | win within one go-around after riichi, no call or kong in between |
| `menzen tsumo` | 1 | - | closed hand, self-drawn win |
| `pinfu` | 1 | - | four runs; pair is no dragon, seat or round wind; the winning tile finishes a run at an open end (not 12+3, 89+7 or a middle tile) |
| `tanyao` | 1 | 1 | only 2 to 8 |
| `iipeikou` | 1 | - | one run twice in the same suit; not with `ryanpeikou` |
| `yakuhai white`, `yakuhai green`, `yakuhai red` | 1 each | 1 each | triplet or kong of that dragon |
| `yakuhai seat wind`, `yakuhai round wind` | 1 each | 1 each | triplet or kong of that wind; both if it is both |
| `haitei` / `houtei` | 1 | 1 | self-drawn win on the last wall tile / win on the last discard |
| `rinshan` | 1 | 1 | self-drawn win on the replacement tile after the own kong |
| `chankan` | 1 | 1 | win on the tile another player adds to an open triplet |
| `chiitoitsu` | 2 | - | seven different pairs |
| `sanshoku doujun` | 2 | 1 | same run in all three suits |
| `ittsu` | 2 | 1 | 123, 456 and 789 of one suit |
| `chanta` | 2 | 1 | every set and the pair holds a terminal or honor; at least one run and one honor |
| `toitoi` | 2 | 2 | four triplets or kongs |
| `sanankou` | 2 | 2 | exactly three concealed triplets or concealed kongs |
| `sankantsu` | 2 | 2 | exactly three kongs, open or concealed |
| `sanshoku doukou` | 2 | 2 | triplet or kong of the same number in all three suits |
| `shousangen` | 2 | 2 | two dragon triplets or kongs and a pair of the third; the two `yakuhai` count as well |
| `honroutou` | 2 | 2 | only terminals and honors, both present; also as seven pairs |
| `ryanpeikou` | 3 | - | two pairs of identical runs (four identical runs count); never with `iipeikou` or `chiitoitsu` |
| `junchan` | 3 | 2 | every set and the pair holds a terminal, no honors, at least one run |
| `honitsu` | 3 | 2 | one suit and at least one honor |
| `chinitsu` | 6 | 5 | one suit only |

Everything else combines freely. Seven pairs allow only the tile yaku (`tanyao`, `honitsu`, `chinitsu`, `honroutou`)
and the situation yaku. Sources: RM L K.

## 5. Yakuman

A yakuman replaces all ordinary yaku and all dora. Several add up. Shown han = 13 per unit.

| Key | Units | Open | Condition |
|---|---|---|---|
| `kokushi` | 1 | no | thirteen orphans, won on the missing kind |
| `kokushi 13-wait` | 2 | no | all thirteen kinds held before the win (the winning tile makes the pair) |
| `suuankou` | 1 | no | four concealed triplets or concealed kongs, winning tile finishes a triplet: possible only self-drawn |
| `suuankou tanki` | 2 | no | the same, winning tile makes the pair; also on a discard |
| `daisangen` | 1 | yes | triplets or kongs of all three dragons |
| `shousuushii` | 1 | yes | three wind triplets or kongs and a pair of the fourth |
| `daisuushii` | 2 | yes | four wind triplets or kongs |
| `tsuuiisou` | 1 | yes | only honors; also as seven pairs |
| `ryuuiisou` | 1 | yes | only 2 3 4 6 8 bamboo and green dragon |
| `chinroutou` | 1 | yes | only terminals |
| `chuuren` | 1 | no | 1112345678999 of one suit plus one more tile of it; no kong of any kind |
| `chuuren 9-wait` | 2 | no | the 13 tiles before the win are exactly 1112345678999 |
| `suukantsu` | 1 | yes | four kongs, open or concealed |
| `tenhou` | 1 | no | dealer wins with the dealt 14 tiles |
| `chiihou` | 1 | no | non-dealer wins on the own first draw, no call or kong by anyone before |

## 6. Situations (`win.extras`)

| Flag | Gives | Only valid |
|---|---|---|
| `riichi`, `doubleRiichi` | `riichi`, `double riichi` (if both are set, only the double) | closed hand |
| `ippatsu` | `ippatsu` | with riichi; not with `afterKong` (any kong ends ippatsu); fine with `robKong` |
| `lastTile` | `haitei` (by self) or `houtei` (by discard) | not with `afterKong` or `robKong` |
| `afterKong` | `rinshan` | by self, at least one own kong |
| `robKong` | `chankan` | by discard |
| `heavenly`, `earthly` | `tenhou`, `chiihou` | by self, no meld; seat E / not seat E |

The oracle reports invalid mixes as errors. Sources: T1 (ippatsu, rinshan, haitei, chankan), RY, L.

## 7. Fu

| Part | Fu |
|---|---|
| Win | 20 |
| Closed hand won on a discard | +10 |
| Triplet of 2-8: open / concealed | 2 / 4 |
| Triplet of terminals or honors: open / concealed | 4 / 8 |
| Kong of 2-8: open / concealed | 8 / 16 |
| Kong of terminals or honors: open / concealed | 16 / 32 |
| Pair of dragons; pair of the seat wind; pair of the round wind | 2 each (so 4 if it is both winds) |
| Winning tile is the middle of a run, finishes 12+3 or 89+7, or makes the pair | 2 |
| Self-drawn win, unless the hand is pinfu | 2 |

- Pinfu check: closed, and nothing beyond 20 (+10 on a discard) has been added. Self-drawn 20 fu, on a discard 30 fu.
- Round up to the next 10. An open hand that stays at 20 on a discard counts 30.
- Seven pairs: exactly 25, never rounded, no self-draw fu. Thirteen orphans: reported as 0.
- For a yakuman fu has no effect on the payment; the test data hold the value of the rules above.
- Sources: T1 (4-fu pair, 20-fu self-drawn pinfu, 25-fu pairs, fu after a kong), E16, RF, L, K.

## 8. Dora

- The indicator shows the tile BEFORE the dora: 1-2-...-9-1 in a suit; east, south, west, north, east;
  white, green, red, white. A red five as indicator is a five (dora 6).
- 1 han per copy per indicator, in concealed tiles, melds (all four tiles of a kong) and the winning tile. Two equal
  indicators count double. Key `dora`.
- Red fives: 1 han each on top. Key `aka dora`. Indicators under the wall: key `ura dora`, only after riichi or double riichi.
- Only added when the hand has a yaku; never added to a yakuman. Leave out keys worth 0. Sources: L, K.

## 9. Payment

`base = fu x 2^(2 + han)`. From 5 han, or when base is above 2000, fixed values apply:

| Han | Name | Base |
|---|---|---|
| 5, or 3-4 with base above 2000 | mangan | 2000 |
| 6-7 | haneman | 3000 |
| 8-10 | baiman | 4000 |
| 11-12 | sanbaiman | 6000 |
| 13+ without a yakuman | counted yakuman | 8000 |
| yakuman | yakuman | 8000 per unit |

Each single payment is rounded up to the next 100:

| | Winner is not the dealer | Winner is the dealer (seat E) |
|---|---|---|
| On a discard, the discarder pays | base x 4 | base x 6 |
| Self-drawn | each non-dealer base x 1, dealer base x 2 | everyone base x 2 |

Check table. Each cell: win on a discard as non-dealer / as dealer ; self-drawn as non-dealer (each other pays/dealer pays),
as dealer (all pay).

| Fu | 1 han | 2 han | 3 han | 4 han |
|---|---|---|---|---|
| 20 | - | self 400/700, 700 all | self 700/1300, 1300 all | self 1300/2600, 2600 all |
| 25 | - | 1600 / 2400 | 3200 / 4800 ; 800/1600, 1600 all | 6400 / 9600 ; 1600/3200, 3200 all |
| 30 | 1000 / 1500 ; 300/500, 500 all | 2000 / 2900 ; 500/1000, 1000 all | 3900 / 5800 ; 1000/2000, 2000 all | 7700 / 11600 ; 2000/3900, 3900 all |
| 40 | 1300 / 2000 ; 400/700, 700 all | 2600 / 3900 ; 700/1300, 1300 all | 5200 / 7700 ; 1300/2600, 2600 all | mangan |
| 50 | 1600 / 2400 ; 400/800, 800 all | 3200 / 4800 ; 800/1600, 1600 all | 6400 / 9600 ; 1600/3200, 3200 all | mangan |
| 60 | 2000 / 2900 ; 500/1000, 1000 all | 3900 / 5800 ; 1000/2000, 2000 all | 7700 / 11600 ; 2000/3900, 3900 all | mangan |
| 70 | 2300 / 3400 ; 600/1200, 1200 all | 4500 / 6800 ; 1200/2300, 2300 all | mangan | mangan |
| 80 | 2600 / 3900 ; 700/1300, 1300 all | 5200 / 7700 ; 1300/2600, 2600 all | mangan | mangan |
| 90 | 2900 / 4400 ; 800/1500, 1500 all | 5800 / 8700 ; 1500/2900, 2900 all | mangan | mangan |
| 100 | 3200 / 4800 ; 800/1600, 1600 all | 6400 / 9600 ; 1600/3200, 3200 all | mangan | mangan |
| 110 | 3600 / 5300 ; 900/1800, 1800 all | 7100 / 10600 ; 1800/3600, 3600 all | mangan | mangan |

Mangan 8000 / 12000 ; 2000/4000, 4000 all. Haneman x1.5, baiman x2, sanbaiman x3, yakuman x4. Sources: WP, L, K.

## 10. Score object

- `han` is the real total: 28 han stays 28 (ri-120). For yakuman 13 per unit.
- `yakuman` = number of units from the table in section 5. A counted yakuman has `yakuman: 0` and `han` of 13 or more.
- `pay`: `{"ron": n}`, `{"tsumo": [non-dealer pays, dealer pays]}`, or `{"tsumo": [each]}` when the winner is the dealer.
- `win` present and `score: null` = complete hand without a yaku.

## 11. Furiten (for "Take it" and the wait display)

A furiten player may not win on ANY discard (nor on a robbed kong), but may always win self-drawn.
- Discard furiten: one of the current waits, even one without a yaku, is among the own discards (also if someone called it).
  Ends when the waits change so that none of them was discarded.
- Temporary furiten: a winning tile went by without being claimed. Ends at the own next draw or call (E16; a wiki summary
  of the newer EMA rules lets only a draw end it).
- After riichi: a winning tile that went by makes it last until the end of the hand.

Sources: E16, RU, RE. Riichi itself: closed ready hand; online rules also want four or more tiles left in the wall (RY).

## 12. Worked examples (ids in `riichi-hands.json`; most cases carry their derivation in `source`)

- ri-002: `123456m2278s123p` + 6s self-drawn. Pinfu + self-draw, 2 han 20 fu. 20 x 16 = 320: 400 each, dealer 640 -> 700.
- ri-017: dealer, `999m34567s234p11z` + 8s, riichi, east round. 20 + 10 + 8 (999m) + 4 (east pair) = 42 -> 50. 50 x 8 x 6 = 2400.
- ri-019: `33555s567p77z`, `ckong:4444s` + 3s, riichi. 30 + 16 + 4 (555s) + 2 (333s, discard) + 2 (77z) = 54 -> 60. 1920 -> 2000.
- ri-082 / ri-083: `22233344m55s678p` + 4m. On a discard three runs win (3 han 30 fu, 3900); self-drawn three
  concealed triplets win (4 han 40 fu, mangan).
- ri-078 / ri-079: `99m77z` behind 111m 555z 666z. 9m is a 10-han baiman, 7z is `daisangen`.
- ri-088: `345s2345678999p` waits for six tiles; only 1p makes the straight.

## 13. Sources and checks

Read and run directly:
- L: PyPI `mahjong` 2.3.0 (MIT), code and tests: github.com/MahjongRepository/mahjong
- K: npm `@kobalab/majiang-core` 1.4.1 (MIT), `lib/rule.js` and `lib/hule.js`: github.com/kobalab/majiang-core

Read through search extracts on 2026-12-24; the pages themselves could not be opened from here:
- T1: Tenhou manual, https://tenhou.net/man/
- T2: Tenhou standard rules as summarised (second-hand) at https://riichi.neocities.org/topic-31-ruleset-awareness.html
- E16: EMA riichi rules 2016, copy at https://mahjong-mil.org/wp-content/uploads/2024/08/riichirules2016.pdf
- E25: Riichi Rulebook 2025 v1.1, https://mahjong.dk/hubfs/Mahjong%20documents/Riichi/Riichi_Rulebook_2025_v1.1.pdf
- W22: WRC rules 2022, https://static1.squarespace.com/static/634a7884c297a25f06589b79/t/636136c78306ca6579c03fd0/1667315409318/WRC_Rules_2022_20220708_site.pdf
- M: Mahjong Soul yakuman list, https://game8.jp/jantama/657304
- WP: https://en.wikipedia.org/wiki/Japanese_mahjong_scoring_rules
- riichi.wiki: RC /Comparison_of_popular_rulesets, RS /Scoring, RF /Fu, RW /World_Riichi_Championship_rules,
  RE /EMA_Riichi_Competition_Rules, RK /Karaten, RR /Renhou, RM /Menzenchin, RU /Furiten,
  RY /Yaku_compatibility, /Chankan and /Ippatsu

Not settled by the sources: whether current EMA rules round 4 han 30 fu up (E25 says yes, one wiki page says no). It does
not matter here because the choice is OFF.

How the numbers were checked:
- All values of the 184 known hands were typed by hand and then compared with L. That exposed four slips in the hand
  derivations (corrected) and none in L. 86 of the hands repeat a published test of L with its published value.
- L, K and a third scorer written only from this text agree on these hands and on 49,000 random cases, 30,256 of them
  finished hands: same waits, yaku, han, fu and payment.
- Distances: two separate algorithms agree on all of these cases, and on 734 hands every possible single replacement was
  tried and confirms the definition.

Test data and tool:
- `riichi-hands.json`: 145 scored wins, 4 complete hands without a yaku, 35 hands that are not ready (distance 1 to 6).
- `riichi-random.jsonl`: 3000 random cases (seed 20261224), one per line. 56 of them are wins without a yaku (`score: null`).
- `python3 riichi_oracle.py < cases.jsonl` evaluates any cases; `--random N --seed S` makes new ones; `--check FILE` compares.
