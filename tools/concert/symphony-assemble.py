# Assembles the symphony (tools/concert/symphony.js renders its parts): each part laid where the music of the one before ends (its tail
# ringing on under the next), a written join levelled to the end of the piece it leaves, three seconds of silence after each movement's
# last sound, the whole kept under -1 dBFS. Writes the four movements and the whole (WAV 24-bit, MP3) and a cue sheet.
#   python3 tools/concert/symphony-assemble.py [--mp3k 192]
import glob, json, os, subprocess, sys
import numpy as np, soundfile as sf, pyloudnorm as pyln
D = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'out', 'symphony'); SR = 48000
KBPS = sys.argv[sys.argv.index('--mp3k') + 1] if '--mp3k' in sys.argv else '192'
TITLES = {1: 'I. Overture: the commonwealth', 2: 'II. Exploration and conflict', 3: 'III. The long night', 4: 'IV. In state'}
meter = pyln.Meter(SR)
def lufs(x):
    try: v = meter.integrated_loudness(x)
    except Exception: return -70.0
    return v if np.isfinite(v) else -70.0
parts = []
for j in sorted(glob.glob(os.path.join(D, '[1-4]-*.json'))):
    m = json.load(open(j)); a, sr = sf.read(j[:-5] + '.wav', dtype='float64', always_2d=True); assert sr == SR
    if not m.get('cut', False):   # the render stops 7 s after the music: let the last of the tail fade instead of stopping (a click at a movement's end)
        f = min(len(a), 2 * SR); a[-f:] *= np.linspace(1, 0, f)[:, None] ** 2
    m['audio'] = a; m['name'] = os.path.basename(j)[:-5]; parts.append(m)
names = [p['name'] for p in parts]; assert len(names) == 18, ('missing parts', names)
movements, cues, t_whole = [], [], 0.0
for mv in (1, 2, 3, 4):
    ps = [p for p in parts if p['movement'] == mv]
    t, layout = 0.0, []
    for i, p in enumerate(ps):
        g = 1.0
        if p['seam'] and i > 0:   # a join enters at the level the piece before it left off
            q, qt = ps[i - 1], layout[-1][0]
            e0 = int((qt + q['music'] - 3) * SR); prev = None
            for (ot, pp, gg) in layout:
                if pp is q: prev = pp['audio'][max(0, e0 - int(ot * SR)):int((qt + q['music']) * SR) - int(ot * SR)] * gg
            a_in = p['audio'][:3 * SR]
            g = 10 ** (np.clip(lufs(prev) - lufs(a_in), -12, 12) / 20) if prev is not None and len(prev) > SR else 1.0
        layout.append((t, p, g)); t += p['music']
    n = int(max(ot * SR + len(pp['audio']) for ot, pp, gg in layout)) + 3 * SR
    buf = np.zeros((n, 2))
    for ot, pp, gg in layout:
        k = int(round(ot * SR)); buf[k:k + len(pp['audio'])] += pp['audio'] * gg
        cues.append({'movement': mv, 'part': pp['id'], 'seam': pp['seam'], 'gain_db': round(20 * np.log10(gg), 1), 'at': round(t_whole + ot, 2), 'in_movement': round(ot, 2), 'music': round(pp['music'], 1)})
    movements.append(buf); t_whole += n / SR
peak = max(np.abs(b).max() for b in movements); k = min(1.0, 10 ** (-1.0 / 20) / peak)
whole = np.concatenate(movements) * k
for i, b in enumerate(movements, 1):
    b = b * k; base = os.path.join(D, f'movement-{i}')
    sf.write(base + '.wav', b, SR, subtype='PCM_24')
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', base + '.wav', '-c:a', 'libmp3lame', '-b:a', KBPS + 'k', '-metadata', 'title=' + TITLES[i], '-metadata', 'album=The Commonwealth: a symphony from the score of Master of Orion: Reborn', base + '.mp3'], check=True)
    print(f'{TITLES[i]}: {len(b) / SR / 60:.1f} min, {lufs(b):.1f} LUFS, peak {20 * np.log10(np.abs(b).max()):.1f} dB')
sf.write(os.path.join(D, 'symphony.wav'), whole, SR, subtype='PCM_24')
subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', os.path.join(D, 'symphony.wav'), '-c:a', 'libmp3lame', '-b:a', '160k', '-metadata', 'title=The Commonwealth: a symphony', os.path.join(D, 'symphony.mp3')], check=True)
json.dump(cues, open(os.path.join(D, 'cues.json'), 'w'), indent=1)
print(f'whole: {len(whole) / SR / 60:.1f} min, {lufs(whole):.1f} LUFS, peak {20 * np.log10(np.abs(whole).max()):.1f} dB (gain {20 * np.log10(k):+.1f} dB)')
for c in cues: print(f"  {int(c['at'] // 60):2d}:{c['at'] % 60:04.1f}  {'  join ' if c['seam'] else ''}{c['part']}  ({c['music']} s{', join level %+.1f dB' % c['gain_db'] if c['seam'] else ''})")
