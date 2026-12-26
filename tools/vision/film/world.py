"""Turns the script of a hand (script.ts) into a world that can be asked how it looks at any moment.

Units are millimetres and seconds. The table's top is z = 0 and its middle the origin; x points right and y away from
the wearer, who sits at -y. A seat's own frame is the wearer's turned by a quarter for every seat: right, across, left.
"""
import bisect, math
import numpy as np
from shapes import turn

SIZES = {'hk': (28, 32, 1.30, 1.36, .70, .78), 'riichi': (20.5, 23.5, 1.33, 1.38, .72, .80), 'american': (22, 25.5, 1.30, 1.36, .55, .66)}
STACKS = {'hk': 18, 'riichi': 17, 'american': 19}
FLAT, STAND = 'flat', 'stand'


def ease(s):
    s = min(max(s, 0.), 1.)
    return s * s * (3 - 2 * s)


def logarithm(R):
    a = math.acos(min(max((np.trace(R) - 1) / 2, -1), 1))
    if a < 1e-6:
        return np.zeros(3)
    if a > math.pi - 1e-4:                                                       # half a turn: any fitting axis
        w, v = np.linalg.eigh((R + R.T) / 2)
        return v[:, 2] * a
    return np.array([R[2, 1] - R[1, 2], R[0, 2] - R[2, 0], R[1, 0] - R[0, 1]]) * a / (2 * math.sin(a))


def rotation(v):
    a = np.linalg.norm(v)
    if a < 1e-9:
        return np.eye(3)
    x, y, z = v / a; K = np.array([[0, -z, y], [z, 0, -x], [-y, x, 0]])
    return np.eye(3) + math.sin(a) * K + (1 - math.cos(a)) * K @ K


class Pose:
    __slots__ = ('R', 't')

    def __init__(self, R, t):
        self.R, self.t = R, np.asarray(t, float)


class Between:
    """From one pose to another. lift: how high the way goes over the straight line."""

    def __init__(self, a, b, lift=0., spin=(0., 1.)):
        self.a, self.b, self.lift, self.spin, self.way = a, b, lift, spin, logarithm(a.R.T @ b.R)

    def __call__(self, s):
        e = ease(s); r = ease((s - self.spin[0]) / (self.spin[1] - self.spin[0]))
        t = self.a.t + (self.b.t - self.a.t) * e
        t = t + np.array([0, 0, self.lift * math.sin(math.pi * e) ** .7 if 0 < e < 1 else 0.])
        return Pose(self.a.R @ rotation(self.way * r), t)


class Track:
    """Where one thing is over time. It stays where the last part ended."""

    def __init__(self, pose):
        self.first, self.starts, self.parts = pose, [], []

    def __call__(self, t):
        i = bisect.bisect_right(self.starts, t) - 1
        if i < 0:
            return self.first
        t0, t1, way = self.parts[i]
        return way((t - t0) / (t1 - t0)) if t < t1 else way(1.)

    def go(self, t0, t1, pose, lift=0., spin=(0., 1.)):
        here = self(t0)
        while self.starts and self.starts[-1] >= t0:
            self.starts.pop(); self.parts.pop()
        self.starts.append(t0); self.parts.append((t0, max(t1, t0 + .01), Between(here, pose, lift, spin)))

    def moving(self, t):
        i = bisect.bisect_right(self.starts, t) - 1
        return i >= 0 and t < self.parts[i][1]


