"""Draw training pictures into files: python gen.py <first file> <step> <how many files> [pictures per file] [folder].
Two of these with step 2 can work side by side; training picks up new files while it runs.
MORE='.5 .2 .1' in the environment draws more of what is rare (see scene.py), ALL_SETS=1 also uses the sets kept for testing."""
import os, sys, time
import numpy as np
from bank import DRAWN_TEST, HELD_OUT, WORK
from scene import Bank, cv2, draw

OUT = WORK + '/' + (sys.argv[5] if len(sys.argv) > 5 else 'drawn')


def sets(test=False):
    names = np.unique(np.load(WORK + '/bank.npz')['s'].astype(str))
    out = set(HELD_OUT) | {f'D{i}' for i in DRAWN_TEST}
    return [n for n in names if (n in out) == test]


def pack(path, pictures):
    """pictures: (RGB, labels, view) each. path.jpgs holds the pictures end to end, path.npz where each starts and its
    labels; the .npz comes last, so nobody reads half a file."""
    labs, at, lat, views = [np.zeros((0, 10), np.float32)], [0], [0], []
    with open(path + '.jpgs', 'wb') as f:
        for x, lab, view in pictures:
            b = cv2.imencode('.jpg', x[..., ::-1], [cv2.IMWRITE_JPEG_QUALITY, 90])[1].tobytes(); f.write(b)
            labs.append(lab); at.append(at[-1] + len(b)); lat.append(lat[-1] + len(lab)); views.append(view)
    np.savez(path + '.part.npz', at=np.array(at), lab=np.concatenate(labs), lat=np.array(lat), view=np.array(views))
    os.replace(path + '.part.npz', path + '.npz')
    return lat[-1]


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    first, step, count, n = int(sys.argv[1]), int(sys.argv[2]), int(sys.argv[3]), int(sys.argv[4]) if len(sys.argv) > 4 else 150
    bank = Bank(sets())
    for k in range(first, first + step * count, step):
        t = time.time(); m = pack(f'{OUT}/{k:04d}', (draw(np.random.default_rng([11 + len(OUT), k, i]), bank) for i in range(n)))
        print(f'file {k}: {n} pictures, {m} tiles, {(time.time() - t) / n * 1000:.0f} ms each', flush=True)
