"""Train the finder: python train.py <name> <plan> <minutes> [start weights]. Reads the pictures gen.py makes, also those that
arrive while it runs. The clock decides, so the time given is the time taken. One thread each: on a busy machine two threads
mostly wait for each other. To use two cores start it twice, with --part 0/2 and --part 1/2: the two share every step."""
import argparse, math, os, time
import numpy as np
from bank import WORK
from data import Feed, Frames
import torch
import torch.distributed as dist
import torch.nn.functional as F
from net import PLANS, Net, cost


def loss_of(o, t, r, st, use, w):
    """score: miss or false alarm; place, size, turn, skew: how far off; top: which way is up; stand: standing or lying."""
    p, q = o[:, 0], o[:, 0].sigmoid(); shape, up, known = w[:, 0], w[:, 1], w[:, 2]; n = shape.sum().clamp(min=1)
    score = (F.binary_cross_entropy_with_logits(p, t, reduction='none') * (t - q).abs() ** 2 * use).sum() / (t * use).sum().clamp(min=1)
    d = F.smooth_l1_loss(o[:, 1:10], r, reduction='none', beta=.1); e = (d * shape[:, None]).sum((0, 2, 3)) / n
    top = (d[:, 7:9] * up[:, None]).sum() / up.sum().clamp(min=1); stand = (F.binary_cross_entropy_with_logits(o[:, 10], st, reduction='none') * known).sum() / known.sum().clamp(min=1)
    place, size, turn, skew = e[:2].sum(), e[2:4].sum(), e[4:6].sum(), e[6]
    return 2 * score + place + size + turn + skew + .5 * top + .3 * stand, (score, place, size, turn, skew, top, stand)


def ready(x, rng):
    """Bytes to numbers around zero, with a little change of light and colour."""
    n = len(x); gain = np.exp(rng.normal(0, .06, (n, 3)) + rng.normal(0, .14, (n, 1))); off = rng.normal(0, .02, (n, 3)) + rng.normal(0, .02, (n, 1))
    h, w = x.shape[1:3]; g, b = (torch.from_numpy(np.tile(v, (1, w)).astype(np.float32))[:, None] for v in (gain * 4 / 255, off * 4 - 2))      # whole lines at once are quick
    return torch.from_numpy(x).view(n, h, 3 * w).to(torch.float32).mul_(g).add_(b).view(n, h, w, 3).permute(0, 3, 1, 2)


