"""Films a script. The folder holds script.json, written by script.ts.

  python film.py <folder>             truth.json with everything that is face up in every picture, two pictures a second
  python film.py <folder> --draw 8    draws every 8th picture as <folder>/pictures/00000.jpg ..., unless it is there already;
                                      8, then 4, 2 and 1 makes a film that can be used early and gets better with time
  python film.py <folder> --video 10  camera.mjpeg for Chromium's fake camera (tests/e2e/camera-film.mjs): 10 pictures a second,
                                      each three times, because Chromium plays such a file at 30 a second whatever is in it, and
                                      over and over again. It must be upright: from a sideways film a page that asks for
                                      720 x 1280 gets a square. --video 2 makes one in no time from the pictures that are drawn.
--size 480x640 films for a smaller camera, --start and --stop (seconds) only a part, --passes sets the care taken with light.
"""
import argparse, hashlib, json, math, os, sys, time
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import shapes as S
from paint import ROOT, Stage, cv2
from world import Hand, World, turn

PICTURE = (720, 1280)
FLOWER, JOKER, WHITE = 34, 35, 33
SKINS = [(236, 196, 170), (222, 172, 140), (196, 140, 104), (150, 100, 72), (104, 68, 48), (232, 188, 156), (214, 160, 124)]
CLOTHS = [(28, 34, 52), (32, 32, 36), (120, 30, 40), (220, 216, 208), (70, 96, 130), (150, 150, 154), (52, 84, 60), (196, 120, 130), (90, 66, 48), (210, 190, 150), (60, 60, 110), (232, 232, 234)]
BACKS = [(28, 112, 66), (18, 82, 50), (66, 150, 88), (30, 72, 158), (62, 120, 196), (214, 158, 40), (150, 30, 40), (206, 96, 60), (120, 70, 150), (36, 36, 42), (170, 122, 74), (214, 140, 150)]
FACES = [(250, 247, 239), (253, 252, 249), (246, 239, 220), (240, 230, 202), (249, 245, 234)]
WOODS = [(150, 98, 58), (108, 66, 40), (188, 148, 100), (78, 48, 32), (202, 178, 142), (60, 40, 30)]
# lamp colour and strength at one metre, how high it hangs, its size, light from the room and its colour, share that comes from one side, shutter, noise, haste of the light meter
LIGHTS = {
    'day': dict(lamp=(1., .95, .86), power=.25, high=(1500, 1900), size=150, room=1.25, tint=(.92, .98, 1.08), side=.75, shutter=1 / 110, noise=.5),
    'evening': dict(lamp=(1., .80, .54), power=1.5, high=(1150, 1600), size=110, room=.42, tint=(1.06, .95, .80), side=.25, shutter=1 / 45, noise=1.),
    'lamp': dict(lamp=(1., .84, .62), power=1.7, high=(650, 900), size=130, room=.20, tint=(1.05, .95, .82), side=.2, shutter=1 / 50, noise=1.),
    'office': dict(lamp=(.97, 1., .97), power=.95, high=(1500, 2000), size=330, room=.62, tint=(.96, 1., 1.), side=.3, shutter=1 / 80, noise=.65),
    'dim': dict(lamp=(1., .74, .46), power=1.1, high=(1300, 1800), size=90, room=.30, tint=(1.1, .92, .74), side=.35, shutter=1 / 28, noise=1.9),
}


# Sensor noise is cut from one large sheet, stronger in red and blue.
GRAIN = np.random.default_rng(0).standard_normal((1900, 1200, 3), np.float32) * np.array([1.25, .9, 1.4], np.float32)


def jitter(rng, c, a=10):
    return tuple(np.clip(np.array(c, float) + rng.integers(-a, a + 1, 3), 0, 255))


# --- pictures on things ------------------------------------------------------------------------------------------------
def cloud(rng, n, cell):
    """Soft noise that fits together at the edges."""
    k = max(2, int(n / cell)); z = rng.normal(0, 1, (k, k)).astype(np.float32)
    big = cv2.resize(np.tile(z, (3, 3)), (3 * n, 3 * n), interpolation=cv2.INTER_CUBIC)
    return big[n:2 * n, n:2 * n]


