# Hong Kong Old Style - default scoring rules for Tile Coach

Status: spec for the app's default table. Tiles, melds and case fields use `NOTATION.md`.
Every line names its source. Where sources split, the choice and the reason are written down.

## 0. Sources and order of precedence

1. **W** = English Wikipedia, "Hong Kong mahjong scoring rules" (current text) https://en.wikipedia.org/wiki/Hong_Kong_mahjong_scoring_rules
   **W-old** = an older revision of the same article, still served at https://www.wikiwand.com/en/Hong_Kong_mahjong_scoring_rules
2. **L** = npm `hk-mahjong` 3.2.0 (MIT, 2022, written from an older revision of W), read from source code
3. Others, by majority:
   **G** = GGHK / Hong Kong Mahjong Association tournament rulebook (EN and CN PDF, gghk-assets.oss-cn-shanghai.aliyuncs.com/assets/pdf/GGHK-Classical-Hong-Kong-Mahjong-Rulebook-EN.pdf) ·
   **M** = mahjonggame.hk/learn/hk-mahjong (scoring, printable-scoring-sheets, payout-calculator) ·
   **T** = tablemahjong.com/mahjong-rules · **C** = luckycatmahjong.com/hong-kong-mahjong-scoring ·
   **D** = danielchung.design/mahjong · **Z** = Chinese Wikipedia (香港麻雀食糊列表, 香港麻雀常用番種, 門前清, 廣東麻雀籌碼計法) ·
   **ZY** = Cantonese Wikipedia (香港蔴雀食糊牌型) · **K** = mahjong.wikidot.com/rules:hong-kong-old-style-scoring ·
   **S** = Sparrow's Nest HK League Rules Overview (PDF) · **P** = playfacetoface.com/hong-kong-mahjong-rules · **MG** = mcgillmahjong.blogspot.com

How far the evidence goes: the web pages were read through a search tool that returns extracts (24 Dec 2026), not as full pages; phrases in quotation marks come from those extracts and may differ slightly from the page.
L's scoring and hand-type code was read directly. Items marked "choice" are not settled by W and L and are our decision.

## 1. Table settings (defaults)