def train(name, plan, minutes, sources, start=None, bs=8, lr=4e-3, seed=0, threads=1, steps=None, warm=.04, flat=False, part=0, parts=1, port=29511, log=print):
    feed = Feed(sources, bs, seed + 1000 * part)                                                # starts before torch has threads of its own
    torch.set_num_threads(threads); torch.manual_seed(seed); rng = np.random.default_rng(seed + part)
    net, avg = (Net(plan).to(memory_format=torch.channels_last) for _ in range(2))
    if start: net.load_state_dict(torch.load(start))
    if parts > 1: dist.init_process_group('gloo', init_method=f'tcp://127.0.0.1:{port}', rank=part, world_size=parts)
    avg.load_state_dict(net.state_dict())
    o = torch.optim.AdamW([{'params': [p for p in net.parameters() if p.ndim > 1], 'weight_decay': .02}, {'params': [p for p in net.parameters() if p.ndim < 2], 'weight_decay': 0.}], lr=lr, betas=(.9, .98))
    log(f'{name}: {[len(s[0]) for s in sources]} pictures, {cost(plan)[0]:.0f} million multiply-adds, {cost(plan)[1]:.0f} KB')
    first = feed.next(); t0, i, run, wait = time.time(), 0, None, 0.
    while True:
        f = (time.time() - t0) / (minutes * 60) if steps is None else i / steps
        if parts > 1: f = torch.tensor(f); dist.broadcast(f, 0); f = f.item()                          # one clock for both
        if f >= 1: break
        now = lr * min(1, i / 150 + .02) if flat else lr * min(1, f / warm + .02) * (.5 + .5 * math.cos(math.pi * max(0, (f - warm) / (1 - warm))) + .004)      # flat: to be continued later
        for g in o.param_groups: g['lr'] = now
        a = time.time(); b = first if i == 0 else feed.next(); wait += time.time() - a
        x, (t, r, st, use, w) = ready(b[0], rng), (torch.from_numpy(v) for v in b[1:])
        net.train()
        with torch.autocast('cpu', dtype=torch.bfloat16): out = net(x)
        loss, terms = loss_of(out.float(), t, r, st, use, w)
        o.zero_grad(); loss.backward()
        if parts > 1:
            g = torch.cat([p.grad.flatten() for p in net.parameters()]); dist.all_reduce(g); g /= parts
            for p, q in zip(net.parameters(), g.split([p.numel() for p in net.parameters()])): p.grad.copy_(q.view_as(p.grad))
        if not all(torch.isfinite(p.grad).all() for p in net.parameters()): log(f'step {i}: skipped, not a number'); i += 1; continue
        torch.nn.utils.clip_grad_norm_(net.parameters(), 5.); o.step()
        with torch.no_grad():
            k = min(.998, (i + 1) / (i + 12)); A, B = avg.state_dict(), net.state_dict()
            torch._foreach_lerp_([v for v in A.values() if v.is_floating_point()], [v for v in B.values() if v.is_floating_point()], 1 - k)
        now = np.array([loss.item(), *[p.item() for p in terms]]); run = now if run is None else run * .98 + now * .02; i += 1
        if i % 200 == 0:
            log(f'{i} steps {time.time() - t0:.0f}s ({i * bs / (time.time() - t0):.0f}/s, waited {wait:.0f}s) {sum(len(s[0]) for s in sources)}p loss {run[0]:.3f} score {run[1]:.3f} place {run[2]:.3f} size {run[3]:.3f} turn {run[4]:.3f} skew {run[5]:.3f} top {run[6]:.3f} stand {run[7]:.3f}')
        if i % 1000 == 0 and part == 0: keep(avg, name)
    feed.close(); part or keep(avg, name); log(f'done: {i} steps in {(time.time() - t0) / 60:.1f} min')
    return avg.eval()


def keep(net, name):
    torch.save(net.state_dict(), f'{WORK}/nets/{name}.part'); os.replace(f'{WORK}/nets/{name}.part', f'{WORK}/nets/{name}.pt')


if __name__ == '__main__':
    a = argparse.ArgumentParser(); a.add_argument('name'); a.add_argument('plan'); a.add_argument('minutes', type=float); a.add_argument('--start'); a.add_argument('--lr', type=float, default=4e-3)
    a.add_argument('--flat', action='store_true'); a.add_argument('--bs', type=int, default=8); a.add_argument('--steps', type=int); a.add_argument('--threads', type=int, default=1); a.add_argument('--seed', type=int, default=0); a.add_argument('--part', default='0/1'); a.add_argument('--photos', type=float, default=0.); a.add_argument('--mix', nargs='*', help='folder:share:cuts per picture, for example drawn:.7:3 photos:.3:1'); a = a.parse_args(); part, parts = (int(v) for v in a.part.split('/'))
    os.makedirs(WORK + '/nets', exist_ok=True)
    mix = a.mix or [f'drawn:{1 - a.photos}:3'] + ([f'photos:{a.photos}:1'] if a.photos else [])
    sources = [(Frames(f'{WORK}/{folder}'), float(share), int(cuts)) for folder, share, cuts in (m.split(':') for m in mix)]
    train(a.name, PLANS[a.plan], a.minutes, sources, a.start, a.bs, a.lr, a.seed, a.threads, a.steps, flat=a.flat, part=part, parts=parts, log=lambda *q: print(*q, flush=True) if part == 0 else None)