class Seat:
    """One player's frame, habits and belongings."""

    def __init__(self, world, s):
        rng = world.rng
        self.s, self.R, self.world = s, turn('z', s * math.pi / 2), world
        W = world.W
        self.rack_y = -(world.half - rng.uniform(58, 80))
        self.count = 13
        self.gap = rng.uniform(.15, .7)
        shift = -rng.uniform(25, 60) if world.rules == 'riichi' else rng.normal(-8, 14)
        self.left = -13 * (W + self.gap) / 2 + shift
        self.skew = rng.normal(0, .012)
        self.lean = world.lean
        self.row, self.apart, self.sets, self.flowers, self.pond = [], None, 0, 0, []
        self.sideways = {}

    def out(self, x, y, z=0.):
        return self.R @ np.array([x, y, z])

    def flat(self, x, y, yaw=0., up=True, z=0., quarter=0):
        """A tile lying on the table, its art upright for this player."""
        R = self.R @ turn('z', yaw + quarter * math.pi / 2)
        if not up:
            R = R @ turn('y', math.pi)
        return Pose(R, self.out(x, y, z + self.world.D / 2))

    def standing(self, x, y=None, yaw=0., z=0., on_side=False, lean=None):
        """A tile on its edge, its face to this player."""
        w = self.world; lean = self.lean if lean is None else lean
        c, s = math.cos(lean), math.sin(lean)
        R = np.column_stack([[1, 0, 0], [0, s, c], [0, -c, s]])
        half = w.H / 2
        if on_side:
            R, half = R @ turn('z', math.pi / 2), w.W / 2
        z += w.ledge + half * c + w.D / 2 * s
        return Pose(self.R @ turn('z', yaw + self.skew) @ R, self.out(x, (self.rack_y if y is None else y) + self.skew * x, z))

    def slot(self, i):
        """Place i of the row, from the left."""
        w = self.world; tile = self.row[i] if i < len(self.row) else -1
        jx, jy, ja = w.wobble(tile)
        return self.standing(self.left + (i + .5) * (w.W + self.gap) + jx, self.rack_y + jy, ja)

    def beside(self, i):
        """Where the drawn tile waits: a little to the right of the row, or lying on top of it."""
        w = self.world
        if w.on_top and self.s == 0:
            row = self.left + (i - 1.9) * (w.W + self.gap)
            return self.standing(row, self.rack_y + 1, .02, z=w.H * math.cos(self.lean), on_side=True)
        return self.standing(self.left + (i + .5) * (w.W + self.gap) + w.apart, self.rack_y + 1, .03 * math.sin(i))


