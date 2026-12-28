"""
Draws the app's pixel icons (24x24, lit from the top left) into assets/icons and writes
src/components/pixel-icon-art.ts. Run from app/: python3 scripts/make-icons.py

An icon is a set of cells built from simple shapes. The light and shade are stored as
transparency on white, so one image can be tinted any colour.
"""
import math, os, struct, zlib

N = 24
CELLS = [(x, y) for y in range(N) for x in range(N)]
cells = lambda on: {(x, y) for x, y in CELLS if on(x + .5, y + .5)}

# --- Shapes (coordinates run 0..24) ---
D = lambda cx, cy, r: cells(lambda x, y: math.hypot(x - cx, y - cy) <= r)
O = lambda cx, cy, r, w=2: D(cx, cy, r) - D(cx, cy, r - w)
R = lambda x0, y0, x1, y1: cells(lambda x, y: x0 < x < x1 and y0 < y < y1)

def RR(x0, y0, x1, y1, c=1):
    """A box with its corners stepped off."""
    return cells(lambda x, y: x0 < x < x1 and y0 < y < y1 and min(x - x0, x1 - x) + min(y - y0, y1 - y) > c)

def F(x0, y0, x1, y1, w=2, c=1):
    return RR(x0, y0, x1, y1, c) - R(x0 + w, y0 + w, x1 - w, y1 - w)

def P(*pts):
    def inside(x, y):
        hit = False
        for (ax, ay), (bx, by) in zip(pts, pts[1:] + pts[:1]):
            if (ay > y) != (by > y) and x < (bx - ax) * (y - ay) / (by - ay) + ax:
                hit = not hit
        return hit
    return cells(inside)

def L(x0, y0, x1, y1, w=2.6):
    def near(x, y):
        dx, dy = x1 - x0, y1 - y0
        t = max(0, min(1, ((x - x0) * dx + (y - y0) * dy) / ((dx * dx + dy * dy) or 1)))
        return math.hypot(x - x0 - t * dx, y - y0 - t * dy) <= w / 2
    return cells(near)

move = lambda s, dx, dy: {(x + dx, y + dy) for x, y in s if 0 <= x + dx < N and 0 <= y + dy < N}
mir = lambda s: {(N - 1 - x, y) for x, y in s}
flip = lambda s: {(x, N - 1 - y) for x, y in s}
turn = lambda s: {(y, x) for x, y in s}  # across the diagonal: right becomes down
AROUND = [(dx, dy) for dx in (-1, 0, 1) for dy in (-1, 0, 1)]
grow = lambda s, n=1: s if not n else grow({(x + a, y + b) for x, y in s for a, b in AROUND}, n - 1)
shrink = lambda s, n=1: s if not n else shrink({(x, y) for x, y in s if all((x + a, y + b) in s for a, b in AROUND[1::2])}, n - 1)
line = lambda s, n=2: s - shrink(s, n)
on = lambda base, top, gap=1: (base - grow(top, gap)) | top  # top over base with a gap round it

def spikes(cx, cy, n, r, inner, start=-90):
    return P(*[(cx + (r if i % 2 == 0 else inner) * math.cos(math.radians(start + i * 180 / n)),
                cy + (r if i % 2 == 0 else inner) * math.sin(math.radians(start + i * 180 / n))) for i in range(2 * n)])

I = {}
def pair(name, solid, outline=None):
    I[name] = solid
    I[name + '-outline'] = outline if outline is not None else line(solid)

# --- Transport ---
I['play'] = P((5, 1), (22, 12), (5, 23))
I['pause'] = RR(4, 2, 10, 22) | RR(14, 2, 20, 22)
tri = P((2, 3), (12.5, 12), (2, 21))
I['play-forward'] = tri | move(tri, 10, 0)
I['play-back'] = mir(I['play-forward'])
I['play-skip-forward'] = P((3, 2), (17, 12), (3, 22)) | R(18, 3, 21, 21)
I['play-skip-back'] = mir(I['play-skip-forward'])

