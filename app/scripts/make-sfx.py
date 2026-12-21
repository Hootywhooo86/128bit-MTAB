#!/usr/bin/env python3
"""
Makes the app's 8-bit sound effects (assets/sfx/*.wav): square / triangle / noise
blips like an old console, mono 22 kHz 8-bit, quiet, all well under a second.

    python3 scripts/make-sfx.py

Python standard library only (wave + math). Re-run after changing a sound; the
WAVs are committed so the app build never needs Python.
"""
import math
import os
import random
import struct
import wave

RATE = 22050
VOLUME = 0.28  # quiet: these sit under whatever the phone is already doing
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'assets', 'sfx')

random.seed(128)


def square(phase, duty=0.5):
    return 1.0 if (phase % 1.0) < duty else -1.0


def triangle(phase):
    p = phase % 1.0
    return 4 * p - 1 if p < 0.5 else 3 - 4 * p


def noise(_phase):
    return random.uniform(-1, 1)


WAVES = {'square': square, 'triangle': triangle, 'noise': noise}


def note(freq, ms, wave_='square', duty=0.5, slide=0.0, vol=1.0, decay=True):
    """One note: `slide` glides the pitch by that many Hz over the note."""
    n = int(RATE * ms / 1000)
    fn = WAVES[wave_]
    out, phase = [], 0.0
    for i in range(n):
        t = i / n
        f = freq + slide * t
        phase += f / RATE
        s = fn(phase, duty) if wave_ == 'square' else fn(phase)
        # Short attack, then a linear (chip-style) fade so nothing clicks.
        env = min(1.0, i / (RATE * 0.003))
        if decay:
            env *= 1.0 - t
        else:
            env *= min(1.0, (n - i) / (RATE * 0.008))
        out.append(s * env * vol)
    return out


def rest(ms):
    return [0.0] * int(RATE * ms / 1000)


def seq(*parts):
    out = []
    for p in parts:
        out.extend(p)
    return out


def write(name, samples):
    path = os.path.join(OUT, name + '.wav')
    with wave.open(path, 'wb') as w:
        w.setnchannels(1)
        w.setsampwidth(1)  # 8-bit unsigned, true to the style and tiny
        w.setframerate(RATE)
        frames = bytes(
            max(0, min(255, int(128 + 127 * VOLUME * max(-1.0, min(1.0, s))))) for s in samples
        )
        w.writeframes(frames)
    return os.path.getsize(path)


# Note frequencies (Hz).
C5, E5, G5, A5, B5 = 523.25, 659.25, 783.99, 880.0, 987.77
C6, D6, E6, G6 = 1046.5, 1174.66, 1318.51, 1567.98

SOUNDS = {
    # A crisp menu blip.
    'tap': note(1760, 55, 'square', duty=0.25),
    # Two notes stepping down: going back.
    'back': seq(note(988, 40, 'square', duty=0.25), note(659, 60, 'square', duty=0.25)),
    # Switch on: rising chirp. Switch off: falling.
    'toggle-on': note(660, 70, 'square', duty=0.125, slide=660),
    'toggle-off': note(1320, 70, 'square', duty=0.125, slide=-660),
    # Book / episode complete: a short major fanfare.
    'success': seq(
        note(C5, 60, 'square', decay=False, vol=0.8),
        note(E5, 60, 'square', decay=False, vol=0.8),
        note(G5, 60, 'square', decay=False, vol=0.8),
        note(C6, 200, 'square', duty=0.25),
    ),
    # Level up: quick climbing arpeggio with a triangle bass under the last note.
    'level-up': seq(
        note(G5, 50, 'square', duty=0.25, decay=False, vol=0.8),
        note(B5, 50, 'square', duty=0.25, decay=False, vol=0.8),
        note(D6, 50, 'square', duty=0.25, decay=False, vol=0.8),
        note(G6, 50, 'square', duty=0.25, decay=False, vol=0.8),
        [a + b for a, b in zip(note(G6, 200, 'square', duty=0.25, vol=0.7), note(196, 200, 'triangle', vol=0.6))],
    ),
    # Error: low buzzy double "nope".
    'error': seq(note(196, 90, 'square', duty=0.5, slide=-40), rest(30), note(147, 140, 'square', duty=0.5, slide=-30)),
    # Notification: a bright two-note ding.
    'notification': seq(note(E6, 70, 'square', duty=0.25, decay=False, vol=0.8), note(A5 * 2, 180, 'triangle')),
}


def main():
    os.makedirs(OUT, exist_ok=True)
    total = 0
    for name, samples in SOUNDS.items():
        size = write(name, samples)
        total += size
        print(f'{name:14s} {len(samples) * 1000 // RATE:4d} ms  {size:6d} B')
    print(f'total {total} B')


if __name__ == '__main__':
    main()
