"""Holds everything a film shows (meshes, colours, pictures on them) and has draw.c paint it."""
import ctypes, hashlib, os, subprocess, sys
import numpy as np

ROOT = os.environ.get('TC_SCRATCH') or sys.exit('Set TC_SCRATCH to a folder outside the project')
import cv2

cv2.setNumThreads(1)
F, I = ctypes.POINTER(ctypes.c_float), ctypes.POINTER(ctypes.c_int32)


class _Scene(ctypes.Structure):
    _fields_ = [(n, ctypes.c_int32) for n in ('w', 'h', 'instances', 'passes', 'map', 'pano')] + [
        ('vert', F), ('tri', I), ('mesh', I), ('inst', I), ('open', F), ('shut', F), ('mat', F), ('texel', ctypes.POINTER(ctypes.c_uint8)),
        ('tex', I), ('cam', F), ('pass_', F), ('light', F), ('rgb', F), ('seen', I)]


def _library():
    source = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'draw.c')
    name = f"{ROOT}/film-work/build/draw-{hashlib.sha1(open(source, 'rb').read()).hexdigest()[:12]}.so"
    if not os.path.exists(name):
        os.makedirs(os.path.dirname(name), exist_ok=True)
        subprocess.run(['gcc', '-O3', '-march=native', '-ffast-math', '-shared', '-fPIC', '-o', f'{name}.{os.getpid()}', source, '-lm'], check=True)
        os.replace(f'{name}.{os.getpid()}', name)
    lib = ctypes.CDLL(name)
    lib.draw.argtypes = [ctypes.POINTER(_Scene)]; lib.draw.restype = None
    lib.expose.argtypes = [F, ctypes.c_int, ctypes.c_int, F, F, ctypes.c_int, F, F]; lib.expose.restype = None
    lib.finish.argtypes = [F, F, ctypes.c_int, ctypes.c_float, ctypes.c_float, ctypes.POINTER(ctypes.c_uint8)]; lib.finish.restype = None
    return lib


def floats(a):
    return a.ctypes.data_as(F)


def linear(rgb):
    return (np.asarray(rgb, np.float32) / 255) ** 2.2


class Stage:
    def __init__(self):
        self.lib, self.ready = _library(), False
        self.verts, self.tris, self.meshes, self.mats, self.texels, self.tex = [], [], [], [], [], []
        self.nv = self.nt = self.nb = 0

    def mesh(self, mesh, shadow=None):
        """shadow: a simpler mesh that throws the shadow. Without one the mesh does so itself."""
        row = [self.nv, 0, self.nt, len(mesh[1])]
        parts = [mesh] + ([shadow] if shadow else [])
        at = 0
        for v, f in parts:
            f = f.copy(); f[:, :3] += at; at += len(v)
            self.verts.append(v); self.tris.append(f)
        row[1] = at
        row += [self.nt + len(mesh[1]), len(shadow[1])] if shadow else [self.nt, len(mesh[1])]
        self.nv += at; self.nt += sum(len(f) for _, f in parts); self.ready = False
        self.meshes.append(row)
        return len(self.meshes) - 1

    def picture(self, image, halvings=6):
        """An sRGB picture with its smaller versions."""
        a = np.ascontiguousarray(image.astype(np.uint8)); h, w = a.shape[:2]; levels = 0; start = self.nb
        while True:
            self.texels.append(a.reshape(-1)); self.nb += a.size; levels += 1
            if levels >= halvings or min(a.shape[:2]) < 4: break
            a = np.ascontiguousarray(cv2.resize(a, (a.shape[1] // 2, a.shape[0] // 2), interpolation=cv2.INTER_AREA))
        self.tex.append([start, w, h, levels]); self.ready = False
        return len(self.tex) - 1

    def colour(self, rgb=(255, 255, 255), gloss=0., rough=.12, kind=0, tex=-1, repeat=False, scale=1.):
        """kind: 1 skin, 2 cloth. gloss: share of light mirrored when looked at straight on (.04 for plastic)."""
        self.mats.append([*linear(rgb), tex, float(repeat), scale, gloss, rough, kind, 0, 0, 0]); self.ready = False
        return len(self.mats) - 1

    def draw(self, w, h, cams, inst, opened, shut, light, passes, pano=-1, map_size=544, blind=False):
        """cams: 2 x 12. inst: n x 8. opened, shut: n x 3 x 4. Returns light per pixel, or with `blind` how many pixels of each
        owner's face can be seen, which is much faster."""
        if not self.ready:
            self.a = dict(vert=np.concatenate(self.verts).astype(np.float32), tri=np.concatenate(self.tris).astype(np.int32), mesh=np.array(self.meshes, np.int32),
                          mat=np.array(self.mats, np.float32), texel=np.concatenate(self.texels) if self.texels else np.zeros(3, np.uint8), tex=np.array(self.tex or [[0, 1, 1, 1]], np.int32))
            self.ready = True
        a = dict(self.a, inst=np.ascontiguousarray(inst, np.int32), open=np.ascontiguousarray(opened, np.float32), shut=np.ascontiguousarray(shut, np.float32),
                 cam=np.ascontiguousarray(cams, np.float32), pass_=np.ascontiguousarray(passes, np.float32), light=np.ascontiguousarray(light, np.float32),
                 rgb=np.zeros((h, w, 3), np.float32), seen=np.zeros(int(np.max(inst[:, 1])) + 1, np.int32))
        s = _Scene(w=w, h=h, instances=len(inst), passes=len(passes), map=map_size, pano=pano)
        for name, kind in _Scene._fields_:
            if name in a and not (blind and name == 'rgb'): setattr(s, name, a[name].ctypes.data_as(kind))
        self.lib.draw(ctypes.byref(s))
        return a['seen'] / len(passes) if blind else a['rgb']

    def expose(self, light, glow, grain, at, look):
        """Light to picture values 0..1, see draw.c. `at`: row and column where the sheet of noise is cut."""
        h, w = light.shape[:2]; out = np.empty_like(light); look = np.array(look, np.float32); sheet = grain[at[0]:, at[1]:]
        self.lib.expose(floats(light), w, h, floats(glow), sheet.ctypes.data_as(F), 3 * grain.shape[1], floats(look), floats(out))
        return out

    def finish(self, picture, blurred, sharpen, faint):
        out = np.empty(picture.shape, np.uint8)
        self.lib.finish(floats(picture), floats(blurred), out.shape[0] * out.shape[1], sharpen, faint, out.ctypes.data_as(ctypes.POINTER(ctypes.c_uint8)))
        return out