# --- Arrows ---
I['chevron-forward'] = L(8, 4, 16, 12, 3.6) | L(16, 12, 8, 20, 3.6)
I['chevron-back'] = mir(I['chevron-forward'])
I['chevron-down'] = turn(I['chevron-forward'])
I['chevron-up'] = flip(I['chevron-down'])
I['arrow-forward'] = R(3, 10, 19, 14) | L(13, 5, 20, 12, 3.6) | L(20, 12, 13, 19, 3.6)
I['arrow-back'] = mir(I['arrow-forward'])
I['arrow-down'] = turn(I['arrow-forward'])
I['arrow-up'] = flip(I['arrow-down'])
small_down = R(11, 6, 13, 16) | L(7.5, 12, 12, 16.5) | L(16.5, 12, 12, 16.5)
I['arrow-down-circle'] = D(12, 12, 11) - small_down
half = R(3, 6, 19, 9) | L(16, 3.5, 20, 7.5, 3) | L(20, 7.5, 16, 11.5, 3)
I['swap-horizontal'] = half | mir(flip(half))
I['swap-vertical'] = turn(I['swap-horizontal'])
ring = O(12, 12, 10, 3)
I['refresh'] = (O(12, 13, 10, 2.8) - R(13, 0, 24, 12)) | P((12, 0), (19, 5), (12, 10))
top = {(x, y) for x, y in ring if y < 9 and not (x < 5 and y > 6)} | P((14, 8), (24, 8), (19, 14))
I['sync'] = top | mir(flip(top))

# --- Marks ---
tick = L(4, 13, 9.5, 18.5, 3.8) | L(9.5, 18.5, 20.5, 6, 3.8)
tick_s = L(7, 12.5, 10.5, 16, 2.8) | L(10.5, 16, 17, 8.5, 2.8)
cross = L(5, 5, 19, 19, 3.8) | L(19, 5, 5, 19, 3.8)
cross_s = L(8, 8, 16, 16, 2.8) | L(16, 8, 8, 16, 2.8)
plus_s = R(11, 7, 13, 17) | R(7, 11, 17, 13)
disc = D(12, 12, 11)
hoop = O(12, 12, 11, 2)
I['checkmark'] = tick
pair('checkmark-circle', disc - tick_s, hoop | tick_s)
I['close'] = cross
I['close-circle'] = disc - cross_s
I['add'] = RR(10, 3, 14, 21, 0) | RR(3, 10, 21, 14, 0)
I['add-circle-outline'] = hoop | plus_s
I['remove-circle-outline'] = hoop | R(7, 11, 17, 13)
I['information-circle'] = disc - R(11, 6, 13, 8) - R(11, 10, 13, 18)
I['radio-button-on'] = hoop | D(12, 12, 6)
I['checkbox'] = RR(2, 2, 22, 22) - tick_s
I['square-outline'] = F(2, 2, 22, 22)
I['compass-outline'] = hoop | (P((18, 6), (14.5, 14.5), (6, 18), (9.5, 9.5)) - D(12, 12, 1.5))
pair('bookmark', P((5, 2), (19, 2), (19, 23), (12, 16.5), (5, 23)))
pair('heart', D(7, 8.3, 5.6) | D(17, 8.3, 5.6) | P((2, 10.5), (22, 10.5), (12, 22)))
pair('star', spikes(12, 13, 5, 12, 5.2))

# --- Things ---
page = P((1, 4), (9, 4), (11, 6), (11, 21), (9, 19), (1, 19))
pair('book', (page | mir(page)) - R(3, 8, 8, 9) - R(3, 12, 8, 13) - R(16, 8, 21, 9) - R(16, 12, 21, 13),
     line(page) | mir(line(page)))
