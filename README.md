# Tile Coach

A mahjong coach for Meta Ray-Ban Display glasses. The camera reads your tiles and everything face up on the table,
and the app shows the best discard in your eye. Hong Kong, Riichi and American rules, plus practice against three
computer players.

## Using it

| On the glasses | Does |
| --- | --- |
| Swipe | Moves the glow, or changes a setting |
| Pinch | Picks what glows |
| Back | Returns to the previous screen |

1. **Set up.** Rules, your seat, the round wind. Your choices are remembered. Pinch to start; that also turns on the
   camera.
2. **Look at your tiles.** They appear as they are read. Once a full hand has been read steadily, play begins by
   itself. East starts with 14 tiles, everybody else with 13, so set your seat first.
3. **Play.** Nothing to press. Draw a tile and the best discard is lifted and gold. Throw it, and the app follows.
   When someone throws a tile you can use, it says "Take it" or "Pass", and why. Look over the table now and then:
   everything face up counts as seen, so the numbers left stay right.
4. **If it reads something wrong,** choose *Fix* and pinch the right tile. It remembers what that tile of your set
   looks like. *By hand* opens the tile pad, *Say it* takes dictation, *Undo* goes back up to 40 steps.
5. **Stop camera** is always there. Leaving the table screen also turns the camera off. The camera mark in the corner
   is crossed out whenever it is off.

For American rules, add the hands from your own card under *My card*, for example `FF 111a 4444a 77b DDDa`. Groups
with the same letter are in the same suit. The official card is not included.

Tell the others at the table that your glasses are reading along. No picture is stored or sent: reading happens on
the device.

## How well it sees

Measured on 16 whole hands filmed at a computer-drawn table from the wearer's chair, in all three rule sets, with daylight,
lamps and dim light, and with nothing pressed after the start:

| | |
| --- | --- |
| Starting hand read right | 16 of 16 |
| The wearer's draws, throws and claims followed | 268 of 273 |
| The wearer's hand known correctly | 98.8 % of the time |
| Throws of the others logged | 372 of 400, 358 of them with the right player |
| Throws logged that never happened | 10 |

At one picture a second instead of two, as on slow glasses, it follows 92 % of the wearer's moves and 90 % of the others' throws.
The tile finder has practised on most of the tile designs in these films, so a set it has never met can do worse.

On real photos from the web that no training ever saw, it finds about 94 of 100 readable tiles and names about 94 of 100
of those right; when it is sure, which is five times in six, it is wrong once in 120. It has **not** been tried at a real table
through the glasses yet.

It sees best what you see best: your whole row in the picture, tiles facing you, ordinary room light. It is weak on tiles seen
from the side, on small tiles in dim light (three strokes look like two), on old Bakelite sets, and on patterned tablecloths.

## The camera on the glasses

Meta only lets web apps use the camera in **verified Developer Mode**, on glasses software v131 or later:

1. Register in the [Wearables Developer Center](https://wearables.developer.meta.com/) and create an organization.
2. Complete identity verification there (photo ID and a selfie).
3. Under *Team → Members*, choose *Connect* on your own row and enter the personal Meta account you use in the Meta
   AI app. Open the link while signed in to that account and accept.
4. In the Meta AI app: *Settings → App Info*, tap *App version* five times, then turn on Developer Mode.

Steps change now and then; the current ones are in Meta's
[verification guide](https://wearables.developer.meta.com/docs/develop/verification/). Without the camera the app
still works fully by hand and by voice.

## Running and testing

```sh
npm ci
npm run build
npm run preview -- --host 127.0.0.1 --port 4173   # open it at 600 x 600; arrow keys, Enter, browser Back
npm test                                          # rules, coach, practice, known hands
npm run test:play                                 # full hands in a real browser (preview must be running)
npm run test:speed                                # time to a suggestion, at normal speed and 12x slower
npm run test:camera                               # what happens when the camera or the reader lets the wearer down
npm run try-page                                  # the app inside a page with swipe and pinch buttons, and a photo check
```

The browser tests use Playwright. Set `WEARABLES_BROWSER_EXECUTABLE` to use a Chromium you already have.

`tools/vision` holds everything behind the reader: how the two small networks were trained, how whole hands are filmed at a
computer-drawn table (`film`), and the judge that compares what the app understood with what happened. `design/camera.md`
explains how the parts work together.

## Putting it on GitHub Pages

`docs/` holds the finished app. After changing the code, refresh it with `npm run pages`.

1. Put this folder in a **public** repository named `tile-coach`. Free accounts can only publish public ones.
2. In that repository: **Settings → Pages → Build and deployment → Deploy from a branch**, then branch `main`,
   folder `/docs`, **Save**.
3. After a minute or two the app is at `https://<your-user-name>.github.io/tile-coach/`.

## Adding it to the glasses

In the Meta AI app on your phone: **Devices → Display Glasses settings → App connections → Web apps →
Add a web app**. Enter the name *Tile Coach* and the address from step 3.

## Credits

The Chinese characters on the tiles are outlines from Noto Sans TC (SIL Open Font License 1.1).
The controls are from the Meta Wearables UI Toolkit.