def fabric(rng, colour, kind, n=512):
    t = np.ones((n, n, 3), np.float32) * np.array(colour, np.float32)
    y, x = np.mgrid[0:n, 0:n]
    if kind == 'felt':
        t *= (1 + .035 * cloud(rng, n, 2.2) + .035 * cloud(rng, n, 5) + .03 * cloud(rng, n, 90) + rng.normal(0, .05, (n, n)))[..., None]
    elif kind == 'wood':
        g = cv2.resize(rng.normal(0, 1, (n // 3, 5)).astype(np.float32), (n, n), interpolation=cv2.INTER_CUBIC) + np.sin(cloud(rng, n, n / 3) * 5 + y * .12)
        t *= (1 + .09 * g + .02 * rng.normal(0, 1, (n, n)))[..., None]
        t[y % (n // 3) < 2] *= .6
    elif kind == 'weave':
        t *= (1 + .10 * np.sin(x * 2 * math.pi / 4) * np.sin(y * 2 * math.pi / 4) + .04 * cloud(rng, n, 40) + rng.normal(0, .04, (n, n)))[..., None]
    elif kind == 'vinyl':
        t *= (1 + .02 * cloud(rng, n, 3) + .015 * cloud(rng, n, 120))[..., None]
    elif kind in ('stripe', 'check', 'dots'):
        two = np.array(jitter(rng, CLOTHS[rng.integers(len(CLOTHS))]), np.float32); p = int(rng.choice([32, 64, 128])); a = (x % p) < p * rng.uniform(.2, .5)
        if kind == 'check': t = np.where((a ^ ((y % p) < p / 2))[..., None], two, t)
        elif kind == 'dots': t = np.where((((x % p) - p / 2) ** 2 + ((y % p) - p / 2) ** 2 < (p * .22) ** 2)[..., None], two, t)
        else: t = np.where(a[..., None], two, t)
        t = t * (1 + .03 * rng.normal(0, 1, (n, n)))[..., None]
    elif kind == 'print':
        for _ in range(int(rng.integers(30, 90))):
            c = tuple(float(v) for v in jitter(rng, CLOTHS[rng.integers(len(CLOTHS))])); p = tuple(int(v) for v in rng.integers(0, n, 2)); r = int(rng.integers(8, 46))
            for k in range(5):
                q = (int(p[0] + math.cos(k * 1.257) * r * .6), int(p[1] + math.sin(k * 1.257) * r * .6)); cv2.circle(t, q, r // 2, c, -1, cv2.LINE_AA)
    return np.clip(t, 0, 255).astype(np.uint8)


def skin_picture(rng, n=256):
    t = np.ones((n, n, 3), np.float32) * 235
    t *= (1 + .012 * cloud(rng, n, 7) + .018 * cloud(rng, n, 60) + .02 * rng.normal(0, 1, (n, n)))[..., None]
    return np.clip(t, 0, 255).astype(np.uint8)


class Faces:
    """The pictures on the tiles of one design."""

    def __init__(self, stage, name, rng, tint, rules):
        b = np.load(ROOT + '/board-work/bank.npz'); names = b['s'].astype(str)
        mine = np.where(names == name)[0]
        assert len(mine), f'no tile design {name}'
        self.X, self.y = b['X'][mine], b['y'][mine]
        donor = np.where((names == f'D{5000 + int(rng.integers(12))}') & (b['y'] >= FLOWER))[0]
        self.spare, self.spare_y = b['X'][donor], b['y'][donor]
        self.stage, self.rng, self.tint, self.made = stage, rng, tint, {}
        self.blank = rules == 'riichi' and rng.random() < .6

    def __call__(self, value, tile):
        kind = value if value < 36 else (value - 36) * 9 + 4 if value < 39 else FLOWER
        have, pool = np.where(self.y == kind)[0], self.X
        if not len(have):
            have, pool = np.where(self.spare_y == kind)[0], self.spare
        pick = (value - 40) % len(have) if value >= 40 else tile % min(len(have), 4)
        key = (value, pick)
        if key not in self.made:
            im = pool[have[pick]].astype(np.float32)
            if value == WHITE and self.blank: im = np.full_like(im, 249)
            if 36 <= value < 39:                                                 # a red five: the same drawing in red
                white = np.quantile(im.reshape(-1, 3), .8, axis=0); ink = np.clip((1 - (im / white).min(2)) * 1.25, 0, 1)[..., None]
                im = white * (1 - ink) + np.array([190, 22, 26.]) * ink
            self.made[key] = self.stage.colour(self.tint, .042, .05, 0, self.stage.picture(np.clip(im, 0, 255), 4))
        return self.made[key]


class Film:
    def __init__(self, folder):
        self.folder = folder
        self.script = json.load(open(folder + '/script.json')); film = self.script['film']; self.film = film
        rng = self.rng = np.random.default_rng([film['seed'], sum(map(ord, film['name']))])
        self.stage = st = Stage()
        self.build_hands(rng)
        self.world = w = World(self.script, np.random.default_rng([film['seed'], 1]))
        from world import Head
        self.head = Head(w, np.random.default_rng([film['seed'], 2]))
        tint = jitter(rng, FACES[rng.integers(len(FACES))], 3)
        self.faces = Faces(st, film['set'], rng, tint, film['rules'])
        W, H, D = w.W, w.H, w.D
        self.radius = rng.uniform(1.8, 3.2) * W / 28
        self.tile = st.mesh(S.tile(W, H, D, self.radius, rng.uniform(1., 1.7) * W / 28, rng.uniform(.45, .7)), S.box(W - 1, H - 1, D - .6))
        self.body = st.colour(jitter(rng, tint, 4), .042, .06)
        self.back = st.colour(jitter(rng, BACKS[rng.integers(len(BACKS))]), .042, .06)
        self.still = []                                                          # things that never move
        self.furnish(rng)
        self.light(rng)
        self.track_gain = None

    def put(self, mesh, colours, R=np.eye(3), t=(0, 0, 0), shadow=1, behind=False):
        """behind: it can never hide a tile, so it does not matter for the truth."""
        c = (list(colours) + [colours[-1]] * 4)[:4]
        self.still.append(([mesh, 0, *c, shadow, int(behind)], np.column_stack([np.asarray(R), t])))

    def build_hands(self, rng):
        st = self.stage; self.people = []
        skin_look = st.picture(skin_picture(rng))
        for s in range(4):
            girth = rng.uniform(.86, 1.1); c = jitter(rng, SKINS[rng.integers(len(SKINS))], 8)
            hands = {}
            for grip in S.GRIPS:
                mesh, meet = S.hand(grip, girth, cell=7. if s else 4.2); rough, _ = S.hand(grip, girth, cell=10.)
                hands[grip, 1] = st.mesh(mesh, rough); hands[grip, -1] = st.mesh(S.mirrored(mesh), S.mirrored(rough))
                Hand.PINCH[grip] = Hand.PINCH.get(grip, meet)
            self.people.append(dict(hands=hands, girth=girth, skin=st.colour(c, .022, .3, 1, skin_look, True, 1.), nail=st.colour(np.clip(np.array(c) * [1.06, 1., 1.] + 6, 0, 255), .05, .12, 1), rgb=c))

    def furnish(self, rng):
        st, w, film = self.stage, self.world, self.film; half = w.half
        # table
        look = rng.choice(['felt', 'felt', 'felt', 'vinyl', 'weave', 'print'] if film['rules'] != 'riichi' else ['felt', 'felt', 'vinyl'])
        colour = jitter(rng, [(34, 98, 58), (24, 78, 50), (52, 126, 76), (28, 62, 122), (40, 90, 160), (112, 28, 36), (92, 84, 74), (190, 180, 160), (60, 62, 68)][rng.choice(9, p=[.2, .14, .12, .12, .08, .1, .06, .09, .09])])
        top = st.colour((255, 255, 255), .03 if look == 'vinyl' else 0., .35, 2 if look != 'vinyl' else 0, st.picture(fabric(rng, colour, look, 1024)), True, 2.6 if look != 'print' else 1.4)
        self.put(st.mesh(S.sheet(2 * half, 2 * half, 34, 34)), [top], shadow=0)
        wood = jitter(rng, WOODS[rng.integers(len(WOODS))]) if rng.random() < .75 else jitter(rng, [(28, 28, 32), (200, 198, 192)][rng.integers(2)])
        rim_look = st.colour((255, 255, 255), .035, .22, 0, st.picture(fabric(rng, wood, 'wood' if sum(wood) > 120 and max(wood) - min(wood) > 25 else 'vinyl')), True, 1.)
        if rng.random() < .7:                                                    # raised edge
            wide, high = rng.uniform(28, 60), rng.uniform(6, 20)
            rim = st.mesh(S.bar(2 * (half + wide), wide, high + 40, 4, 3))
            for k in range(4): self.put(rim, [rim_look], turn('z', k * math.pi / 2), turn('z', k * math.pi / 2) @ np.array([0, -(half + wide / 2), high / 2 - 20]))
        else:                                                                    # a mat on a larger table
            wide = rng.uniform(60, 160)
            self.put(st.mesh(S.sheet(2 * (half + wide), 2 * (half + wide), 34, 34)), [rim_look], np.eye(3), (0, 0, -2.5), 0)
        self.edge = half + wide
        floor = fabric(rng, jitter(rng, WOODS[rng.integers(5)] if rng.random() < .6 else (120, 116, 110)), rng.choice(['wood', 'vinyl', 'felt', 'check']))
        self.put(st.mesh(S.sheet(6000, 6000, 30, 30)), [st.colour((205, 205, 205), .02, .4, 0, st.picture(floor), True, 1.)], np.eye(3), (0, 0, -735), 0, True)
        # racks
        if w.racks:
            W, H, D = w.W, w.H, w.D; q = -H / 2 * math.sin(w.lean); led, shelf = w.ledge, w.shelf()
            plastic = jitter(rng, [(24, 84, 52), (60, 40, 30), (150, 98, 58), (190, 196, 200), (30, 40, 90), (120, 24, 34)][rng.integers(6)])
            profile = [(D / 2 + 22 + H, shelf), (D / 2 + 2 + q + (shelf - led) * math.tan(w.lean), shelf), (D / 2 + 1.5 + q, led), (-D / 2 - 3 + q, led), (-D / 2 - 3.5 + q, led + 2), (-D / 2 - 9 + q, led + 2), (-D / 2 - 9 + q, 0), (D / 2 + 22 + H, 0)]
            if film['rules'] != 'american': profile = [(D / 2 + 9, shelf * .75), *profile[1:-1], (D / 2 + 9, 0)]; profile[1] = (D / 2 + 2 + q + (shelf * .75 - led) * math.tan(w.lean), shelf * .75)
            rack = st.mesh(S.drawn_out(profile, 2 * half - 60)); c = st.colour(plastic, .04, .12)
            for seat in w.seats: self.put(rack, [c], seat.R @ turn('z', seat.skew), seat.out(0, seat.rack_y))
        # people
        self.trunks = []
        for s in range(4):
            r = np.random.default_rng([film['seed'], 40 + s, sum(map(ord, film['name']))]); who = self.people[s]
            cloth = fabric(r, jitter(r, CLOTHS[r.integers(len(CLOTHS))]), r.choice(['weave', 'weave', 'felt', 'stripe', 'check', 'dots', 'print'], p=[.3, .2, .16, .12, .08, .06, .08]))
            who['cloth'] = st.colour((235, 235, 235), 0, .3, 2, st.picture(cloth), True, r.uniform(.7, 1.4))
            hair = st.colour(jitter(r, [(18, 16, 18), (24, 20, 20), (60, 42, 30), (120, 118, 116), (200, 198, 194), (90, 60, 36)][r.integers(6)], 6), 0, .35, 2)
            dark = st.colour((44, 26, 24), .03, .2)
            body, who['wide'] = S.person(r, 18., s > 0)
            seat = w.seats[s]
            at = seat.out(r.normal(0, 25), -(self.edge + r.uniform(75, 135)), r.uniform(245, 290)) if s else w.eye - [0, 105, 235]
            who['shoulder'] = seat.R.T @ at
            shade, _ = S.person(np.random.default_rng([film['seed'], 40 + s, sum(map(ord, film['name'])), 1]), 34., s > 0)
            self.put(st.mesh(body, shade), [who['cloth'], who['skin'], hair, dark], seat.R @ turn('z', r.normal(0, .08)), at, behind=True)
            bare = r.random() < .4                                               # short sleeves
            fore = 250.
            who['sleeve'] = None if bare else r.uniform(18, 60)
            who['arm'] = st.mesh(S.limb(fore, 21.8 * who['girth'], 41 * who['girth'], r))
            who['forearm'] = st.mesh(S.placed(S.limb(fore - (who['sleeve'] or 0), 33, 52, r, .03), t=(0, who['sleeve'] or 0, 0)))
            who['upper'] = st.mesh(S.limb(285., 50, 66, r, .03)); who['elbow'] = st.mesh(S.skin(lambda p: S.ball(p, (0, 0, 0), (50, 50, 50)), (-56,) * 3, (56,) * 3, 10))
            who['bare_elbow'] = st.mesh(S.skin(lambda p: S.ball(p, (0, 0, 0), (41 * who['girth'],) * 3), (-50,) * 3, (50,) * 3, 9))
        self.clutter(rng)

    def clutter(self, rng):
        st, w = self.stage, self.world; half = w.half
        places = [(sx * (half - rng.uniform(20, 55)), sy * (half - rng.uniform(20, 55))) for sx in (-1, 1) for sy in (-1, 1)] + [(rng.uniform(-60, 60), 0)]
        for x, y in [places[i] for i in rng.permutation(4)[:int(rng.integers(1, 4))]]:
            what = rng.choice(['cup', 'cup', 'phone', 'bowl'])
            if self.film['rules'] == 'riichi' and x > 0 > y: continue            # my sets go there
            if what == 'cup':
                r, h = rng.uniform(28, 40), rng.uniform(60, 125)
                self.put(st.mesh(S.cup(r, h)), [st.colour(jitter(rng, [(240, 240, 238), (40, 40, 46), (150, 30, 36), (60, 110, 150), (190, 170, 140)][rng.integers(5)]), .05, .08), st.colour([(70, 36, 20), (150, 92, 36), (120, 130, 70)][rng.integers(3)], .03, .03)], np.eye(3), (x * 1.0, y * 1.0, 0))
            elif what == 'bowl':
                r = rng.uniform(40, 58)
                self.put(st.mesh(S.cup(r, rng.uniform(24, 40), 3, .7)), [st.colour(jitter(rng, (236, 236, 232)), .05, .08), st.colour(jitter(rng, (160, 110, 60), 30), 0)], np.eye(3), (x, y, 0))
            else:
                self.put(st.mesh(S.bar(72, 150, 9, 9, 2)), [st.colour((16, 17, 20), .05, .02)], turn('z', rng.uniform(0, 6.28)), (x, y, 5))
        for _ in range(int(rng.integers(0, 4))):                                 # dice, near the middle of a side
            p = rng.uniform(-1, 1, 2) * (abs(w.wall_y) * .3) if self.film['style'] == 'heap' else rng.uniform(-22, 22, 2)
            t = np.full((60, 60, 3), 250, np.uint8); n = int(rng.integers(1, 7)); ink = (200, 30, 30) if n in (1, 4) else (24, 24, 28)
            for a, b in {1: [(1, 1)], 2: [(0, 0), (2, 2)], 3: [(0, 0), (1, 1), (2, 2)], 4: [(0, 0), (0, 2), (2, 0), (2, 2)], 5: [(0, 0), (0, 2), (1, 1), (2, 0), (2, 2)], 6: [(0, 0), (0, 1), (0, 2), (2, 0), (2, 1), (2, 2)]}[n]:
                cv2.circle(t, (14 + 16 * a, 14 + 16 * b), 6, ink, -1, cv2.LINE_AA)
            if self.film['style'] == 'rows': self.put(st.mesh(S.bar(13, 13, 13, 2, 1.4)), [st.colour((255, 255, 255), .05, .06, 0, st.picture(t))], turn('z', rng.uniform(0, 6)), (*p, 6.5))
        self.stick = st.mesh(S.bar(84, 8, 3.4, 1.5, .8)); t = np.full((16, 160, 3), 246, np.uint8); cv2.circle(t, (80, 8), 5, (200, 20, 30), -1, cv2.LINE_AA)
        self.stick_look = st.colour((255, 255, 255), .05, .08, 0, st.picture(t))

    def light(self, rng):
        L = self.lit = dict(LIGHTS[self.film['light']])
        a = rng.uniform(0, 2 * math.pi); self.lamp = np.array([math.cos(a) * rng.uniform(60, 420), math.sin(a) * rng.uniform(60, 420) + 120, rng.uniform(*L['high'])])
        self.window = np.array([math.cos(b := rng.uniform(-.4, 3.5)), math.sin(b), .45]); self.window /= np.linalg.norm(self.window)
        rooms = {'day': ['apartment', 'lobby', 'lab', 'park', 'city'], 'office': ['lobby', 'hall', 'lab', 'workshop']}.get(self.film['light'], ['apartment', 'warehouse', 'hall', 'esplanade', 'lobby'])
        room = cv2.imread(f"{ROOT}/board-work/assets/rooms/{rooms[rng.integers(len(rooms))]}.png")[..., ::-1]
        room = cv2.resize(room, (2048, 1024), interpolation=cv2.INTER_CUBIC).astype(np.float32)
        room = cv2.GaussianBlur(room, (0, 0), 1.2) * (1 + .05 * cv2.resize(cloud(rng, 512, 6), (2048, 1024)))[..., None]
        self.pano = self.stage.picture(np.clip(room * np.array(L['tint']), 0, 255), 7)
        self.turned = rng.uniform(0, 6.28)
        self.balance = np.exp(rng.normal(0, .035, 3))
        self.look = dict(sharpen=rng.uniform(.35, 1.), soft=rng.uniform(.5, .8), curve=rng.uniform(.0, .35), colourful=rng.uniform(.95, 1.25), quality=int(rng.integers(62, 84)), corners=rng.uniform(.3, .9))

    # --- one picture
    def arms(self, s, side, t):
        """Matrices of a hand and its arm at time t."""
        w = self.world; seat, who = w.seats[s], self.people[s]
        p, yaw, pitch, grip = w.hands[s][(side + 1) // 2](t)
        Rh = turn('z', yaw) @ turn('x', -pitch)
        shoulder = who['shoulder'] + np.array([side * who['wide'] * .93, 0, -22])
        wrist = p; back = wrist - shoulder; far = np.linalg.norm(back); a, b = 285., 250.
        if far > a + b - 12: shoulder = shoulder + back * (1 - (a + b - 12) / far); back = wrist - shoulder; far = a + b - 12
        far = max(far, 70.); along = back / np.linalg.norm(back)
        pole = np.array([side * .85, -.25, -.45]); pole -= along * (pole @ along); pole /= np.linalg.norm(pole)
        x = (a * a - b * b + far * far) / (2 * far); elbow = shoulder + along * x + pole * math.sqrt(max(a * a - x * x, 0))
        if elbow[2] < 45 and elbow[1] > -self.edge - 40: elbow[2] = 45
        out = []

        def rod(p0, p1, length):
            y = p1 - p0; n = np.linalg.norm(y); y = y / n; z = np.array([0, 0, 1.]) - y * y[2]; z /= np.linalg.norm(z) + 1e-6; x = np.cross(y, z)
            return np.column_stack([np.column_stack([x, y * n / length, z]), p0])
        fore = rod(wrist, elbow, 250.)
        out.append((who['hands'][grip, side], (who['skin'], who['nail']), np.column_stack([Rh, wrist])))
        out.append((who['arm'], (who['skin'],), fore))
        eye3 = lambda q: np.column_stack([np.eye(3), q])
        if who['sleeve'] is not None: out += [(who['forearm'], (who['cloth'],), fore), (who['elbow'], (who['cloth'],), eye3(elbow)), (who['upper'], (who['cloth'],), rod(elbow, shoulder, 285.))]
        else: out += [(who['bare_elbow'], (who['skin'],), eye3(elbow)), (who['upper'], (who['cloth'],), rod(elbow + (shoulder - elbow) * .35, shoulder, 285.))]
        return [([mesh, 0, *(list(c) + [c[-1]] * 4)[:4], 1, 0], np.column_stack([seat.R @ M[:, :3], seat.R @ M[:, 3]])) for mesh, c, M in out]

    def things(self, t, moment=None):
        """Everything that is on stage at time t: rows for draw.c and matrices. moment: the time that decides what is there."""
        w = self.world; rows, mats = [r for r, _ in self.still], [m for _, m in self.still]
        for tile, track in w.tiles.items():
            p = track(t)
            rows.append([self.tile, tile + 1, self.faces(w.values[tile], tile), self.body, self.back, self.back, 1, 0]); mats.append(np.column_stack([p.R, p.t]))
        for s in range(4):
            for side in (-1, 1):
                for r, m in self.arms(s, side, t): rows.append(r); mats.append(m)
        for m in self.script['moves']:                                           # a stick on the table for a riichi call
            if m['do'] == 'throw' and m['riichi'] and (moment or t) > m['at'] / 1000 + 1.2:
                seat = w.seats[m['seat']]; rows.append([self.stick, 0] + [self.stick_look] * 4 + [1, 0]); mats.append(np.column_stack([seat.R, seat.out(0, -(3 * w.W - 14), 2)]))
        return np.array(rows, np.int32), np.array(mats, np.float32)

    def passes(self, n):
        L = self.lit; golden = lambda i, k: ((i + .5) * (.6180339887, .7548776662, .5698402910, .8191725134)[k]) % 1
        out = []
        weigh = np.array(L['tint']) * L['room']; side = L['side']
        from_window = 5.2 * side / (5.2 * side + 6.28 * (1 - side)); k = round(n * from_window)      # passes spent on the light from one side
        # Neighbouring pixels are coloured in odd and in even passes, so both kinds must cover the whole exposure evenly.
        when = np.empty(n)
        for odd in (0, 1):
            m = len(range(odd, n, 2)); when[odd::2] = (np.argsort([(j * .6180339887) % 1 for j in range(m)]) + .25 + .5 * odd) / max(m, 1)
        w = self.window; across = np.cross(w, [0, 0, 1.]); across /= np.linalg.norm(across); over = np.cross(across, w)
        for i in range(n):
            a, q = golden(i, 1) * 6.2832, math.sqrt((i + .5) / n) * L['size']; az = golden(i, 0) * 6.2832
            if i < k:
                c = (1 - (i + .5) / k * .97) ** .4; r = math.sqrt(1 - c * c); d = w * c + across * r * math.cos(az) + over * r * math.sin(az)
                if d[2] < .06: d[2] = .12 - d[2]; d /= np.linalg.norm(d)
            else:
                z = 1 - (i - k + .5) / (n - k) * .93; r = math.sqrt(1 - z * z); d = np.array([r * math.cos(az), r * math.sin(az), z])
            lobe = max(d @ w, 0) ** 1.5; chance = from_window * 2.5 * lobe / .65 + (1 - from_window)      # as often as this direction gets picked
            out.append([when[i], golden(i, 2) - .5, golden(i, 3) - .5, *(self.lamp + [q * math.cos(a), q * math.sin(a), 0]), *d, *(weigh * ((1 - side) + side * 3.2 * lobe) / chance)])
        return np.array(out)

    def shoot(self, t, picture=PICTURE, fewest=6, blind=False):
        """The light in the picture (or, blind, what can be seen of every tile), the camera, and how far it swung in pixels."""
        w, h = picture; focal = 695 * w / 720; L = self.lit; open_ = L['shutter']
        cams = np.stack([self.head(t - open_ / 2), self.head(t + open_ / 2)])
        rows, m0 = self.things(t - open_ / 2, t); _, m1 = self.things(t + open_ / 2, t)
        swing = np.linalg.norm(cams[1][9:] - cams[0][9:]) * focal
        if blind: need = rows[:, 7] == 0; rows, m0, m1 = rows[need], m0[need], m1[need]
        n = 3 if blind else int(np.clip(fewest + swing / 2.2, fewest, 26))
        lamp = np.array(L['lamp']) * L['power']
        bounce = (lamp * .10 + np.array(L['tint']) * L['room'] * .16)
        light = [focal, w / 2, h / 2, *lamp, L['size'], *bounce, self.turned, L['room'] * .9]
        return self.stage.draw(w, h, cams, rows, m0, m1, light, self.passes(n), self.pano, blind=blind), self.head(t), swing

    def develop(self, img, swing, rng, step=.5):
        """What the camera makes of the light: exposure, noise, sharpening, compression."""
        k, L = self.look, self.lit; h, w = img.shape[:2]
        small = cv2.resize(img, (45, 80), interpolation=cv2.INTER_AREA).mean(2)
        weight = np.exp(-((np.arange(45) - 22) / 22.) ** 2)[None] * np.exp(-((np.arange(80) - 46) / 40.) ** 2)[:, None]
        want = .20 / (float((small * weight).sum() / weight.sum()) + 1e-4)
        follow = 1 - math.exp(-step / .45)
        self.track_gain = want if self.track_gain is None else self.track_gain * (want / self.track_gain) ** follow
        img = cv2.GaussianBlur(img, (0, 0), k['soft'] * w / 720)
        gain = self.track_gain * self.balance
        bright = np.minimum(np.maximum(cv2.resize(img, (w // 8, h // 8), interpolation=cv2.INTER_AREA) * gain.astype(np.float32) - .8, 0), 4)
        glow = np.ascontiguousarray(cv2.GaussianBlur(bright, (0, 0), 5))          # light that strays inside the lens
        s = .0065 * L['noise']; at = rng.integers(GRAIN.shape[0] - h), rng.integers(GRAIN.shape[1] - w)
        x = self.stage.expose(img, glow, GRAIN, at, [*gain, .22, s, k['corners'], k['curve'], k['colourful']])
        x = self.stage.finish(x, cv2.GaussianBlur(x, (0, 0), 1.3 * w / 720), k['sharpen'], .008 + .016 * L['noise'])
        q = int(k['quality'] - min(swing, 40) * .6 - 5 * (L['noise'] - 1))
        return cv2.imencode('.jpg', x, [cv2.IMWRITE_JPEG_QUALITY, max(q, 38)])[1]

    # --- truth
    def truth(self, t, cam, seen, picture=PICTURE):
        w, h = picture; focal = 695 * w / 720; W, H, D = self.world.W, self.world.H, self.world.D; out = []
        eye, r, u, f = cam[:3], cam[3:6], cam[6:9], cam[9:]
        mid, way = S.outline(W, H, self.radius, 3); rim = np.column_stack([mid + way * self.radius, np.full(len(mid), D / 2)])
        box = np.array([[-W / 2, H / 2, D / 2], [W / 2, H / 2, D / 2], [W / 2, -H / 2, D / 2], [-W / 2, -H / 2, D / 2]])

        def project(p):
            d = p - eye; z = d @ f
            return None if z.min() < 60 else np.column_stack([w / 2 + focal * (d @ r) / z, h / 2 - focal * (d @ u) / z])
        for tile, track in self.world.tiles.items():
            if tile + 1 >= len(seen) or seen[tile + 1] <= 0: continue
            p = track(t)
            if (eye - (p.t + p.R[:, 2] * D / 2)) @ p.R[:, 2] <= 0: continue
            quad, edge = project(box @ p.R.T + p.t), project(rim @ p.R.T + p.t)
            if quad is None: continue
            area = .5 * abs(np.sum(edge[:, 0] * np.roll(edge[:, 1], -1) - np.roll(edge[:, 0], -1) * edge[:, 1]))
            share = min(1., float(seen[tile + 1]) / max(area, 1))
            if share < .02: continue
            value = self.world.values[tile]; what, whose = self.world.where(tile, t)
            out.append(dict(id=tile, answer=value if value < 39 else FLOWER, quad=[[round(float(a), 1), round(float(b), 1)] for a, b in quad],
                            standing=int(abs(p.R[2, 2]) < .75), seen=round(share, 2), where=what, seat=whose))
        return out


def fingerprint(folder):
    """Pictures and truth belong together only while the script and the choreography stay the same."""
    here = os.path.dirname(os.path.abspath(__file__)); h = hashlib.sha1()
    for name in (folder + '/script.json', here + '/world.py'): h.update(open(name, 'rb').read())
    return h.hexdigest()[:12]


def write_truth(film, o, size):
    w, states = film.world, film.script['states']; starts = [s['at'] / 1000 for s in states]; pictures, began = [], time.time()
    for i in range(int((min(o.stop, w.end) - o.start) * o.rate)):
        t = o.start + (i + .35) / o.rate
        seen, cam, swing = film.shoot(t, size, blind=True)
        busy = [[s, side] for s in range(4) for side in (0, 1) if w.hands[s][side].busy(t)]
        pictures.append(dict(file=f'pictures/{i:05d}.jpg', at=round(t * 1000), state=max(int(np.searchsorted(starts, t, 'right')) - 1, 0), swing=round(float(swing), 1),
                             busy=busy, cam=[round(float(v), 5) for v in cam], tiles=film.truth(t, cam, seen, size)))
    out = dict(film=film.film, house=film.script['house'], made=fingerprint(o.folder), width=size[0], height=size[1], rate=o.rate,
               tile=dict(width=round(w.W, 1), height=round(w.H, 1), depth=round(w.D, 1)), eye=[round(float(v)) for v in w.eye], half=round(w.half),
               values=film.script['tiles'], length=film.script['length'], ends=film.script['ends'], states=states, actions=film.script['actions'], moves=film.script['moves'], pictures=pictures)
    json.dump(out, open(o.folder + '/truth.json', 'w'), separators=(',', ':'))
    print(f'{o.folder}: truth of {len(pictures)} pictures in {time.time() - began:.0f} s', flush=True)


def draw(film, o, size):
    """Draws what is missing. The light meter goes on from the nearest earlier picture that is known."""
    truth = json.load(open(o.folder + '/truth.json')); began, gains, done = time.time(), {}, 0
    assert truth['made'] == fingerprint(o.folder), 'the truth is older than the script or world.py: make it again'
    os.makedirs(o.folder + '/pictures', exist_ok=True)
    for i in range(0, len(truth['pictures']), o.draw):
        name = f"{o.folder}/{truth['pictures'][i]['file']}"
        if os.path.exists(name): continue
        img, _, swing = film.shoot(truth['pictures'][i]['at'] / 1000, size, o.passes)
        before = max((k for k in gains if k < i), default=None)
        film.track_gain = gains.get(before)
        jpeg = film.develop(img, swing, np.random.default_rng([film.film['seed'], i]), (i - (before or 0)) / truth['rate'])
        jpeg.tofile(name + '.part'); os.replace(name + '.part', name); gains[i] = film.track_gain; done += 1
    print(f"{o.folder}: {done} pictures drawn, now every {o.draw}. of {len(truth['pictures'])}, {(time.time() - began) / max(done, 1):.1f} s each", flush=True)


def video(film, o, size):
    """Pictures made on the way are kept in <folder>/frames, so that this can be stopped and started again."""
    rate, truth = o.video, json.load(open(o.folder + '/truth.json')); began, done = time.time(), 0
    assert 30 % rate == 0 and truth['made'] == fingerprint(o.folder)
    frames = [f"{o.folder}/{p['file']}" for p in truth['pictures']] if rate == truth['rate'] else [f'{o.folder}/frames/{i:05d}.jpg' for i in range(int(film.world.end * rate))]
    os.makedirs(o.folder + '/frames', exist_ok=True)
    for i, name in enumerate(frames):
        if os.path.exists(name): film.track_gain = None; continue
        img, _, swing = film.shoot(i / rate, size, o.passes)
        film.develop(img, swing, np.random.default_rng([film.film['seed'], 7, i]), 1 / rate).tofile(name + '.part'); os.replace(name + '.part', name); done += 1
        if done % 50 == 0: print(f'{i + 1} of {len(frames)}, {(time.time() - began) / done:.1f} s each', flush=True)
    with open(f'{o.folder}/camera.mjpeg.part', 'wb') as out:
        for name in frames: out.write(open(name, 'rb').read() * int(30 // rate))
    os.replace(f'{o.folder}/camera.mjpeg.part', f'{o.folder}/camera.mjpeg')
    print(f'{o.folder}/camera.mjpeg: {len(frames)} pictures, {rate:g} a second', flush=True)


def main():
    a = argparse.ArgumentParser(); a.add_argument('folder'); a.add_argument('--draw', type=int, default=0); a.add_argument('--video', type=float, default=0)
    a.add_argument('--rate', type=float, default=2.); a.add_argument('--start', type=float, default=0.); a.add_argument('--stop', type=float, default=1e9)
    a.add_argument('--passes', type=int, default=6); a.add_argument('--size', default='720x1280')
    o = a.parse_args(); size = tuple(int(v) for v in o.size.split('x')); film = Film(o.folder)
    if o.video: video(film, o, size)
    elif o.draw: draw(film, o, size)
    else: write_truth(film, o, size)


if __name__ == '__main__':
    main()