pegs = R(6, 1, 9, 6) | R(15, 1, 18, 6)
dots = R(6, 13, 8, 15) | R(11, 13, 13, 15) | R(16, 13, 18, 15) | R(6, 17, 8, 19) | R(11, 17, 13, 19)
pair('calendar', on(RR(2, 3, 22, 22), pegs) - R(4, 9, 20, 10) - dots, on(F(2, 3, 22, 22) | R(4, 8, 20, 10), pegs) | dots)
band = {(x, y) for x, y in O(12, 12, 11, 3) if y < 13}
pair('headset', band | RR(1, 12, 8, 22) | RR(16, 12, 23, 22), {(x, y) for x, y in O(12, 12, 11, 2) if y < 13} | F(1, 12, 8, 22) | F(16, 12, 23, 22))
pair('search', O(10, 10, 9, 3) | L(17, 17, 21, 21, 4), O(10, 10, 9, 2) | L(16.5, 16.5, 21.5, 21.5, 2.8))
rack = RR(2, 2, 22, 8) | RR(2, 9, 22, 15) | RR(2, 16, 22, 22)
lights = {c for y in (4, 11, 18) for c in R(5, y, 7, y + 2) | R(8, y, 10, y + 2)}
pair('server', rack - lights, F(2, 2, 22, 11) | F(2, 13, 22, 22) | R(6, 6, 8, 7) | R(6, 17, 8, 18) | R(10, 6, 14, 7) | R(10, 17, 14, 18))
gear = D(12, 12, 8.6) | R(9.9, 1, 14.1, 23) | R(1, 9.9, 23, 14.1) | L(5, 5, 19, 19, 4.4) | L(19, 5, 5, 19, 4.4)
pair('settings', gear - D(12, 12, 3.7), line(gear) | O(12, 12, 4, 2))
bin_ = P((4, 8), (20, 8), (19, 23), (5, 23))
lid = R(2, 4, 22, 7) | F(8, 1, 16, 7, 2, 1)
pair('trash', lid | (bin_ - R(8, 11, 10, 20) - R(14, 11, 16, 20)), R(2, 5, 22, 7) | F(8, 1, 16, 7, 2, 1) | line(bin_) | R(9, 11, 10, 19) | R(14, 11, 15, 19))
pair('albums', R(6, 2, 18, 4) | R(4, 6, 20, 8) | RR(2, 10, 22, 22), R(6, 2, 18, 4) | R(4, 6, 20, 8) | F(2, 10, 22, 22))
cloud = D(7, 13, 5.6) | D(13.5, 9.5, 6.6) | D(18.5, 13.8, 4.8) | R(6, 13, 19, 18.6)
I['cloud-outline'] = line(cloud)
cloud_up = move(cloud, 0, -2)
get = R(11, 10, 13, 21) | L(7.5, 17.5, 12, 22, 2.8) | L(16.5, 17.5, 12, 22, 2.8)
put = R(11, 13, 13, 23) | L(7.5, 15.5, 12, 11, 2.8) | L(16.5, 15.5, 12, 11, 2.8)
pair('cloud-download', on(cloud_up, get), on(line(cloud_up), get))
I['cloud-upload-outline'] = on(line(cloud_up), put)
I['moon'] = D(11, 13, 10.5) - D(16.5, 8.5, 8.8)
rss = lambda r: {(x, y) for x, y in O(3, 21, r, 3.2) if x >= 3 and y < 21}
I['logo-rss'] = D(6, 18, 3) | rss(12) | rss(18.4)
I['download'] = R(10.5, 2, 13.5, 14) | L(6.5, 10, 12, 15.5, 3.2) | L(17.5, 10, 12, 15.5, 3.2) | R(3, 19, 21, 22) | R(3, 16, 5, 22) | R(19, 16, 21, 22)
I['apps-outline'] = F(2, 2, 11, 11) | F(13, 2, 22, 11) | F(2, 13, 11, 22) | F(13, 13, 22, 22)
I['battery-charging-outline'] = F(1, 6, 21, 18) | R(21, 10, 23, 14) | P((13, 8), (6, 12.5), (10, 12.5), (9, 16.5), (16, 11.5), (12, 11.5))
I['cafe'] = P((3, 8), (17, 8), (17, 14), (14, 19), (6, 19), (3, 14)) | F(15, 9, 22, 16) | R(2, 20, 18, 22) | L(7, 2, 7, 5, 2) | L(12, 2, 12, 5, 2)
body = P((1, 12), (4, 11), (8, 5), (16, 5), (20, 11), (23, 12), (23, 18), (1, 18)) - P((9, 7), (11, 7), (11, 11), (6.5, 11)) - P((13, 7), (15, 7), (17.5, 11), (13, 11))
I['car-sport'] = on(body, D(6.5, 18, 3.2) | D(17.5, 18, 3.2)) - D(6.5, 18, 1) - D(17.5, 18, 1)
I['color-palette'] = D(12, 12, 11) - D(18.5, 19.5, 5) - D(6, 14, 1.5) - D(7, 8, 1.5) - D(13, 5, 1.5) - D(18, 9, 1.5)
I['copy'] = on(F(8, 1, 22, 16), RR(2, 7, 16, 23)) - R(5, 11, 13, 12) - R(5, 14, 13, 15) - R(5, 17, 10, 18)
pencil = L(10.5, 13.5, 19.5, 4.5, 4.6) | P((7, 17), (8, 12), (12, 16))
I['create'] = on(F(2, 4, 20, 22), pencil)
I['extension-puzzle'] = (R(2, 7, 17, 22) | D(9.5, 5, 3.2) | D(19, 14.5, 3.2)) - D(2.5, 14.5, 2.4) - D(9.5, 21.5, 2.4)
I['eye-off-outline'] = on(line(D(12, 17.5, 13) & D(12, 6.5, 13)) | D(12, 12, 3.2), L(4, 2, 20, 22, 2.2))
strip = {c for y in (5, 9, 13, 17) for c in R(4, y, 6, y + 2) | R(18, y, 20, y + 2)}
I['film-outline'] = (RR(2, 2, 22, 22) - R(8, 4, 16, 11) - R(8, 13, 16, 20)) - strip
I['folder'] = P((1, 4), (9, 4), (12, 7), (23, 7), (23, 21), (1, 21)) - R(3, 10, 21, 11)
penta = lambda r: [(12 + r * math.cos(math.radians(-90 + 72 * i)), 12 + r * math.sin(math.radians(-90 + 72 * i))) for i in range(5)]
I['football-outline'] = hoop | P(*penta(4.8)) | {c for a, b in zip(penta(4), penta(10)) for c in L(*a, *b, 1.9)}
for a in penta(11.4):
    I['football-outline'] |= {c for c in D(*a, 3) if c in disc}