| Setting | Default | Source | House variants |
|---|---|---|---|
| Minimum to declare a win | 3 faan, counted on the full total INCLUDING flower faan | W ("most games require 3 faan"; its total formula includes flowers); D and Chinese-language pages also count flowers | 0, 1 or 5 faan; some tables leave flowers out of the minimum (AtlMahjong, ExpatBets, Wikipedia's general "Mahjong" article) |
| Cap | 13 faan | W ("absolute limit") | 10 (G; M: most modern tables), 8 |
| Flowers and seasons | in play | task, W | without them nobody scores "No Flowers" (M) |
| Payment | half-spicy, discarder pays all (section 6) | W, Z | full spicy (doubles every faan); discarder pays half |
| Seven Pairs | NOT a winning hand | L has no such hand; W lists it as "played by some variants"; M calls it a house rule | 4 faan (W, C), 3-4 (M) |

## 2. What is a winning hand

- Four sets (chow, pung or kong) and one pair; or **Thirteen Orphans** (one of each 1, 9 and honor, plus a duplicate of any of them; only with no melds). (W, L)
- Nothing else. Seven pairs, seven flowers and eight flowers are not wins in the default.
- A kind the player already holds four of (concealed + own melds) cannot be a winning tile. (NOTATION.md)

## 3. Scoring table

The left column is the exact key to use in `score.items`.

### 3a. Ordinary hand items (they add up with each other: W "points under each criterion are stacked"; G and L agree)

| Item key | Faan | Condition | Source | House variants |
|---|---|---|---|---|
| `Common Hand` | 1 | all four sets are chows; ANY pair; open or concealed | W, L, M | none common |
| `All in Triplets` | 3 | all four sets are pungs or kongs | W, L, M, G | 2 in the older "2-2" system (K) |
| `Mixed One Suit` | 3 | tiles of exactly one suit plus at least one honor | W, L, M, G | 2 in the older "2-2" system (K) |
| `All One Suit` | 7 | tiles of exactly one suit, no honors | W, L, M, G | - |
| `Mixed Orphans` | 1 | added on top of All in Triplets when every tile is a 1, a 9 or an honor | W, L | Z: 4 for both together (same total) |
| `Small Dragons` | 5 | two dragon pungs/kongs + pair of the third. The two dragon pungs are INCLUDED | W, L, M, T, Z, K | 4 in total (MG), 5 + 2 (one web guide) |
| `Great Dragons` | 8 | three dragon pungs/kongs, all three INCLUDED. **Not a limit hand** | W, M, T, C, Z, K; G writes 5 + 3 | limit hand (L), 13 (P) |
| `Small Winds` | 6 | three wind pungs/kongs + pair of the fourth wind. The 3 faan of Mixed One Suit are INCLUDED, so never add that item. Seat Wind, Round Wind and All in Triplets still add (W names these three), and so does Mixed Orphans (choice: general stacking rule). **Not a limit hand** | W (current), T, C, M | 6 + 3 for Mixed One Suit, i.e. at least 9 (W-old, Z); 10 (G, K); limit hand (L, MG) |
| `Red Dragon`, `Green Dragon`, `White Dragon` | 1 each | pung/kong of 7z, 6z, 5z. Not given with Small or Great Dragons | W, L, M | - |
| `Seat Wind` | 1 | pung/kong of the own seat wind | W, L, M, G | - |
| `Round Wind` | 1 | pung/kong of the round wind; same wind for both = both items (2 faan) | W, L, M, G | - |

A pair never earns faan by itself (dragon pair, seat wind pair: 0).

### 3b. Flower items (ordinary readings only)

| Item key | Faan | Condition | Source | House variants |
|---|---|---|---|---|
| `No Flowers` | 1 | flowers in play and the player has none | W, L, M, C | not used at some tables |
| `Own Flower` | 1 | holds 1f/2f/3f/4f matching seat E/S/W/N and not the complete set of four | W, L, C, D | - |
| `Own Season` | 1 | holds 5f/6f/7f/8f matching seat E/S/W/N and not the complete set of four | W, L, C, D | - |
| `All Four Flowers` | 2 | holds 1f2f3f4f; REPLACES Own Flower | W, L, S | 3, or 1 more on top of the own tile |
| `All Four Seasons` | 2 | holds 5f6f7f8f; REPLACES Own Season | W, L, S | same |

Flowers of other seats: 0. Seven flowers (3 faan at once) and eight flowers (13) are custom rules in W: off by default.

### 3c. Winning-condition items (added to ordinary AND to limit hands)

| Item key | Faan | Condition | Source | House variants |
|---|---|---|---|---|
| `Self-Pick` | 1 | the winning tile was drawn | W, L, M | - |
| `Win by Kong` | 2 | drawn as a replacement tile (`afterKong`). REPLACES Self-Pick. W counts the replacement for a flower too | W, L, M | W-old: 1 + 1 for Self-Pick (same total); only after a kong, not after a flower (L) |
| `Win by Double Kong` | 8 | the replacement tile of a kong that was itself made with a replacement tile (`doubleKong`). REPLACES Self-Pick and Win by Kong. An amount to add, not a limit hand | W, C | limit (L); 5 (K); 9 (Wikipedia's general "Mahjong" article) |
| `Robbing the Kong` | 1 | won on the tile another player adds to an open pung (`robKong`); counts as a win from that player, no Self-Pick. All four copies are then known, so the winner holds none of them: the tile always completes a chow or Thirteen Orphans | W, L | - |
| `Last Catch` | 1 | last tile of the wall (then Self-Pick or Win by Kong is added too) or the last discard (`lastTile`) | W and MG (both cases), L, M | only the wall tile |
| `Fully Concealed Hand` | 1 | no chow, pung or open kong melds. **Concealed kongs are allowed. Winning on a discard is allowed** | W ("no open melds exposed ... either self-drawn or claimed from a discard"), L (everything except the last tile self-drawn), C, T, Z 門前清 | a concealed kong spoils it (G, ZY, M's chart; M's printable sheet says the opposite); self-draw required (W mentions it as a variation); not counted at all when flowers are in play (ZY) |

`Robbing the Kong` and `Last Catch` exclude each other (L); if both are flagged count only the first.

### 3d. Limit hands

| Item key | Faan | Condition | Source | House variants |
|---|---|---|---|---|
| `All Honors` | 10 | only winds and dragons | W, G, M, T, C, Z | 13 (P), limit (L) |
| `Self Triplets` (坎坎糊, Kaan-Kaan) | 10 | four concealed pungs or concealed kongs, no open meld, AND the win is self-drawn or the discarded tile completes the PAIR | W, G (10) | 8 (M, D, Z); 13 (T); L wants a self-draw and no kong at all |
| `Orphans` (清么九) | 10 | four pungs/kongs and a pair, all 1s and 9s, no honors | W, M, Z | 13 (T), limit (L) |
| `Nine Gates` | 10 | one suit, no meld of any kind (W: fully concealed; choice: a concealed kong is not allowed either, because the shape needs exactly 13 tiles in the hand), the 14 tiles are 1112345678999 plus one more tile of the suit. Discard or self-draw. The nine-sided wait is NOT required (W: "pure" and "impure" both count) | W, M, G | 13 (T, P); only the nine-sided wait counts; L ignores concealment |
| `Great Winds` | 13 | pungs/kongs of all four winds | W, M, T, Z | 15 (K) |
| `All Kongs` | 13 | four kongs (open or concealed) and a pair | W, M, T | 18 (K) |
| `Thirteen Orphans` | 13 | see section 2; single or 13-sided wait, discard or self-draw | W, M, Z, K | 10 where the cap is 10 |
| `Heavenly Hand` | 13 | East wins with the opening hand (`heavenly`) | W, M, Z | 10 (K) |
| `Earthly Hand` | 13 | another player wins on East's first discard (`earthly`) | W, M, L | a non-dealer's self-draw in the first round (Z, K) |

**May anything be added to a limit hand?** Yes, but only section 3c (W: total = min(13, hand + winning condition) for a limit hand; no winds, no dragons, no flowers, no other hand items).
- `Fully Concealed Hand` is NOT added to Self Triplets, Nine Gates and Thirteen Orphans, which are concealed by definition (W). It is added to a concealed All Honors, Orphans, Great Winds or All Kongs.
- Heavenly Hand and Earthly Hand are flat: 13, nothing added or listed. (choice; the cap makes it irrelevant)
- When several limit hands fit, only one counts (W).

## 4. Readings: how a hand with several values is counted

- An **ordinary reading** = one way to split the tiles into sets, with all items of 3a, 3b and 3c that fit.
- A **limit reading** = one limit hand of 3d plus the allowed items of 3c.
- The hand scores its best reading. A limit hand is therefore a floor, never a penalty: 111222333444m55m concealed and self-drawn is
  All One Suit 7 + All in Triplets 3 + Fully Concealed 1 + Self-Pick 1 = 12 or more, not Self Triplets 10 + 1.
  **Choice.** W says the best of several limit hands counts, and is silent on a hand worth more without the limit name. Taken literally ("the faan from the other criteria are not counted") such a hand would get less than the same hand with open melds, so we take the higher count. It also stays closer to tables that let such hands grow (Z adds dragon and wind pungs to All Honors; D and M make 坎坎糊 an 8-faan item, not a limit). Only rare hands are affected: All Honors, Self Triplets and Nine Gates with many extras (test cases hk-059, 064, 065, 089).

## 5. Algorithm

Input: concealed tiles, melds, winning tile, `by`, `extras`, seat, round, flowers, cap (default 13).

1. `T` = concealed tiles + winning tile; `n` = 4 - number of melds. Stop with "no win" if the player already held four of the winning tile.
2. `splits` = every way to divide `T` into `n` sets (chow or pung) and one pair. A concealed four-of-a-kind that was not declared is never a kong.
3. `cond` = {}. If `by` = self: `doubleKong` -> Win by Double Kong 8, else `afterKong` -> Win by Kong 2, else Self-Pick 1. If `by` = discard and `robKong` -> Robbing the Kong 1. If `lastTile` and not `robKong` -> Last Catch 1.
4. `closed` = there is no chow, pung or open kong meld.
5. `heavenly` -> limit reading {Heavenly Hand: 13}; `earthly` -> {Earthly Hand: 13}.
6. No melds and `T` is Thirteen Orphans -> limit reading {Thirteen Orphans: 13} + cond.
7. No melds at all, `T` in one suit with at least 3,1,1,1,1,1,1,1,3 of the numbers 1-9 -> limit reading {Nine Gates: 10} + cond.
8. For every split (declared melds + split sets = the four sets):
   a. limit readings, each + cond, and + Fully Concealed Hand 1 if `closed` except for Self Triplets:
      All Honors 10; Self Triplets 10 (`closed`, no chow, and `by` = self or pair = winning tile); Orphans 10; Great Winds 13; All Kongs 13.
   b. ordinary reading: all items of 3a that fit + flower items + cond + Fully Concealed Hand 1 if `closed`.
9. If there is no reading, the tile does not win.
10. `total` = sum of the items; `faan` = min(total, cap).
    Pick the reading with the highest `faan`; if equal, a limit reading before an ordinary one; if equal, the higher `total`; if equal, the first in the order of table 3d.
11. The win may be declared when `total` >= minimum (3).

`score` = {"faan": faan, "items": items of the picked reading}. A hand with no item at all ("chicken hand") is {"faan": 0, "items": {}}.

Checks on item names: Mixed One Suit and All One Suit exclude each other; an all-honor hand has neither; Small Winds never comes with Mixed One Suit; dragon pung items never come with Small or Great Dragons.

## 6. Payment (half-spicy 半辣上, discarder pays all 全銃)

| Faan | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Discarder pays | 1 | 2 | 4 | 8 | 16 | 24 | 32 | 48 | 64 | 96 | 128 | 192 | 256 | 384 |
| Self-draw: each of the three pays | 0.5 | 1 | 2 | 4 | 8 | 12 | 16 | 24 | 32 | 48 | 64 | 96 | 128 | 192 |

- Source: W half-spicy table 0-13 (doubles each faan up to 4, then every second faan; an odd faan above 4 is 1.5 times the one before) and Z (3 faan 8 ... 10 faan 128, 11-13 faan 192, 256, 384; self-draw each half). W: on a self-draw all three pay and the winner gets 1.5 times the table amount, so each pays half of it (3 faan: 12 in all, 4 each).
- M prints the same scale times four (3 faan: 32 / 16 each). Only the unit differs.
- 0 to 2 faan matter only when the minimum is lowered. 0 faan self-drawn cannot exist (Self-Pick is already 1), so the 0.5 never has to be paid.
- The robbed player pays as the discarder. The dealer pays and receives like everyone else (M). Liability rules (包) are not modelled.
- Full spicy variant: 2^faan (W).

## 7. Distance and waits

Defined in `NOTATION.md`: distance 0 = ready. Only the hands of section 2 count as complete (four sets + pair, Thirteen Orphans), so six pairs plus a single tile is NOT ready by default. A wait is listed even if the win would be under 3 faan.

## 8. Options worth a switch in the app

Cap 8/10/13 · minimum 1/3 · concealed kong keeps or spoils Fully Concealed (the most evenly split point: W, L, C, T, Z keep; G, ZY and M's chart spoil) · Seven Pairs on/off · flowers in play on/off · Small Winds 6 (default) or 9+/10.
