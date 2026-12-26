"""Train the namer.

  python letters.py; python bank.py                              # lettering, then every tile face
  python pool.py 1 300 & python pool.py 2 300                    # 600 000 cut-outs, 750 a second each
  python tests.py                                                # fixed test cut-outs of the real sets
  python train.py A 3000                                         # leave design family A out and test on it
  python train.py none 12000 --name ship                         # the shipped network, trained on everything
"""
import argparse, glob, os, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
import torch
import torch.nn.functional as F
from answers import BIRD, FLOWER, IH, IW, JOKER, NOTHING, WORK
from cut import unpack
from folds import FOLDS
from net import PLAN, PLANS, Net


class Pool:
    """The cut-outs without the left-out sets, and an index that finds two pictures of one face."""

    def __init__(self, out=(), parts='*', seed=0):
        self.files, rows, y, one, sets, names = [], [], [], [], [], {}
        for f in sorted(glob.glob(f'{WORK}/pool/y{parts}.npz')):
            q = np.load(f)
            i = np.where(~np.isin(q['src'], list(out)))[0]
            rows.append(np.stack([np.full(len(i), len(self.files)), i], 1))
            self.files.append(np.load(f.replace('/y', '/x').replace('.npz', '.npy'), mmap_mode='r'))
            number = np.array([names.setdefault(str(v), len(names)) for v in q['names']] + [-1])
            y.append(q['y'][i]); one.append(q['one'][i]); sets.append(number[q['set'][i]])
        self.rows, self.y, one, sets = np.concatenate(rows), np.concatenate(y).astype(np.int64), np.concatenate(one), np.concatenate(sets)
        good = (sets >= 0) & (self.y != NOTHING)
        # the same tile = same set, same answer, same number within the set
        key = np.where(good, sets * 40 * 256 + self.y * 256 + one, -1)
        self.same = np.unique(key, return_inverse=True)[1].astype(np.int64)
        self.same[~good] = -1
        self.set = np.where(good, sets, -1)
        self.order = np.argsort(self.same, kind='stable')
        self.first = np.searchsorted(self.same[self.order], np.arange(self.same.max() + 2))
        self.by_set = [v for v in (np.where(self.set == s)[0] for s in range(len(names))) if len(v) > 50]
        self.r = np.random.default_rng(seed)

    def batch(self, n, sets=20, each=7):
        """Some sets with pairs of the same tile, so that looks can be compared, and anything at all."""
        r, a = self.r, []
        for s in r.choice(len(self.by_set), sets, replace=False):
            a.append(self.by_set[s][r.integers(len(self.by_set[s]), size=each)])
        a = np.concatenate(a)
        lo, hi = self.first[self.same[a]], self.first[self.same[a] + 1]
        b = self.order[lo + (r.random(len(a)) * (hi - lo)).astype(np.int64)]
        c = r.integers(len(self.y), size=n - 2 * len(a))
        i = np.concatenate([a, b, c])
        x = np.empty((n, IH, IW, 3), np.uint8)
        for f in range(len(self.files)):
            q = self.rows[i, 0] == f
            x[q] = self.files[f][np.sort(self.rows[i[q], 1])][np.argsort(np.argsort(self.rows[i[q], 1]))]
        return unpack(torch.from_numpy(x)), torch.from_numpy(self.y[i]), torch.from_numpy(self.same[i]), torch.from_numpy(self.set[i])


def alike(look, y, same, sets, heat=.1):
    """Pull pictures of one tile together, push others away. Where telling two tiles apart gains nothing they are left alone:
    two flowers of one set, or the same plain tile of two sets."""
    q = same >= 0
    z, y, same, sets = F.normalize(look[q].float(), dim=1), y[q], same[q], sets[q]
    own = same[:, None] == same[None]
    kind = y[:, None] == y[None]
    drawn = ((y == BIRD) | (y == FLOWER) | (y == JOKER))[:, None]
    skip = kind & ~own & ((sets[:, None] == sets[None]) | ~drawn)
    eye = torch.eye(len(z), dtype=torch.bool)
    s = (z @ z.T / heat).masked_fill(skip | eye, -1e4)
    pos = own & ~eye
    have = pos.any(1)
    return (torch.logsumexp(s, 1) - torch.logsumexp(s.masked_fill(~pos, -1e4), 1))[have].mean()