I['git-branch-outline'] = O(6, 5, 4) | O(6, 19, 4) | O(18, 7, 4) | R(5, 8, 7, 16) | L(18, 10, 17, 13, 2.2) | L(17, 13, 7, 15, 2.2)
I['library'] = (RR(2, 2, 7, 22, 0) - R(3, 5, 6, 7)) | (RR(8, 5, 13, 22, 0) - R(9, 17, 12, 19)) | (P((14, 5), (18, 4), (23, 21), (19, 22)))
I['link'] = line(L(6.5, 17.5, 10, 14, 9.6)) | line(L(14, 10, 17.5, 6.5, 9.6)) | L(9.5, 14.5, 14.5, 9.5, 2.4)
I['list'] = {c for y in (4, 10, 16) for c in R(2, y, 6, y + 4) | R(9, y + 1, 22, y + 3)}
I['log-out'] = (F(2, 2, 14, 22) - R(11, 7, 15, 17)) | R(8, 11, 20, 13) | L(17, 7.5, 21, 12, 2.8) | L(21, 12, 17, 16.5, 2.8)
I['mic-outline'] = line(L(12, 6, 12, 10, 9)) | {(x, y) for x, y in O(12, 11, 9, 2) if y > 10} | R(11, 19, 13, 23) | R(7, 21, 17, 23)
bell = D(12, 9, 7) | R(5, 9, 19, 17) | R(3, 16, 21, 19) | R(11, 1, 13, 3)
I['notifications-outline'] = line(bell) | RR(9, 20, 15, 23)
I['open-outline'] = (F(2, 5, 19, 22) - R(11, 3, 21, 13)) | L(10, 14, 20, 4, 2.8) | R(14, 2, 22, 4) | R(20, 2, 22, 10)
face = D(12, 9, 4) | {(x, y) for x, y in D(12, 22, 7.5) if (x, y) in D(12, 12, 9.4)}
I['person-circle'] = disc - face
I['person-outline'] = O(12, 7, 5.6) | line({(x, y) for x, y in D(12, 23, 9.6) if y < 23})
I['phone-portrait-outline'] = F(5, 1, 19, 23) | R(10, 18, 14, 20)
waves = {(x, y) for x, y in O(12, 12, 7.4, 2.2) | O(12, 12, 12, 2.4) if abs(y - 11.5) < abs(x - 11.5) * .95}
I['radio'] = D(12, 12, 2.9) | waves
I['save'] = P((2, 2), (18, 2), (22, 6), (22, 22), (2, 22)) - R(7, 4, 15, 9) - R(6, 13, 18, 20) | R(12, 4, 14, 8) | R(8, 15, 16, 16) | R(8, 17, 16, 18)
I['sparkles-outline'] = spikes(9.5, 13.5, 4, 10, 3) | spikes(19, 5, 4, 5, 1.6)
I['stats-chart'] = RR(2, 12, 7, 22) | RR(9, 3, 15, 22) | RR(17, 8, 22, 22)
I['tv-outline'] = F(1, 6, 23, 20) | L(12, 6, 7, 1.5, 2.2) | L(12, 6, 17, 1.5, 2.2) | R(6, 21, 18, 23)
pad = D(6.5, 14.5, 6) | D(17.5, 14.5, 6) | R(6, 7, 18, 16)
I['game-controller'] = pad - R(6, 10, 8, 16) - R(4, 12, 10, 14) - D(18, 11, 1.4) - D(15, 14.4, 1.4)
I['key'] = O(7, 12, 6, 3) | R(12, 10.9, 23, 14) | R(16, 14, 18, 17) | R(20, 14, 23, 18)
house = P((12, 1), (23, 12), (20, 12), (20, 22), (4, 22), (4, 12), (1, 12))
I['home-outline'] = line(house) | R(10, 14, 14, 22)