class World:
    def __init__(self, script, rng):
        self.script, self.rng = script, rng
        film = script['film']; self.rules, self.style = film['rules'], film['style']
        lo, hi, h0, h1, d0, d1 = SIZES[self.rules]
        self.W = rng.uniform(lo, hi); self.H = self.W * rng.uniform(h0, h1); self.D = self.W * rng.uniform(d0, d1)
        self.stacks = STACKS[self.rules]
        self.wall_y = -self.stacks * (self.W + .4) / 2 * rng.uniform(1., 1.05)     # the four walls close a square
        self.half = max(-self.wall_y + self.H / 2 + rng.uniform(135, 165), {'hk': 400, 'riichi': 350, 'american': 410}[self.rules])
        self.racks = self.rules == 'american' or (self.rules == 'hk' and rng.random() < .3)
        self.lean = math.radians(rng.uniform(14, 22)) if self.racks else math.radians(rng.uniform(0, 3))
        self.ledge = rng.uniform(6, 14) if self.racks else 0.
        self.on_top = not self.racks and rng.random() < .25
        self.apart = rng.uniform(.3, .9) * self.W
        self.values = script['tiles']
        self.shake = rng.normal(0, 1, (len(self.values) + 1, 3))
        self.seats = [Seat(self, s) for s in range(4)]
        # my eyes
        self.above, self.behind = rng.uniform(450, 535), rng.uniform(275, 350)
        self.eye = np.array([rng.normal(8, 14), self.seats[0].rack_y - self.behind, self.above])
        self.home = {}                                                          # tile: [(from when, what it is, whose)]
        self.tiles = {}
        self.hands = [[Hand(self, seat, side) for side in (-1, 1)] for seat in self.seats]
        self.lay_out()
        for move in script['moves']:
            getattr(self, 'do_' + move['do'])(move, move['at'] / 1000 - move['took'] / 1000, move['at'] / 1000)
        self.end = script['length'] / 1000

    def wobble(self, tile):
        a, b, c = self.shake[tile]
        return a * .25, b * (.5 if self.racks else 1.), c * (.008 if self.racks else .014)

    def is_at(self, tile, t, what, seat):
        self.home.setdefault(tile, []).append((t, what, seat))

    def where(self, tile, t):
        now = ('wall', 0)
        for since, what, seat in self.home.get(tile, []):
            if since <= t: now = (what, seat)
        return now

    # --- the start
    def lay_out(self):
        s = self.script
        for seat, hand in zip(self.seats, s['hands']):
            seat.row = list(hand)
            for i, tile in enumerate(hand):
                self.tiles[tile] = Track(seat.slot(i)); self.is_at(tile, -1, 'hand', seat.s)
        total = self.stacks * 8
        wall, dead = s['wall'], s['dead']
        used = total - len(wall) - len(dead)
        first = int(self.rng.integers(self.stacks * 4))                           # where the wall was opened
        for i, tile in enumerate(reversed(wall)):
            self.tiles[tile] = Track(self.in_wall(first, (used + i) // 2, 1 - (used + i) % 2))
        for i, tile in enumerate(dead):
            up = i == 4
            self.tiles[tile] = Track(self.in_wall(first, total // 2 - 1 - i // 2, 1 - i % 2, up))
            if up: self.is_at(tile, -1, 'dora', 0)

    def in_wall(self, first, stack, level, up=False):
        c = (first + stack) % (self.stacks * 4)                                   # clockwise, from my right end
        side, j = divmod(c, self.stacks)
        seat = self.seats[(0, 3, 2, 1)[side]]
        L = self.stacks * (self.W + .4)
        a, b, turned = np.random.default_rng([c, level, 5]).normal(0, 1, 3)
        x = L / 2 - (j + .5) * (self.W + .4) - self.H / 2 * .98
        return seat.flat(x + a * .3, self.wall_y + b * .8, turned * .006, up, level * self.D)

    # --- places on the table
    def spot(self, seat, tile, riichi):
        """Where a thrown tile comes to lie."""
        rng, W, H = self.rng, self.W, self.H
        if self.style == 'rows':
            n = len(seat.pond); row, col = (n // 6, n % 6) if n < 18 else (2, n - 12)
            if riichi: seat.sideways[n] = True
            wide = sum((H - W) for k, on in seat.sideways.items() if on and k // 6 == row and k < n)
            loose = .5 if self.rules == 'riichi' else 2.2
            near = 3 * W + (rng.uniform(4, 9) if n == 0 else 0)
            if n == 0: seat.near = near
            x = (col - 2.5) * (W + .6) + wide + ((H - W) / 2 if riichi else 0) + rng.normal(0, loose)
            y = -(seat.near + H / 2 + row * (H + 1.2)) - ((H - W) / 2 if riichi else 0) + rng.normal(0, loose)
            seat.pond.append(tile)
            return seat.flat(x, y, rng.normal(0, .018 * loose * 2), quarter=1 if riichi else 0)
        room = -self.wall_y - H * 1.15
        lying = [self.tiles[t](1e9) for t, places in self.home.items() if places[-1][1] == 'discard']
        for tries in range(600):
            spread = .30 + .25 * len(lying) / 60 + tries / 900
            p = rng.normal(0, spread * room, 2) + seat.out(0, -.22 * room)[:2]
            yaw = rng.uniform(0, 2 * math.pi)
            if np.abs(p).max() < room and all(apart(p, yaw, q.t[:2], lies(q), W, H) for q in lying): break
        else:
            print('no room left for a tile, so two overlap')
        return Pose(turn('z', yaw), [*p, self.D / 2])

    def set_place(self, seat, tiles, claimed_from=None, hidden=False):
        """Poses for the tiles of a new set, side by side."""
        W, H = self.W, self.H; n = len(tiles); out = []
        k, seat.sets = seat.sets, seat.sets + 1
        if self.rules == 'riichi':                                               # from the right corner leftwards
            right = self.half - 12 - k * (3 * W + H + 7); y = seat.rack_y - 4 + self.rng.normal(0, 1.5)
            order = list(range(n)); x = right - (n * W + (H - W if claimed_from else 0))
            turned = {3: 0, 2: 1, 1: n - 1}.get(claimed_from, -1)
            for i in order:
                wide = H if i == turned else W
                out.append(seat.flat(x + wide / 2, y - ((H - W) / 2 if i == turned else 0), self.rng.normal(0, .012), not (hidden and i in (0, n - 1)), quarter=1 if i == turned else 0)); x += wide + .4
            return out
        if self.racks and self.rules == 'american':                              # on top of the rack
            x = -self.half + 60 + k * (4.6 * W) + self.rng.uniform(0, 5); y, z = seat.rack_y + self.H * .35 + self.D * .6 + H / 2 + 4, self.shelf()
        else:
            x = 30 + (k % 2) * (4.4 * W) - (k // 2) * (4.6 * W) + self.rng.uniform(0, 8)
            y, z = (seat.rack_y + self.wall_y) / 2 + self.rng.normal(-1, 1.5), 0.
            if k >= 2: x = -30 - 3 * W - (k - 2) * (4.4 * W)
        yaw = self.rng.normal(0, .03)
        return [seat.flat(x + i * (W + .5) + W / 2, y + self.rng.normal(0, .8) + yaw * i * W, yaw + self.rng.normal(0, .012), not (hidden and i in (0, n - 1)), z) for i in range(n)]

    def shelf(self):
        return self.ledge + 26.

    def flower_place(self, seat):
        k, seat.flowers = seat.flowers, seat.flowers + 1
        x = self.half - 45 - k * (self.W + 3.5) + self.rng.normal(0, 1)
        return seat.flat(x, (seat.rack_y + self.wall_y) / 2 - 3 + self.rng.normal(0, 2), self.rng.normal(0, .035))

    # --- rows of standing tiles
    def arrange(self, seat, t, took=.28, but=()):
        for i, tile in enumerate(seat.row):
            if tile in but: continue
            to = seat.slot(i); track = self.tiles[tile]
            if np.abs(track(1e9).t - to.t).max() > .05: track.go(t + .02 * (i % 3), t + took, to)

    # --- moves
    def carry(self, seat, tile, t0, t1, to, lift, spin=(.15, .8), side=1, reach=.38):
        """A hand fetches the tile and takes it somewhere."""
        grab = t0 + (t1 - t0) * reach
        hand = self.hands[seat.s][(side + 1) // 2]
        self.tiles[tile].go(grab, t1, to, lift, spin)
        hand.fetch(t0, grab, t1, self.tiles[tile])

    def lift_over(self, a, b):
        return 45 + self.D * 2 + .06 * float(np.linalg.norm(a - b))

    def do_draw(self, m, t0, t1):
        seat, tile = self.seats[m['seat']], m['tile']
        track = self.tiles[tile]
        if seat.apart is not None:
            seat.row.append(seat.apart); seat.apart = None; self.arrange(seat, t0)
        here = track(t0)
        to = seat.beside(len(seat.row)) if self.values[tile] < 40 or seat.s == 0 else None
        if to is None:                                                           # their flower goes straight to the table
            to = seat.standing(seat.left + (len(seat.row) + 1.5) * self.W)
        self.carry(seat, tile, t0, t1, to, self.lift_over(here.t, to.t), (.25, .85))
        self.is_at(tile, t0 + (t1 - t0) * .38, 'carried', seat.s); self.is_at(tile, t1, 'hand', seat.s)
        seat.apart = tile
        if seat.s == 0 and self.values[tile] < 40 and self.rng.random() < .55:    # my hand wanders over the tiles while I think
            then = min((m['at'] - m['took'] for m in self.script['moves'] if m['at'] / 1000 > t1 + .1 and m['seat'] == 0), default=0) / 1000
            if then > t1 + 1.8:
                a = t1 + self.rng.uniform(.7, .9); i = int(self.rng.integers(max(1, len(seat.row))))
                self.hands[0][int(self.rng.random() < .7)].touch(a, min(a + self.rng.uniform(.8, 1.9), then - .3), self.tiles[seat.row[i]](a).t)

    def leave(self, seat, tile):
        """A tile goes out of the row. Says whether it stood apart."""
        if seat.apart == tile:
            seat.apart = None
        elif tile in seat.row:
            seat.row.remove(tile)

    def do_flower(self, m, t0, t1):
        seat, tile = self.seats[m['seat']], m['tile']
        to = self.flower_place(seat)
        self.leave(seat, tile)
        self.carry(seat, tile, t0, t1, to, 55, (.1, .7))
        self.is_at(tile, t0 + (t1 - t0) * .38, 'carried', seat.s); self.is_at(tile, t1, 'flower', seat.s)
        self.arrange(seat, t1 - .1)

    def do_throw(self, m, t0, t1):
        seat, tile = self.seats[m['seat']], m['tile']
        to = self.spot(seat, tile, m['riichi'])
        self.leave(seat, tile)
        self.carry(seat, tile, t0, t1, to, self.lift_over(self.tiles[tile](t0).t, to.t), (.05, .75))
        self.is_at(tile, t0 + (t1 - t0) * .38, 'carried', seat.s); self.is_at(tile, t1, 'discard', seat.s)
        if self.style == 'heap' and self.rng.random() < .07: self.shove(seat, t1 + .5)
        if seat.s:                                                               # the others put the drawn tile away at once
            if seat.apart is not None:
                seat.row.insert(int(self.rng.integers(len(seat.row) + 1)), seat.apart); seat.apart = None
            self.arrange(seat, t1 + .15, .5)
        else:
            self.arrange(seat, t1 + .1, .35)

    def shove(self, seat, t):
        """Somebody pushes a few of the thrown tiles together to make room."""
        lying = [k for k, places in self.home.items() if places[-1][1] == 'discard' and places[-1][0] < t - .2]
        if len(lying) < 8: return
        middle = self.tiles[lying[int(self.rng.integers(len(lying)))]](t).t
        near = sorted(lying, key=lambda k: np.linalg.norm(self.tiles[k](t).t - middle))[:int(self.rng.integers(3, 6))]
        way = -middle[:2] / (np.linalg.norm(middle[:2]) + 1) * self.rng.uniform(12, 30) + self.rng.normal(0, 6, 2); a = self.rng.normal(0, .12)
        moved = {}
        for k in near:
            now = self.tiles[k](1e9)
            moved[k] = Pose(turn('z', a) @ now.R, middle + turn('z', a) @ (now.t - middle) + [*way, 0])
        rest = [self.tiles[k](1e9) for k, places in self.home.items() if places[-1][1] == 'discard' and k not in near]
        if all(apart(p.t[:2], lies(p), q.t[:2], lies(q), self.W, self.H) for p in moved.values() for q in rest):    # all of them or none
            for k, to in moved.items(): self.tiles[k].go(t + .35, t + .9, to)
            self.hands[seat.s][1].push(t, t + .9, middle)

    def do_claim(self, m, t0, t1):
        seat = self.seats[m['seat']]; own, tile = m['with'], m['tile']
        for other in self.seats:
            if tile in other.pond: other.sideways.pop(other.pond.index(tile), None); other.pond.remove(tile)
        turned = {3: 0, 2: 1, 1: len(own)}[(m['from'] - seat.s) % 4]
        order = [*own[:turned], tile, *own[turned:]]
        places = dict(zip(order, self.set_place(seat, order, (m['from'] - seat.s) % 4)))
        middle = t0 + (t1 - t0) * .5
        lead = own[len(own) // 2]
        for i, k in enumerate(own):
            self.leave(seat, k)
            grab = t0 + (middle - t0) * .38
            if k == lead: self.carry(seat, k, t0, middle, places[k], 60, (.1, .8))
            else: self.tiles[k].go(grab, middle, places[k], 60, (.1, .8))
            self.is_at(k, grab, 'carried', seat.s); self.is_at(k, middle, 'set', seat.s)
        self.carry(seat, tile, middle + .05, t1, places[tile], 70, (.2, .8), reach=.45)
        self.is_at(tile, middle + .05 + (t1 - middle - .05) * .45, 'carried', seat.s); self.is_at(tile, t1, 'set', seat.s)
        self.arrange(seat, middle + .2, .5)

    def do_kong(self, m, t0, t1):
        seat, tiles = self.seats[m['seat']], m['tiles']
        if m['type'] == 'kong':                                                  # the fourth tile joins the three on the table
            same = [k for k, places in self.home.items() if places[-1][1] == 'set' and places[-1][2] == seat.s and kind(self.values[k]) == kind(self.values[tiles[0]])]
            last = self.tiles[same[-1]](1e9); at = last.t + seat.R @ np.array([self.W + .6, 0, 0])
            places = [Pose(last.R, at)]
        else:
            places = self.set_place(seat, tiles, None, True)
        lead = tiles[len(tiles) // 2]
        for k, to in zip(tiles, places):
            self.leave(seat, k)
            grab = t0 + (t1 - t0) * .38
            if k == lead: self.carry(seat, k, t0, t1, to, 60, (.1, .8))
            else: self.tiles[k].go(grab, t1, to, 60, (.1, .8))
            self.is_at(k, grab, 'carried', seat.s); self.is_at(k, t1, 'set', seat.s)
        if seat.apart is not None:
            seat.row.append(seat.apart); seat.apart = None
        self.arrange(seat, t1, .5)

    def do_swap(self, m, t0, t1):
        seat, tile, joker = self.seats[m['seat']], m['tile'], m['joker']
        middle = t0 + (t1 - t0) * .55
        to = self.tiles[joker](t0); beside = Pose(to.R, to.t + np.array([0, 0, 25.]))
        self.leave(seat, tile)
        self.tiles[joker].go(middle - .25, middle, beside)
        self.carry(seat, tile, t0, middle, to, 80, (.1, .8))
        owner = m['owner']
        self.is_at(tile, t0 + (middle - t0) * .38, 'carried', seat.s); self.is_at(tile, middle, 'set', owner)
        if seat.apart is not None:
            seat.row.append(seat.apart); seat.apart = None
        seat.row.append(joker)
        self.carry(seat, joker, middle + .02, t1, seat.slot(len(seat.row) - 1), 80, (.2, .8), reach=.3)
        self.is_at(joker, middle, 'carried', seat.s); self.is_at(joker, t1, 'hand', seat.s)
        self.arrange(seat, middle, .5, (joker,))

    def do_dora(self, m, t0, t1):
        seat, tile = self.seats[m['seat']], m['tile']
        here = self.tiles[tile](t0)
        self.carry(seat, tile, t0, t1, Pose(here.R @ turn('y', math.pi), here.t), 45, (.2, .8))
        self.is_at(tile, t1, 'dora', seat.s)

    def do_sort(self, m, t0, t1):
        seat = self.seats[0]
        mine = [k for k in m['order'] if k in seat.row or k == seat.apart]
        old = [k for k in seat.row + ([seat.apart] if seat.apart is not None else [])]
        rank = {k: i for i, k in enumerate(old)}
        # The tiles that jump over others are carried, the rest is pushed.
        best = longest([rank[k] for k in mine]); stay = {old[i] for i in best}
        moved = [k for k in mine if k not in stay]
        seat.row, seat.apart = mine, None
        for i, tile in enumerate(mine):
            to = seat.slot(i)
            if tile in moved:
                self.tiles[tile].go(t0 + (t1 - t0) * .3, t1, to, self.H * 1.25)
                if tile == moved[len(moved) // 2]: self.hands[0][1].fetch(t0, t0 + (t1 - t0) * .3, t1, self.tiles[tile])
            elif np.abs(self.tiles[tile](1e9).t - to.t).max() > .05:
                self.tiles[tile].go(t0 + (t1 - t0) * .4, t1, to)
        if not moved: self.hands[0][1].push(t0, t1, seat.slot(len(mine) - 1).t)

    def do_win(self, m, t0, t1):
        pass


def kind(tile):
    return tile if tile < 36 else (tile - 36) * 9 + 4 if tile < 39 else 34


def longest(a):
    """The longest rising run of values, as values."""
    best = [[v] for v in a]
    for i in range(len(a)):
        for j in range(i):
            if a[j] < a[i] and len(best[j]) + 1 > len(best[i]): best[i] = best[j] + [a[i]]
    return max(best, key=len) if best else []


def lies(pose):
    return math.atan2(pose.R[1, 0], pose.R[0, 0])


def apart(p, yaw, q, other, W, H):
    """Two lying tiles do not touch: no overlap along the sides of either."""
    d = np.asarray(p) - np.asarray(q)
    if d @ d > W * W + H * H: return True
    for a in (yaw, other):
        for u in ((math.cos(a), math.sin(a)), (-math.sin(a), math.cos(a))):
            reach = lambda b: abs(u[0] * math.cos(b) + u[1] * math.sin(b)) * W / 2 + abs(-u[0] * math.sin(b) + u[1] * math.cos(b)) * H / 2
            if abs(d[0] * u[0] + d[1] * u[1]) > reach(yaw) + reach(other) + .6: return True
    return False


class Hand:
    """One hand: resting by the rack, or busy with a tile. side: -1 left, 1 right."""
    PINCH = {}                                                                   # grip: where the fingertips meet, from shapes.hand

    def __init__(self, world, seat, side):
        rng = world.rng
        self.world, self.seat, self.side, self.jobs = world, seat, side, []
        x = side * rng.uniform(95, 175) + (20 if seat.s == 0 else 0)
        self.rest = np.array([x, seat.rack_y - rng.uniform(165, 215) + (0 if seat.s else -20), rng.uniform(30, 42)])
        self.yaw = side * rng.uniform(.1, .5)
        self.phase = rng.uniform(0, 6.28, 6)

    def fetch(self, t0, grab, t1, track):
        self.jobs.append((t0, grab, t1, t1 + self.world.rng.uniform(.35, .6), track, 'pinch'))

    def push(self, t0, t1, at):
        self.jobs.append((t0, t0 + (t1 - t0) * .4, t1, t1 + .4, at + np.array([self.world.W, 0, 10.]), 'press'))

    def touch(self, t0, t1, at):
        self.jobs.append((t0, t0 + .35, t1, t1 + .45, at + np.array([0, -4., self.world.H * .5]), 'press'))

    def resting(self, t):
        a = self.phase
        drift = np.array([7 * math.sin(.31 * t + a[0]) + 3 * math.sin(1.3 * t + a[1]), 5 * math.sin(.23 * t + a[2]), 2 + 2 * math.sin(.4 * t + a[3])])
        return self.rest + drift, self.yaw + .06 * math.sin(.27 * t + a[4]), .08, 'rest'

    def holding(self, at, grip='pinch'):
        """Wrist for fingertips that hold a tile there (world place)."""
        local = self.seat.R.T @ at
        sx = self.side * (185 if self.seat.s else 190); sy = -(self.world.half + 130) if self.seat.s else self.world.eye[1] - 60
        yaw = math.atan2(-(local[0] - sx), local[1] - sy) * .8 + self.side * .12
        pitch = .30
        R = turn('z', yaw) @ turn('x', -pitch)
        tip = Hand.PINCH.get(grip, np.array([-14., 128, -58])) * np.array([self.side, 1, 1])
        return local - R @ tip, yaw, pitch, grip

    def __call__(self, t):
        """Wrist in the seat's frame, yaw, pitch and grip."""
        rest = self.resting(t)
        job = None
        for j in self.jobs:
            if j[0] <= t < j[3]: job = j
        if job is None:
            return rest
        t0, grab, t1, back, what, grip = job
        follow = lambda at: self.holding(what(at).t if isinstance(what, Track) else what, grip)
        before = next((self.holding(j[4](t0).t if isinstance(j[4], Track) else j[4], j[5]) for j in reversed(self.jobs) if j is not job and j[2] <= t0 < j[3]), None)
        if t < grab:
            a, b, s, g = before or self.resting(t0), follow(grab), (t - t0) / max(grab - t0, .01), ('open' if t > t0 + (grab - t0) * .4 else 'rest') if grip == 'pinch' else grip
        elif t < t1:
            p, yaw, pitch, _ = follow(t)
            return p, yaw, pitch, grip
        else:
            a, b, s, g = follow(t1), self.resting(back), (t - t1) / (back - t1), 'open' if t < t1 + (back - t1) * .6 else 'rest'
        e = ease(s)
        p = a[0] + (b[0] - a[0]) * e; p[2] += 28 * math.sin(math.pi * e)
        return p, a[1] + (b[1] - a[1]) * e, a[2] + (b[2] - a[2]) * e, g

    def busy(self, t):
        return any(j[0] <= t < j[3] for j in self.jobs)


class Head:
    """Where the wearer looks: rests between quick turns, and never quite still."""

    def __init__(self, world, rng):
        self.world = world
        self.stops = []                                                          # (when it arrives, how long the turn took, place looked at, how I sit)
        self.wave = [(rng.uniform(.13, .55), rng.uniform(0, 6.28), rng.normal(0, 1, 3) * 3.2, rng.normal(0, 1, 3) * .0042) for _ in range(5)]
        self.tremor = [(rng.uniform(3.5, 9), rng.uniform(0, 6.28), rng.normal(0, 1, 3) * .10, rng.normal(0, 1, 3) * .0006) for _ in range(5)]
        self.roll = rng.normal(0, .02)
        self.plan(rng)

    def places(self, rng, what):
        w = self.world; me = w.seats[0]
        if what == 'rack': return np.array([rng.normal(10, 26), me.rack_y + rng.normal(95, 26), 0])
        if what == 'near': return np.array([rng.normal(0, 60), me.rack_y + rng.normal(190, 40), 0])
        if what == 'table': return np.array([rng.normal(0, 55), rng.normal(-30, 60), 0])
        if what == 'far': return np.array([rng.normal(0, 90), w.half * .8 + rng.normal(0, 60), 60])
        if what == 'aside': return np.array([rng.choice([-1, 1]) * rng.uniform(1100, 1700), rng.uniform(100, 700), rng.uniform(380, 560)])
        if what in ('p1', 'p2', 'p3'):
            seat = w.seats[int(what[1])]
            return seat.out(rng.normal(0, 60), -(w.half + rng.uniform(-40, 120)), rng.uniform(40, 330))
        return np.array([rng.choice([-1, 1]) * rng.uniform(300, 700), rng.uniform(-100, 500), rng.uniform(-100, 400)])

    def plan(self, rng):
        w, moves = self.world, self.world.script['moves']
        t, stops, sit = 0., [(-1., .3, self.places(rng, 'rack'), np.zeros(3))], np.zeros(3)
        wish = []                                                                # (from, until, what, how surely)
        first = next((m['at'] for m in moves if m['do'] in ('throw', 'draw')), 9000) / 1000
        wish.append((0, first - 1, 'rack', .85))
        for m in moves:
            a, took, me = m['at'] / 1000, m['took'] / 1000, m['seat'] == 0
            if m['do'] == 'draw' and me: wish.append((a - .35, a + rng.uniform(1.4, 3.2), 'rack', .95))
            if m['do'] == 'throw': wish.append((a - took * .6, a + rng.uniform(.5, 1.5), 'table' if rng.random() < .8 else 'near', .9 if me else .8))
            if m['do'] in ('claim', 'kong', 'flower', 'swap'): wish.append((a - took * .7, a + .6, 'near' if me else f"p{m['seat']}" if rng.random() < .5 else 'table', .8))
            if m['do'] == 'sort': wish.append((a - took, a + .2, 'rack', .7))
        # Now and then I turn to a neighbour for a while, never in my own turn, and miss what happens on the table.
        mine = [(m['at'] / 1000, min((x['at'] / 1000 for x in moves if x['do'] == 'throw' and x['seat'] == 0 and x['at'] > m['at']), default=w.end)) for m in moves if m['seat'] == 0 and m['do'] in ('draw', 'claim')]
        for _ in range(int(w.end > 100) * round(w.end / 65)):
            for tries in range(30):
                a = rng.uniform(first + 8, w.end - 12); b = a + rng.uniform(4, 8)
                if all(b < x - 1.2 or a > y + 1 for x, y in mine): wish.append((a, b, 'aside', 1.)); break
        while t < w.end:
            now = [x for x in wish if x[0] <= t < x[1]]
            what = now[-1][2] if now and rng.random() < now[-1][3] else rng.choice(['table', 'rack', 'near', 'far', 'p1', 'p2', 'p3', 'away'], p=[.36, .24, .12, .06, .06, .07, .06, .03])
            rest = rng.uniform(.7, 1.3) + rng.exponential(.9) if what not in ('p1', 'p2', 'p3', 'away', 'far') else rng.uniform(.6, 1.7)
            if what == 'aside': rest = max(now[-1][1] - t, .5)
            soon = [x[0] for x in wish if t + .25 < x[0] < t + rest and what != 'aside']
            if soon and rng.random() < .75: rest = soon[0] - t
            place = self.places(rng, what)
            size = np.linalg.norm(self.aim(place) - self.aim(stops[-1][2]))
            took = .16 + .42 * size * rng.uniform(.8, 1.5)
            sit = sit * .93 + rng.normal(0, 1, 3) * [9, 11, 5]                    # nobody sits still, and now and then I lean in
            lean = rng.uniform(35, 95) if rng.random() < .1 and what in ('table', 'near', 'rack') else 0.
            stops.append((t + took, took, place, sit + [0, lean, -lean * .45]))
            t += took + rest
        self.stops, self.times = stops, [s[0] - s[1] for s in stops]

    def aim(self, place):
        """Yaw and pitch of the head: the eyes do part of the turning."""
        d = place - self.world.eye
        yaw = math.atan2(d[0], d[1]); pitch = math.atan2(-d[2], math.hypot(d[0], d[1]))
        return np.array([yaw * .72, .62 + (pitch - .62) * .85])

    def __call__(self, t):
        """Camera at time t: place, right, up, forward."""
        i = max(bisect.bisect_right(self.times, t) - 1, 0)
        at, took, place, sit = self.stops[i]; old = self.stops[max(i - 1, 0)]
        s = min(max((t - at + took) / took, 0), 1); e = s ** 3 * (10 - 15 * s + 6 * s * s)
        yaw, pitch = self.aim(old[2]) + (self.aim(place) - self.aim(old[2])) * e
        sit = old[3] + (sit - old[3]) * e
        shift, tilt = np.zeros(3), np.zeros(3)
        for f, a, p, r in self.wave + self.tremor:
            v = math.sin(2 * math.pi * f * t + a); shift += p * v; tilt += r * v
        yaw += tilt[0]; pitch += tilt[1]; roll = self.roll + tilt[2] - .06 * yaw
        # The camera sits in front of the neck, so it travels when the head turns.
        neck = np.array([95 * math.sin(yaw), 95 * (math.cos(yaw) - 1), -40 * (pitch - .7)])
        f = np.array([math.sin(yaw) * math.cos(pitch), math.cos(yaw) * math.cos(pitch), -math.sin(pitch)])
        r0 = np.array([math.cos(yaw), -math.sin(yaw), 0.]); u0 = np.cross(r0, f)
        c, q = math.cos(roll), math.sin(roll)
        return np.concatenate([self.world.eye + shift + neck + sit, r0 * c + u0 * q, u0 * c - r0 * q, f])