def shake(x, r):
    """Cheap extra variety: a small shift, contrast, tint, and a patch wiped out."""
    n = len(x)
    dy, dx = int(torch.randint(-1, 2, (1,), generator=r)), int(torch.randint(-1, 2, (1,), generator=r))
    x = F.pad(x, (1, 1, 1, 1), mode='replicate')[:, :, 1 + dy:1 + dy + IH, 1 + dx:1 + dx + IW]
    return x * (1 + .08 * torch.randn(n, 1, 1, 1, generator=r)) + .08 * torch.randn(n, 3, 1, 1, generator=r)


def train(pool, steps, plan=PLAN, bs=512, lr=5e-3, wd=.04, seed=0, looks=.25, smooth=.05, drop=.1, teacher=None, log=print, start=None, keep=None):
    torch.manual_seed(seed)
    g = torch.Generator().manual_seed(seed)
    m, avg = (Net(plan, drop).to(memory_format=torch.channels_last) for _ in range(2))
    if start is not None:
        m.load_state_dict(start)
    avg.load_state_dict(m.state_dict())
    big = [p for p in m.parameters() if p.ndim > 1]
    o = torch.optim.AdamW([{'params': big, 'weight_decay': wd}, {'params': [p for p in m.parameters() if p.ndim < 2], 'weight_decay': 0.}], lr=lr, betas=(.9, .98))
    plan_lr = torch.optim.lr_scheduler.OneCycleLR(o, lr, total_steps=steps, pct_start=.12, div_factor=20, final_div_factor=300)
    t0, run = time.time(), np.zeros(3)
    log(f'{len(pool.y)} cut-outs, {sum(p.numel() for p in m.parameters())} weights, {steps} steps of {bs}')
    for i in range(steps):
        x, y, same, sets = pool.batch(bs)
        x = shake(x, g).contiguous(memory_format=torch.channels_last)
        m.train()
        with torch.autocast('cpu', dtype=torch.bfloat16):
            a, l = m(x)
        name = F.cross_entropy(a.float(), y, label_smoothing=smooth)
        near = alike(l, y, same, sets)
        loss = name + looks * near
        if teacher is not None:
            with torch.no_grad(), torch.autocast('cpu', dtype=torch.bfloat16):
                t = teacher(x)[0]
            loss = .3 * loss + .7 * 4 * F.kl_div(F.log_softmax(a.float() / 2, 1), F.softmax(t.float() / 2, 1), reduction='batchmean')
        o.zero_grad(); loss.backward()
        torch.nn.utils.clip_grad_norm_(m.parameters(), 2.)
        o.step(); plan_lr.step()
        with torch.no_grad():
            k = min(.998, (i + 1) / (i + 20))
            for p, q in zip(avg.state_dict().values(), m.state_dict().values()):
                p.lerp_(q, 1 - k) if p.is_floating_point() else p.copy_(q)
        now = np.array([name.item(), near.item(), (a.argmax(1) == y).float().mean().item()])
        run = now if i == 0 else run * .98 + now * .02
        if keep and (i + 1) % 500 == 0:
            keep(avg)
        if (i + 1) % 250 == 0:
            log(f'step {i + 1} names {run[0]:.3f} looks {run[1]:.3f} right {100 * run[2]:.1f} % {(i + 1) * bs / (time.time() - t0):.0f}/s {time.time() - t0:.0f} s')
    return avg.eval()


if __name__ == '__main__':
    a = argparse.ArgumentParser()
    a.add_argument('out', help="design families to leave out, such as A or CF, or 'none'")
    a.add_argument('steps', type=int)
    a.add_argument('--threads', type=int, default=1)         # two waste time waiting for each other when the machine is busy
    a.add_argument('--name', default='')
    a.add_argument('--parts', default='*')
    a.add_argument('--plan', default='')
    a.add_argument('--looks', type=float, default=.25)
    a.add_argument('--lr', type=float, default=5e-3)
    a.add_argument('--bs', type=int, default=512)
    a = a.parse_args()
    torch.set_num_threads(a.threads)
    say = lambda *v: print(*v, flush=True)
    out = '' if a.out == 'none' else a.out
    pool = Pool([s for f in out for s in FOLDS[f][1]], a.parts)
    keep = lambda m: torch.save({'plan': m.plan, 'state': m.state_dict(), 'out': out}, f'{WORK}/net-{a.name or a.out}.pt')
    m = train(pool, a.steps, PLANS[a.plan] if a.plan else PLAN, a.bs, a.lr, looks=a.looks, log=say, keep=keep)
    keep(m)
    from tests import report
    for f in out:
        report(m, f, say)