# --- Light and shade, then PNG ---
LIGHT, FACE, SHADE = 255, 214, 138

def shade(s):
    def level(x, y):
        lit = (x, y - 1) not in s or (x - 1, y) not in s
        dark = (x, y + 1) not in s or (x + 1, y) not in s
        return FACE if lit == dark else LIGHT if lit else SHADE
    return [[level(x, y) if (x, y) in s else 0 for x in range(N)] for y in range(N)]

def png(path, grid, k):
    chunk = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d))
    rows = b''.join((b'\0' + b''.join(bytes((255, a)) * k for a in row)) * k for row in grid)
    with open(path, 'wb') as f:  # grey + alpha
        f.write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', N * k, N * k, 8, 4, 0, 0, 0))
                + chunk(b'IDAT', zlib.compress(rows, 9)) + chunk(b'IEND', b''))

# Drawn big (car mode, the player's Play): these get a sharper copy too.
BIG = ['play', 'pause', 'play-forward', 'play-back', 'play-skip-forward', 'play-skip-back', 'close']

if __name__ == '__main__':
    out = 'assets/icons'
    os.makedirs(out, exist_ok=True)
    for name, s in I.items():
        png(f'{out}/{name}.png', shade(s), 4)
        if name in BIG:
            png(f'{out}/{name}-big.png', shade(s), 16)
    req = lambda n: f"require('../../assets/icons/{n}.png')"
    with open('src/components/pixel-icon-art.ts', 'w') as f:
        f.write('/** Made by scripts/make-icons.py: the pixel icons as images. Change them there. */\n')
        f.write('export const ICONS = {\n' + ''.join(f"  '{n}': {req(n)} as number,\n" for n in sorted(I)) + '};\n\n')
        f.write('/** Sharper copies for icons drawn big. */\n')
        f.write('export const BIG_ICONS: Partial<Record<keyof typeof ICONS, number>> = {\n' + ''.join(f"  '{n}': {req(n + '-big')} as number,\n" for n in BIG) + '};\n')
    print(len(I), 'icons')
