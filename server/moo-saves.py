#!/usr/bin/env python3
# Save server and password gate for Master of Orion — Reborn. Python 3.8+, standard library only.
#
#   python3 server/moo-saves.py [--config /etc/moogenesis/moo.conf]          # behind nginx / Caddy (see deploy/)
#   python3 server/moo-saves.py --dev [--static .] [--listen 127.0.0.1:8765]  # local play: also serves the game files
#
# The web server asks GET /api/auth before serving any game file (nginx auth_request / Caddy forward_auth):
# 204 = let it through, 401 = show the password page instead. Saves are opaque blobs (the browser gzips them),
# one .slot file containing a JSON header line and the original bytes. No accounts, no versioning: a convenience store.
#
# Config file: `key = value` lines, `#` starts a comment line (only at the start, so a password may contain #).
# Re-read whenever it changes, no restart needed.
#   password = moopassword     (blank `password =` turns the gate off; a missing key means this default)
#   listen = 127.0.0.1:8766
#   data_dir = /var/lib/moogenesis
#   max_save_kb = 4096
#   admin_password =           (the /admin activity panel's own password; blank or missing = the panel is off)
#   activity_days = 365        (how long the visit log at /admin keeps sessions and login attempts)
#
# Activity log (data_dir/activity.db, SQLite): a session per visitor IP, opened by a page load or a heartbeat from the game
# (POST /api/ping, sent once a minute while the tab is visible and the player has touched the mouse / keys / screen in the
# last few minutes). A session ends after SESSION_GAP of silence; its play time adds up only the minutes with heartbeats.
# Login attempts are logged too. /admin shows it all, behind admin_password (a cookie of its own, scoped to /admin).
import argparse
import csv
import hashlib
import hmac
import html
import io
import json
import mimetypes
import os
import posixpath
import re
import secrets
import sqlite3
import sys
import threading
import time
import urllib.parse
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

DEFAULTS = {'password': 'moopassword', 'listen': '127.0.0.1:8766', 'data_dir': '/var/lib/moogenesis', 'max_save_kb': '4096',
            'admin_password': '', 'activity_days': '365'}
COOKIE = 'moo_auth'
ADMIN_COOKIE = 'moo_admin'
ADMIN_COOKIE_DAYS = 7
SESSION_GAP = 30 * 60          # this long without a page load or heartbeat from an IP starts a new session
PING_CREDIT = 150              # a heartbeat credits the time since the previous one as play time, up to this many seconds
                               # (the game pings every 60 s while played, so a longer silence was the player away)
COOKIE_DAYS = 30
SLOT_RE = re.compile(r'^[a-z0-9][a-z0-9_-]{0,23}$')
OPEN_FILES, OPEN_DIRS = ('/version.txt', '/manifest.webmanifest'), ('/.well-known/', '/assets/icons/')    # never gated: health checks, certificate renewal, and the install manifest + icons (browsers fetch them without cookies)
MAX_META = 4096


class Config:
    """key = value file, re-read when its mtime changes. CLI overrides win."""

    def __init__(self, path, overrides):
        self.path, self.overrides, self.lock = path, overrides, threading.Lock()
        self.stamp, self.values = object(), dict(DEFAULTS)    # sentinel: the first reload() always reads
        self.reload()

    def reload(self):
        try:
            st = os.stat(self.path) if self.path else None
            stamp = (st.st_mtime_ns, st.st_size) if st else None
        except OSError:
            stamp = None
        with self.lock:
            if stamp == self.stamp:
                return
            values = dict(DEFAULTS)
            if stamp:
                try:
                    with open(self.path, encoding='utf-8') as f:
                        for line in f:
                            line = line.strip()
                            if line.startswith('#') or '=' not in line:
                                continue
                            k, v = line.split('=', 1)
                            values[k.strip().lower()] = v.strip()
                except OSError as e:
                    log('cannot read %s: %s (using defaults)' % (self.path, e))
            values.update(self.overrides)
            self.values, self.stamp = values, stamp

    def __getitem__(self, k):
        self.reload()
        return self.values[k]


def log(msg):
    sys.stderr.write('[moo-saves] %s\n' % msg)
    sys.stderr.flush()


def read_secret(data_dir, create=True):
    """Per-install key for the login cookie, created on first use."""
    path = os.path.join(data_dir, 'secret')
    try:
        with open(path, encoding='ascii') as f:
            s = f.read().strip()
            if len(s) >= 32:
                return s.encode()
    except OSError:
        pass
    if not create:
        return None
    os.makedirs(data_dir, exist_ok=True)
    s = secrets.token_hex(32)
    fd = os.open(path + '.tmp', os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, 'w') as f:
        f.write(s + '\n')
    os.replace(path + '.tmp', path)
    return s.encode()


def write_atomic(path, data):
    tmp = '%s.tmp.%d.%d' % (path, os.getpid(), threading.get_ident())
    try:
        with open(tmp, 'wb') as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    finally:
        try:
            os.remove(tmp)
        except FileNotFoundError:
            pass


# A reader holds one file descriptor across both fields, even if another request
# replaces the slot. Legacy pairs are read-only until explicit deletion.
def read_slot(directory, slot, header_only=False):
    base = os.path.join(directory, slot)
    try:
        stream = open(base + '.slot', 'rb')
    except FileNotFoundError:
        with open(base + '.json', encoding='utf-8') as f:
            info = json.load(f)
        with open(base + '.save', 'rb') as f:
            return info, None if header_only else f.read()
    with stream:
        info = json.loads(stream.readline())
        if os.fstat(stream.fileno()).st_size - stream.tell() != info['bytes']:
            raise ValueError('incomplete save')
        return info, None if header_only else stream.read()


def make_token(secret, password):
    return hmac.new(secret, b'moo-auth:' + password.encode('utf-8'), hashlib.sha256).hexdigest()


def make_admin_token(secret, password):
    return hmac.new(secret, b'moo-admin:' + password.encode('utf-8'), hashlib.sha256).hexdigest()


RACES = {'human': 'Human', 'mrrshan': 'Mrrshan', 'silicoid': 'Silicoid', 'sakkra': 'Sakkra', 'psilon': 'Psilon',
         'alkari': 'Alkari', 'klackon': 'Klackon', 'bulrathi': 'Bulrathi', 'meklar': 'Meklar', 'darlok': 'Darlok'}
SIZES = ('small', 'medium', 'large', 'huge', 'colossal')
DIFFICULTIES = ('simple', 'easy', 'average', 'hard', 'impossible')


def clean_game(body):
    """The game snapshot a heartbeat carries ({g, race, turn, size, diff, opp, out}), checked field by field; None if absent or malformed."""
    try:
        j = json.loads(body.decode('utf-8')) if body else None
    except (ValueError, UnicodeDecodeError):
        return None
    if not isinstance(j, dict) or not re.match(r'^[0-9a-f]{1,16}$', str(j.get('g') or '')):
        return None
    num = lambda v, hi: int(v) if isinstance(v, (int, float)) and not isinstance(v, bool) and 0 <= v <= hi else None
    pick = lambda v, ok: v if v in ok else ('other' if v else None)
    turn = num(j.get('turn'), 100000)
    if turn is None:
        return None
    return {'g': j['g'], 'race': pick(j.get('race'), RACES), 'turn': turn, 'size': pick(j.get('size'), SIZES),
            'diff': pick(j.get('diff'), DIFFICULTIES), 'opp': num(j.get('opp'), 9), 'out': j.get('out') if j.get('out') in ('won', 'lost') else None}


class Activity:
    """Visit log in data_dir/activity.db. One connection shared by every thread behind a lock; each call is a short transaction.
    Never lets a failure reach the caller: the log is a convenience, the game must keep working without it."""

    SCHEMA = '''
    CREATE TABLE IF NOT EXISTS sessions (
        id INTEGER PRIMARY KEY, ip TEXT NOT NULL, ua TEXT, started REAL NOT NULL, last_seen REAL NOT NULL,
        play_seconds REAL NOT NULL DEFAULT 0, pings INTEGER NOT NULL DEFAULT 0, loads INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS sessions_ip ON sessions (ip, last_seen);
    CREATE INDEX IF NOT EXISTS sessions_started ON sessions (started);
    CREATE TABLE IF NOT EXISTS session_games (
        session_id INTEGER NOT NULL, game TEXT NOT NULL, race TEXT, size TEXT, difficulty TEXT, opponents INTEGER,
        first_turn INTEGER, last_turn INTEGER, first_seen REAL, last_seen REAL, play_seconds REAL NOT NULL DEFAULT 0, outcome TEXT,
        PRIMARY KEY (session_id, game));
    CREATE TABLE IF NOT EXISTS logins (ts REAL NOT NULL, ip TEXT NOT NULL, ua TEXT, ok INTEGER NOT NULL, kind TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS logins_ts ON logins (ts);
    '''

    def __init__(self, data_dir, keep_days):
        self.lock, self.db, self.keep_days, self.pruned = threading.Lock(), None, keep_days, 0
        try:
            os.makedirs(data_dir, exist_ok=True)
            self.db = sqlite3.connect(os.path.join(data_dir, 'activity.db'), check_same_thread=False, isolation_level=None, timeout=5)
            self.db.execute('PRAGMA journal_mode=WAL')
            self.db.executescript(self.SCHEMA)
        except (sqlite3.Error, OSError) as e:
            log('activity log off: %r' % e)
            self.db = None

    def _run(self, fn):
        if not self.db:
            return None
        with self.lock:
            try:
                return fn(self.db)
            except sqlite3.Error as e:
                log('activity log: %r' % e)
                return None

    def touch(self, ip, ua, kind, game=None):
        """kind 'load' (the game's page was fetched) or 'ping' (a heartbeat while it is being played; game = clean_game() of its body)."""
        now = time.time()

        def fn(db):
            db.execute('BEGIN IMMEDIATE')
            try:
                row = db.execute('SELECT id, last_seen FROM sessions WHERE ip = ? AND last_seen >= ? ORDER BY last_seen DESC LIMIT 1',
                                 (ip, now - SESSION_GAP)).fetchone()
                if row:
                    sid, credit = row[0], (min(max(now - row[1], 0), PING_CREDIT) if kind == 'ping' else 0)
                    db.execute('UPDATE sessions SET last_seen = ?, play_seconds = play_seconds + ?, pings = pings + ?, loads = loads + ?, '
                               'ua = COALESCE(?, ua) WHERE id = ?', (now, credit, int(kind == 'ping'), int(kind == 'load'), ua, sid))
                else:
                    credit = 0
                    sid = db.execute('INSERT INTO sessions (ip, ua, started, last_seen, pings, loads) VALUES (?, ?, ?, ?, ?, ?)',
                                     (ip, ua, now, now, int(kind == 'ping'), int(kind == 'load'))).lastrowid
                if game:
                    # play time goes to the game that was open at the end of the interval (a minute at most)
                    db.execute('INSERT INTO session_games (session_id, game, race, size, difficulty, opponents, first_turn, last_turn, first_seen, last_seen, outcome) '
                               'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (session_id, game) DO UPDATE SET '
                               'last_turn = MAX(last_turn, excluded.last_turn), first_turn = MIN(first_turn, excluded.first_turn), last_seen = excluded.last_seen, '
                               'play_seconds = play_seconds + ?, outcome = COALESCE(excluded.outcome, outcome), race = excluded.race',
                               (sid, game['g'], game['race'], game['size'], game['diff'], game['opp'], game['turn'], game['turn'], now, now, game['out'], credit))
                db.execute('COMMIT')
            except Exception:
                db.execute('ROLLBACK')
                raise
            if now - self.pruned > 3600:
                self.pruned = now
                cut = now - self.keep_days() * 86400
                db.execute('DELETE FROM sessions WHERE last_seen < ?', (cut,))
                db.execute('DELETE FROM session_games WHERE session_id NOT IN (SELECT id FROM sessions)')
                db.execute('DELETE FROM logins WHERE ts < ?', (cut,))
        self._run(fn)

    def login(self, ip, ua, ok, kind):
        self._run(lambda db: db.execute('INSERT INTO logins (ts, ip, ua, ok, kind) VALUES (?, ?, ?, ?, ?)', (time.time(), ip, ua, int(ok), kind)))

    def query(self, sql, args=()):
        return self._run(lambda db: db.execute(sql, args).fetchall()) or []

    def clear(self):
        self._run(lambda db: db.executescript('DELETE FROM sessions; DELETE FROM session_games; DELETE FROM logins;'))


LOGIN_PAGE = '''<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Master of Orion</title>
<style>
  :root { color-scheme: dark; }
  html, body { height: 100%; margin: 0; }
  body { display: grid; place-items: center; background: radial-gradient(ellipse at 50% 30%, #1d2560, #070a1c 70%); color: #efe6cf;
         font: 16px/1.4 "IBM Plex Sans Condensed", "Segoe UI", system-ui, sans-serif; }
  form { width: min(22rem, calc(100vw - 2rem)); box-sizing: border-box; padding: 2rem 1.8rem 1.8rem; background: rgba(12, 18, 48, .92); border: 1px solid #8a6d3b;
         box-shadow: 0 1rem 3rem rgba(0,0,0,.5), inset 0 0 2rem rgba(241, 213, 143, .06); }
  h1 { margin: 0 0 .3rem; font: 400 1.7rem/1.1 "Marcellus SC", Georgia, serif; letter-spacing: .04em; color: #f1d58f; text-align: center; }
  p { margin: 0 0 1.3rem; color: #a9b0cf; text-align: center; font-size: .95rem; }
  input { box-sizing: border-box; width: 100%; padding: .65rem .75rem; border: 1px solid #8a6d3b; background: #0a0f2a; color: #efe6cf; font: inherit; outline: none; }
  input:focus { border-color: #f1d58f; box-shadow: 0 0 0 2px rgba(241, 213, 143, .25); }
  button { width: 100%; margin-top: .9rem; padding: .6rem; border: 0; background: linear-gradient(180deg, #f1d58f, #b48a45); color: #1a1406; cursor: pointer;
           font: 400 1.1rem "Marcellus SC", Georgia, serif; letter-spacing: .05em; }
  button:hover { filter: brightness(1.1); }
  .err { margin: .8rem 0 0; color: #ff8b95; text-align: center; font-size: .92rem; }
  .err:empty { display: none; }
</style></head>
<body><form method="post" action="{{action}}">
  <h1>{{title}}</h1>
  <p>{{prompt}}</p>
  <input type="password" name="password" placeholder="Password" autofocus autocomplete="current-password" aria-label="Password">
  <input type="hidden" name="next" value="{{next}}">
  <button type="submit">Enter</button>
  <div class="err" role="alert">{{error}}</div>
</form></body></html>
'''


# ---- /admin: the activity panel ------------------------------------------------------------------------------------
ADMIN_RANGES = (('1', 'Last 24 h', 1), ('7', '7 days', 7), ('30', '30 days', 30), ('90', '90 days', 90), ('all', 'All', None))
LIVE_WINDOW = 3 * 60           # a heartbeat this recent counts as "playing now"


def fmt_dur(sec):
    sec = int(round(sec or 0))
    if sec < 60:
        return '%d s' % sec if sec else '—'
    m = sec // 60
    if m < 60:
        return '%d min' % m
    return '%d h %02d min' % (m // 60, m % 60)


def fmt_short(sec):
    """Compact duration for chart labels: 45 s, 12 m, 3.4 h, 210 h."""
    sec = sec or 0
    if sec < 60:
        return '%d s' % sec
    if sec < 3600:
        return '%d m' % (sec // 60)
    h = sec / 3600.0
    return '%.1f h' % h if h < 100 else '%d h' % h


def fmt_time(ts):
    return time.strftime('%Y-%m-%d %H:%M', time.localtime(ts)) if ts else '—'


def fmt_ago(ts, now):
    d = now - ts
    if d < 90:
        return 'just now'
    if d < 3600:
        return '%d min ago' % (d // 60)
    if d < 86400:
        return '%d h ago' % (d // 3600)
    return '%d days ago' % (d // 86400)


def device(ua):
    """A short 'Browser · OS' from a User-Agent string (good enough to tell visitors apart, not a parser)."""
    ua = ua or ''
    if not ua:
        return '—'
    os_name = next((n for k, n in (('iPhone', 'iPhone'), ('iPad', 'iPad'), ('Android', 'Android'), ('CrOS', 'ChromeOS'),
                                   ('Windows', 'Windows'), ('Mac OS X', 'macOS'), ('Macintosh', 'macOS'), ('Linux', 'Linux')) if k in ua), '')
    br = next((n for k, n in (('Edg/', 'Edge'), ('OPR/', 'Opera'), ('SamsungBrowser', 'Samsung'), ('Firefox/', 'Firefox'), ('FxiOS', 'Firefox'),
                              ('CriOS', 'Chrome'), ('Chrome/', 'Chrome'), ('Safari/', 'Safari'), ('curl/', 'curl'), ('bot', 'bot')) if k in ua), 'Other')
    return br + (' · ' + os_name if os_name else '')


ADMIN_CSS = '''
  :root { color-scheme: dark; --bg: #070a1c; --panel: #0c1230; --line: #2a3160; --text: #efe6cf; --dim: #a9b0cf; --gold: #f1d58f; --count: #338ced; --time: #e76624; }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--text); font: 14px/1.45 "IBM Plex Sans Condensed", "Segoe UI", system-ui, sans-serif; }
  main { max-width: 1200px; margin: 0 auto; padding: 1.5rem 1.2rem 3rem; }
  header { display: flex; flex-wrap: wrap; align-items: baseline; gap: .6rem 1.2rem; margin-bottom: 1.2rem; }
  h1 { margin: 0; font: 400 1.6rem/1.1 "Marcellus SC", Georgia, serif; color: var(--gold); letter-spacing: .03em; }
  h2 { margin: 2rem 0 .6rem; font: 400 1.15rem "Marcellus SC", Georgia, serif; color: var(--gold); }
  h2 small { font: 400 .85rem "IBM Plex Sans Condensed", system-ui, sans-serif; color: var(--dim); margin-left: .5rem; }
  a { color: #9fb6ff; text-decoration: none; } a:hover { text-decoration: underline; }
  nav { display: flex; gap: .3rem; flex-wrap: wrap; }
  nav a { padding: .25rem .6rem; border: 1px solid var(--line); color: var(--dim); }
  nav a.on { border-color: var(--gold); color: var(--gold); }
  .spacer { flex: 1; }
  .tools a, .tools button { margin-left: .8rem; color: var(--dim); background: none; border: 0; font: inherit; cursor: pointer; padding: 0; }
  .tools button:hover { color: #ff8b95; }
  .tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr)); gap: .7rem; }
  .tile { background: var(--panel); border: 1px solid var(--line); padding: .8rem 1rem; }
  .tile b { display: block; white-space: nowrap; font: 600 1.55rem/1.1 "IBM Plex Sans Condensed", system-ui, sans-serif; font-variant-numeric: tabular-nums; }
  .tile span { color: var(--dim); font-size: .85rem; }
  .tile.live b { color: #7fe0a0; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(360px, 1fr)); gap: .8rem; margin-top: .8rem; }
  .grid.two { grid-template-columns: repeat(auto-fit, minmax(420px, 1fr)); margin-top: 0; }
  .viz { margin: 0; background: var(--panel); border: 1px solid var(--line); padding: .9rem 1rem .8rem; min-width: 0; }
  .viz figcaption { color: var(--text); font-weight: 600; margin-bottom: .7rem; }
  .viz figcaption small { color: var(--dim); font-weight: 400; margin-left: .3rem; }
  .nodata { color: var(--dim); padding: 1.5rem 0; text-align: center; }
  i.count { background: var(--count); } i.time { background: var(--time); }
  [data-tip] { position: relative; outline: none; }
  [data-tip]:hover::after, [data-tip]:focus-visible::after { content: attr(data-tip); position: absolute; z-index: 5; left: 50%; bottom: calc(100% + 6px);
      transform: translateX(-50%); white-space: nowrap; background: #1d2552; color: var(--text); border: 1px solid #3a4380; padding: .3rem .55rem;
      font-size: .8rem; pointer-events: none; box-shadow: 0 .3rem 1rem rgba(0,0,0,.4); }
  .hb { display: grid; gap: 4px; }
  .hb-row { display: grid; grid-template-columns: 6.5rem 1fr; align-items: center; gap: .6rem; padding: 2px 0; }
  .hb-row:hover, .hb-row:focus-visible { background: rgba(255,255,255,.03); }
  .hb-l { color: var(--dim); font-size: .85rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hb-t { display: flex; align-items: center; gap: .45rem; min-width: 0; }
  .hb-t i { display: block; height: 14px; min-width: 2px; border-radius: 0 4px 4px 0; flex: none; max-width: calc(100% - 5.5rem); }
  .hb-t b { font-weight: 500; font-size: .8rem; color: var(--text); font-variant-numeric: tabular-nums; white-space: nowrap; }
  .cols { display: flex; align-items: flex-end; gap: 2px; height: 130px; padding-top: 1.1rem; border-bottom: 1px solid var(--line); }
  .col { flex: 1; height: 100%; display: flex; flex-direction: column; justify-content: flex-end; align-items: center; min-width: 0; }
  .col:hover i, .col:focus-visible i { filter: brightness(1.25); }
  .col i { display: block; width: 100%; max-width: 24px; min-height: 0; border-radius: 4px 4px 0 0; }
  .col .cap { font-size: .72rem; color: var(--text); font-variant-numeric: tabular-nums; white-space: nowrap; line-height: 1.3; }
  .cols-x { display: flex; gap: 2px; margin-top: .3rem; }
  .cols-x span { flex: 1; min-width: 0; text-align: center; color: var(--dim); font-size: .72rem; white-space: nowrap; overflow: visible; }
  .scroll { overflow-x: auto; border: 1px solid var(--line); }
  table { width: 100%; border-collapse: collapse; background: var(--panel); }
  th, td { padding: .4rem .7rem; text-align: left; border-bottom: 1px solid #1a2048; white-space: nowrap; }
  th { color: var(--dim); font-weight: 500; font-size: .8rem; text-transform: uppercase; letter-spacing: .04em; background: #0a0f28; position: sticky; top: 0; }
  td.n, th.n { text-align: right; font-variant-numeric: tabular-nums; }
  td.ip { font-family: "IBM Plex Mono", ui-monospace, monospace; font-size: .85rem; }
  tr:hover td { background: #111a40; }
  .bad { color: #ff8b95; } .good { color: #7fe0a0; } .dim { color: var(--dim); }
  .live-dot { display: inline-block; width: .5rem; height: .5rem; border-radius: 50%; background: #7fe0a0; margin-right: .4rem; }
  .empty { padding: 1rem; color: var(--dim); background: var(--panel); border: 1px solid var(--line); }
  .filter { background: #1a2048; padding: .5rem .8rem; margin-bottom: 1rem; }
  footer { margin-top: 2.5rem; color: var(--dim); font-size: .8rem; }
'''


# ---- charts (plain HTML + CSS, drawn on the server): one measure per chart, blue for counts, orange for time ----------
def chart_hbars(title, rows, note='', kind='count'):
    """Horizontal bars, one per category: rows = [(label, value, value_text, tooltip)]. Categories keep the order given."""
    esc = lambda v: html.escape(str(v), quote=True)
    vmax = max([r[1] for r in rows] + [0])
    out = ['<figure class="viz"><figcaption>%s%s</figcaption>' % (esc(title), ' <small>%s</small>' % esc(note) if note else '')]
    if not vmax:
        return ''.join(out) + '<div class="nodata">No data yet</div></figure>'
    out.append('<div class="hb" role="table">')
    for label, v, txt, tip in rows:
        out.append('<div class="hb-row" role="row" tabindex="0" data-tip="%s"><span class="hb-l" role="cell">%s</span><span class="hb-t" role="cell">'
                   '<i class="%s" style="width:%.2f%%"></i><b>%s</b></span></div>' % (esc(tip), esc(label), kind, 100.0 * v / vmax, esc(txt)))
    return ''.join(out) + '</div></figure>'


def chart_cols(title, rows, note='', kind='count', label_every=1, values='auto'):
    """Columns over an ordered axis (hours, days, length buckets): rows = [(axis_label, value, value_text, tooltip)].
    Values print on the caps when there are few columns; with many, only the tallest is labelled and hover gives the rest."""
    esc = lambda v: html.escape(str(v), quote=True)
    vmax = max([r[1] for r in rows] + [0])
    out = ['<figure class="viz"><figcaption>%s%s</figcaption>' % (esc(title), ' <small>%s</small>' % esc(note) if note else '')]
    if not vmax:
        return ''.join(out) + '<div class="nodata">No data yet</div></figure>'
    show_all = values == 'all' or (values == 'auto' and len(rows) <= 12)
    top = max(range(len(rows)), key=lambda i: rows[i][1])
    out.append('<div class="cols">')
    for i, (label, v, txt, tip) in enumerate(rows):
        cap = (fmt_short(v) if kind == 'time' else txt) if (show_all or i == top) and v else ''
        out.append('<div class="col" tabindex="0" data-tip="%s"><span class="cap">%s</span><i class="%s" style="height:%.2f%%"></i></div>'
                   % (esc(tip), esc(cap), kind, 100.0 * v / vmax))
    out.append('</div><div class="cols-x">')
    for i, (label, *_rest) in enumerate(rows):
        out.append('<span>%s</span>' % (esc(label) if i % label_every == 0 else ''))
    return ''.join(out) + '</div></figure>'


def pct(n, d):
    return '%d%%' % round(100.0 * n / d) if d else '—'


def form_factor(ua):
    ua = ua or ''
    if 'iPad' in ua or ('Android' in ua and 'Mobile' not in ua):
        return 'Tablet'
    if 'iPhone' in ua or 'Mobile' in ua or 'Android' in ua:
        return 'Phone'
    return 'Desktop' if ua else 'Unknown'


def render_stats(act, where, args, now):
    """The game-stats section: tiles, then small charts. `where`/`args` filter the sessions table (range and IP)."""
    esc = lambda v: html.escape(str(v), quote=True)
    sess = act.query('SELECT id, ip, ua, started, last_seen, play_seconds FROM sessions WHERE ' + where, args)
    played = [r for r in sess if r[5] > 0]
    sg = act.query('SELECT g.session_id, g.game, g.race, g.size, g.difficulty, g.opponents, g.first_turn, g.last_turn, g.play_seconds, g.outcome '
                   'FROM session_games g JOIN sessions s ON s.id = g.session_id WHERE ' + where.replace('last_seen', 's.last_seen').replace('ip =', 's.ip ='), args)
    out = ['<h2>Game stats <small>sessions in the period you picked above · games are counted once however many sessions they span</small></h2>']

    # per session: turns played (the sum over the games it touched), per game: furthest turn, latest settings, outcome
    turns_by_session, games = {}, {}
    for sid, g, race, size, diff, opp, t0, t1, ps, outc in sg:
        turns_by_session[sid] = turns_by_session.get(sid, 0) + max(0, (t1 or 0) - (t0 or 0))
        gm = games.setdefault(g, {'race': race, 'size': size, 'diff': diff, 'opp': opp, 'first': t0, 'last': t1, 'play': 0.0, 'out': None})
        gm['first'], gm['last'] = min(gm['first'], t0), max(gm['last'], t1)
        gm['play'] += ps
        gm['out'] = outc or gm['out']
        gm['race'] = race or gm['race']
    game_sessions = [sid for sid in turns_by_session]
    total_turns = sum(turns_by_session.values())
    game_play = sum(r[8] for r in sg)
    lengths = sorted(r[5] for r in played)
    median = lengths[len(lengths) // 2] if lengths else 0
    ips_days = {}
    for r in sess:
        ips_days.setdefault(r[1], set()).add(time.strftime('%Y%m%d', time.localtime(r[3])))
    returning = sum(1 for d in ips_days.values() if len(d) > 1)
    won = sum(1 for g in games.values() if g['out'] == 'won')
    lost = sum(1 for g in games.values() if g['out'] == 'lost')

    tiles = [(len(games), 'games played'),
             ('%.1f' % (total_turns / len(game_sessions)) if game_sessions else '—', 'turns per session (average)'),
             (fmt_dur(median) if lengths else '—', 'play per session (median)'),
             ('%.1f min' % (game_play / 60.0 / total_turns) if total_turns else '—', 'per turn (average)'),
             ('%d / %d' % (won, lost), 'games won / lost'),
             (pct(returning, len(ips_days)), 'visitors who came back another day')]
    out.append('<div class="tiles">' + ''.join('<div class="tile"><b>%s</b><span>%s</span></div>' % (esc(v), esc(t)) for v, t in tiles) + '</div>')
    out.append('<div class="grid">')

    # races: games started with each, most popular first; play time in the tooltip
    rc = {}
    for gm in games.values():
        k = RACES.get(gm['race'], 'Other') if gm['race'] else 'Unknown'
        c = rc.setdefault(k, [0, 0.0, 0])
        c[0] += 1
        c[1] += gm['play']
        c[2] += 1 if gm['out'] == 'won' else 0
    rows = [(k, n, '%d · %s' % (n, pct(n, len(games))), '%s: %d game%s (%s), %s played, %d won' % (k, n, '' if n == 1 else 's', pct(n, len(games)), fmt_dur(ps), w))
            for k, (n, ps, w) in sorted(rc.items(), key=lambda kv: (-kv[1][0], kv[0]))]
    out.append(chart_hbars('Most played races', rows, 'games'))
    rows = [(k, ps, fmt_dur(ps), '%s: %s played over %d game%s' % (k, fmt_dur(ps), n, '' if n == 1 else 's'))
            for k, (n, ps, w) in sorted(rc.items(), key=lambda kv: (-kv[1][1], kv[0]))]
    out.append(chart_hbars('Play time by race', rows, '', 'time'))

    # session length and turns per session: histograms over fixed buckets
    edges = [(0, 5 * 60, '<5m'), (5 * 60, 15 * 60, '5–15m'), (15 * 60, 30 * 60, '15–30m'), (30 * 60, 3600, '½–1h'),
             (3600, 7200, '1–2h'), (7200, 4 * 3600, '2–4h'), (4 * 3600, 1e12, '4h+')]
    rows = []
    for lo, hi, lab in edges:
        n = sum(1 for x in lengths if lo <= x < hi)
        rows.append((lab, n, str(n), '%s: %d session%s (%s)' % (lab.replace('m', ' min').replace('h', ' h'), n, '' if n == 1 else 's', pct(n, len(lengths)))))
    out.append(chart_cols('How long a session lasts', rows, 'sessions by play time'))
    tedges = [(0, 1, '0'), (1, 6, '1–5'), (6, 11, '6–10'), (11, 26, '11–25'), (26, 51, '26–50'), (51, 101, '51–100'), (101, 10 ** 9, '100+')]
    tv = list(turns_by_session.values())
    rows = []
    for lo, hi, lab in tedges:
        n = sum(1 for x in tv if lo <= x < hi)
        rows.append((lab, n, str(n), '%s turns: %d session%s (%s)' % (lab, n, '' if n == 1 else 's', pct(n, len(tv)))))
    out.append(chart_cols('Turns played in a session', rows, 'sessions with a game open'))

    # how far games get, and how they end
    gedges = [(0, 26, '1–25'), (26, 51, '26–50'), (51, 101, '51–100'), (101, 151, '101–150'), (151, 201, '151–200'), (201, 301, '201–300'), (301, 10 ** 9, '300+')]
    rows = []
    for lo, hi, lab in gedges:
        n = sum(1 for g in games.values() if lo <= (g['last'] or 0) < hi)
        rows.append((lab, n, str(n), 'Reached turn %s: %d game%s' % (lab, n, '' if n == 1 else 's')))
    out.append(chart_cols('Furthest turn reached', rows, 'games'))
    going = len(games) - won - lost
    rows = [(lab, n, '%d · %s' % (n, pct(n, len(games))), '%s: %d game%s' % (lab, n, '' if n == 1 else 's'))
            for lab, n in (('Won', won), ('Lost', lost), ('Unfinished', going))]
    out.append(chart_hbars('How games end', rows, 'games'))

    # when: play time by the hour and weekday the session started
    hours, wdays = [0.0] * 24, [0.0] * 7
    for r in played:
        lt = time.localtime(r[3])
        hours[lt.tm_hour] += r[5]
        wdays[lt.tm_wday] += r[5]
    rows = [('%02d' % h, v, fmt_dur(v), '%02d:00–%02d:59 · %s played' % (h, h, fmt_dur(v))) for h, v in enumerate(hours)]
    out.append(chart_cols('When people play', rows, 'play time by the hour sessions started (server time)', 'time', label_every=3))
    names = ('Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun')
    rows = [(names[i], v, fmt_dur(v), '%s · %s played' % (names[i], fmt_dur(v))) for i, v in enumerate(wdays)]
    out.append(chart_cols('Busiest days of the week', rows, 'play time', 'time'))

    # settings people pick, and the devices they play on
    def count(key, order, labels=None):
        c = {}
        for gm in games.values():
            c[gm[key]] = c.get(gm[key], 0) + 1
        keys = [k for k in order if k in c] + sorted([k for k in c if k not in order], key=str)
        return [((labels or {}).get(k, str(k).capitalize() if k is not None else 'Unknown'), c[k], '%d · %s' % (c[k], pct(c[k], len(games))),
                 '%s: %d game%s' % ((labels or {}).get(k, str(k).capitalize() if k is not None else 'Unknown'), c[k], '' if c[k] == 1 else 's')) for k in keys]
    out.append(chart_hbars('Galaxy size', count('size', SIZES), 'games'))
    out.append(chart_hbars('Difficulty', count('diff', DIFFICULTIES), 'games'))
    out.append(chart_hbars('Rival empires', count('opp', list(range(10)), {i: '%d rival%s' % (i, '' if i == 1 else 's') for i in range(10)}), 'games'))
    dev = {}
    for r in played:
        f = form_factor(r[2])
        dev[f] = dev.get(f, 0) + r[5]
    rows = [(k, dev[k], fmt_dur(dev[k]), '%s: %s played (%s)' % (k, fmt_dur(dev[k]), pct(dev[k], sum(dev.values()))))
            for k in ('Desktop', 'Phone', 'Tablet', 'Unknown') if k in dev]
    out.append(chart_hbars('Devices', rows, 'play time', 'time'))
    out.append('</div>')
    return ''.join(out)


def render_admin(act, query, now=None):
    now = now or time.time()
    esc = lambda v: html.escape(str(v), quote=True)
    rng = (query.get('range') or ['7'])[0]
    rng = rng if any(r[0] == rng for r in ADMIN_RANGES) else '7'
    days = next(r[2] for r in ADMIN_RANGES if r[0] == rng)
    since = now - days * 86400 if days else 0
    ip_filter = (query.get('ip') or [''])[0][:64]
    where, args = 'last_seen >= ?', [since]
    if ip_filter:
        where += ' AND ip = ?'
        args.append(ip_filter)

    def link(**kw):
        q = {'range': rng}
        if ip_filter:
            q['ip'] = ip_filter
        q.update({k: v for k, v in kw.items()})
        return '/admin?' + urllib.parse.urlencode({k: v for k, v in q.items() if v})

    tot = act.query('SELECT COUNT(DISTINCT ip), COUNT(*), COALESCE(SUM(play_seconds), 0), COALESCE(SUM(loads), 0) FROM sessions WHERE ' + where, args)
    visitors, sessions, play, loads = tot[0] if tot else (0, 0, 0, 0)
    live = act.query('SELECT ip, ua, started, play_seconds FROM sessions WHERE last_seen >= ? AND pings > 0 ORDER BY started', (now - LIVE_WINDOW,))
    players = act.query('SELECT COUNT(DISTINCT ip) FROM sessions WHERE play_seconds > 0 AND ' + where, args)
    players = players[0][0] if players else 0

    out = ['<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">',
           '<meta name="robots" content="noindex"><title>MOO admin — activity</title><style>', ADMIN_CSS, '</style></head><body><main>',
           '<header><h1>Master of Orion · Activity</h1><nav>']
    for key, label, _ in ADMIN_RANGES:
        out.append('<a href="%s"%s>%s</a>' % (esc(link(range=key)), ' class="on"' if key == rng else '', label))
    out.append('</nav><span class="spacer"></span><span class="tools"><a href="%s">Refresh</a><a href="%s">Download CSV</a>'
               % (esc(link()), esc('/admin/sessions.csv?' + urllib.parse.urlencode({'range': rng, 'ip': ip_filter}))))
    out.append('<form method="post" action="/admin/logout" style="display:inline"><button type="submit">Sign out</button></form></span></header>')
    if ip_filter:
        out.append('<div class="filter">Showing only <b class="ip">%s</b> · <a href="%s">show everyone</a></div>' % (esc(ip_filter), esc(link(ip=''))))

    tiles = [('live' if live else '', len(live), 'playing now'), ('', visitors, 'visitors (unique IPs)'), ('', players, 'of them played'),
             ('', sessions, 'sessions'), ('', fmt_short(play) if play >= 36000 else fmt_dur(play), 'total play time'), ('', fmt_dur(play / sessions) if sessions else '—', 'average play / session'),
             ('', loads, 'game loads')]
    out.append('<div class="tiles">' + ''.join('<div class="tile %s"><b>%s</b><span>%s</span></div>' % (c, esc(v), esc(t)) for c, v, t in tiles) + '</div>')

    if live and not ip_filter:
        out.append('<h2>Playing now</h2><div class="scroll"><table><tr><th>IP</th><th>Device</th><th>Since</th><th class="n">Played</th></tr>')
        for ip, ua, started, ps in live:
            out.append('<tr><td class="ip"><span class="live-dot"></span><a href="%s">%s</a></td><td>%s</td><td>%s</td><td class="n">%s</td></tr>'
                       % (esc(link(ip=ip)), esc(ip), esc(device(ua)), fmt_time(started), fmt_dur(ps)))
        out.append('</table></div>')

    # per day: visitors and play time as two charts (two measures never share an axis)
    nd = {'1': 14, '7': 7, '30': 30, '90': 90, 'all': 90}[rng]
    t0 = time.localtime(now)
    starts = [time.mktime((t0.tm_year, t0.tm_mon, t0.tm_mday - i, 0, 0, 0, 0, 0, -1)) for i in range(nd - 1, -1, -1)]
    per = act.query('SELECT started, ip, play_seconds FROM sessions WHERE started >= ?' + (' AND ip = ?' if ip_filter else ''),
                    [starts[0]] + ([ip_filter] if ip_filter else []))
    buckets = [[set(), 0.0] for _ in starts]
    for st, ip, ps in per:
        i = next((k for k in range(len(starts) - 1, -1, -1) if st >= starts[k]), None)
        if i is not None:
            buckets[i][0].add(ip)
            buckets[i][1] += ps
    day = lambda st: time.strftime('%a %d %b', time.localtime(st))
    lab = lambda st: time.strftime('%d %b' if nd > 7 else '%a', time.localtime(st))
    every = 1 if nd <= 14 else (7 if nd <= 30 else 14)
    v_rows = [(lab(st), len(b[0]), str(len(b[0])), '%s · %d visitor%s' % (day(st), len(b[0]), '' if len(b[0]) == 1 else 's')) for st, b in zip(starts, buckets)]
    p_rows = [(lab(st), b[1], fmt_dur(b[1]), '%s · %s played' % (day(st), fmt_dur(b[1]))) for st, b in zip(starts, buckets)]
    note = 'last %d days, by the day a session started' % nd
    out.append('<h2>By day</h2><div class="grid two">' + chart_cols('Visitors per day', v_rows, note, 'count', every, 'auto' if nd <= 14 else 'max')
               + chart_cols('Play time per day', p_rows, note, 'time', every, 'auto' if nd <= 14 else 'max') + '</div>')

    out.append(render_stats(act, where, args, now))

    if not ip_filter:
        rows = act.query('SELECT ip, MIN(started), MAX(last_seen), COUNT(*), SUM(play_seconds), SUM(loads), '
                         '(SELECT ua FROM sessions s2 WHERE s2.ip = s.ip ORDER BY last_seen DESC LIMIT 1) '
                         'FROM sessions s WHERE ' + where + ' GROUP BY ip ORDER BY SUM(play_seconds) DESC, MAX(last_seen) DESC LIMIT 500', args)
        out.append('<h2>Visitors by IP <small>%d, most play time first</small></h2>' % len(rows))
        if rows:
            out.append('<div class="scroll"><table><tr><th>IP</th><th>Device (latest)</th><th>First seen</th><th>Last seen</th>'
                       '<th class="n">Sessions</th><th class="n">Game loads</th><th class="n">Play time</th></tr>')
            for ip, first, last, n, ps, ld, ua in rows:
                out.append('<tr><td class="ip"><a href="%s">%s</a></td><td>%s</td><td>%s</td><td title="%s">%s</td><td class="n">%d</td><td class="n">%d</td><td class="n">%s</td></tr>'
                           % (esc(link(ip=ip)), esc(ip), esc(device(ua)), fmt_time(first), fmt_time(last), esc(fmt_ago(last, now)), n, ld or 0, fmt_dur(ps)))
            out.append('</table></div>')
        else:
            out.append('<div class="empty">Nobody in this period yet.</div>')

    rows = act.query('SELECT ip, ua, started, last_seen, play_seconds, loads, pings FROM sessions WHERE ' + where + ' ORDER BY started DESC LIMIT 300', args)
    out.append('<h2>Sessions <small>newest first%s · a session ends after %d minutes without activity</small></h2>'
               % (', latest 300' if len(rows) == 300 else '', SESSION_GAP // 60))
    if rows:
        out.append('<div class="scroll"><table><tr><th>Started</th><th>IP</th><th>Device</th><th class="n">On the site</th>'
                   '<th class="n">Play time</th><th class="n">Game loads</th></tr>')
        for ip, ua, st, last, ps, ld, pings in rows:
            on = last >= now - LIVE_WINDOW and pings
            out.append('<tr><td>%s%s</td><td class="ip"><a href="%s">%s</a></td><td title="%s">%s</td><td class="n">%s</td><td class="n">%s</td><td class="n">%d</td></tr>'
                       % ('<span class="live-dot" title="playing now"></span>' if on else '', fmt_time(st), esc(link(ip=ip)), esc(ip), esc(ua or ''),
                          esc(device(ua)), fmt_dur(last - st), fmt_dur(ps), ld))
        out.append('</table></div>')
    else:
        out.append('<div class="empty">No sessions in this period.</div>')

    lw, la = 'ts >= ?', [since]
    if ip_filter:
        lw += ' AND ip = ?'
        la.append(ip_filter)
    rows = act.query('SELECT ts, ip, ua, ok, kind FROM logins WHERE ' + lw + ' ORDER BY ts DESC LIMIT 200', la)
    bad = sum(1 for r in rows if not r[3])
    out.append('<h2>Password entries <small>%d shown%s</small></h2>' % (len(rows), (' · %d wrong' % bad) if bad else ''))
    if rows:
        out.append('<div class="scroll"><table><tr><th>Time</th><th>IP</th><th>Device</th><th>Page</th><th>Result</th></tr>')
        for ts, ip, ua, ok, kind in rows:
            out.append('<tr><td>%s</td><td class="ip"><a href="%s">%s</a></td><td title="%s">%s</td><td>%s</td><td class="%s">%s</td></tr>'
                       % (fmt_time(ts), esc(link(ip=ip)), esc(ip), esc(ua or ''), esc(device(ua)), 'admin panel' if kind == 'admin' else 'game',
                          'good' if ok else 'bad', 'signed in' if ok else 'wrong password'))
        out.append('</table></div>')
    else:
        out.append('<div class="empty">No password entries in this period.</div>')

    out.append('<footer>Times are the server\'s local time (%s). Play time counts the minutes the game was open in a visible tab and touched in the last few '
               'minutes; "on the site" runs from the first to the last activity in a session. Entries older than the <code>activity_days</code> setting are removed.'
               '<form method="post" action="/admin/clear" onsubmit="return confirm(\'Delete the whole activity log? This cannot be undone.\')" style="margin-top:.8rem">'
               '<button type="submit" style="background:none;border:1px solid #5a2a35;color:#ff8b95;padding:.3rem .7rem;cursor:pointer;font:inherit">Clear the log</button>'
               '</form></footer></main></body></html>' % esc(time.strftime('%Z')))
    return ''.join(out)


def render_csv(act, query, now=None):
    now = now or time.time()
    rng = (query.get('range') or ['7'])[0]
    days = next((r[2] for r in ADMIN_RANGES if r[0] == rng), 7)
    ip_filter = (query.get('ip') or [''])[0][:64]
    where, args = 'last_seen >= ?', [now - days * 86400 if days else 0]
    if ip_filter:
        where += ' AND ip = ?'
        args.append(ip_filter)
    rows = act.query('SELECT started, last_seen, ip, play_seconds, loads, pings, ua FROM sessions WHERE ' + where + ' ORDER BY started', args)
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(['started', 'last_seen', 'ip', 'on_site_seconds', 'play_seconds', 'game_loads', 'heartbeats', 'device', 'user_agent'])
    for st, last, ip, ps, ld, pings, ua in rows:
        w.writerow([fmt_time(st), fmt_time(last), ip, int(last - st), int(ps), ld, pings, device(ua), ua or ''])
    return buf.getvalue()


class Server(ThreadingHTTPServer):
    # A page load makes the web server ask /api/auth once per file, ~150 at once. Python's default listen backlog (5)
    # overflowed: the kernel dropped the extra connections and the web server only retried them after TCP's 1 / 3 / 7 /
    # 15 / 31 s back-off, so every first load waited seconds on a few files (tools/gate-burst.py measures it).
    request_queue_size = 1024
    daemon_threads = True


class Handler(BaseHTTPRequestHandler):
    server_version = 'moo-saves'
    sys_version = ''
    # keep-alive: the web server reuses its connections to the gate instead of opening one per file (every response
    # carries a Content-Length; requests with a body close the connection, since an error may leave the body unread)
    protocol_version = 'HTTP/1.1'
    timeout = 30                                            # an idle kept-alive connection gives its thread back
    cfg = None
    static_root = None
    dev = False

    # ---- plumbing -------------------------------------------------------------------------------------------------
    def log_message(self, fmt, *args):
        log('%s %s' % (self.headers.get('X-Real-IP') or self.client_address[0], fmt % args))

    def send(self, status, body=b'', ctype='text/plain; charset=utf-8', headers=None):
        if isinstance(body, str):
            body = body.encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        if self.command not in ('GET', 'HEAD'):
            self.send_header('Connection', 'close')
            self.close_connection = True
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(body)

    def send_json(self, status, obj, headers=None):
        self.send(status, json.dumps(obj, separators=(',', ':')), 'application/json', headers)

    def read_body(self, limit):
        try:
            n = int(self.headers.get('Content-Length') or '0')
        except ValueError:
            n = -1
        if n < 0 or n > limit:
            return None
        return self.rfile.read(n) if n else b''

    # ---- the gate -------------------------------------------------------------------------------------------------
    def password(self):
        return self.cfg['password']

    def token(self, password):
        return make_token(self.server.secret, password)

    def authed(self):
        pw = self.password()
        if not pw:
            return True
        cookies = self.headers.get('Cookie') or ''
        for part in cookies.split(';'):
            k, _, v = part.strip().partition('=')
            if k == COOKIE and hmac.compare_digest(v.strip(), self.token(pw)):
                return True
        return False

    def original_uri(self):
        # nginx passes X-Original-URI (see deploy/nginx), Caddy's forward_auth X-Forwarded-Uri; --dev uses its own path
        return self.headers.get('X-Original-URI') or self.headers.get('X-Forwarded-Uri') or self.path

    def client_ip(self):
        # behind nginx / Caddy the connection comes from loopback and the web server names the visitor (nginx: X-Real-IP,
        # Caddy: X-Forwarded-For, which it sets itself and does not take from the client). Direct connections (--dev) are the visitor.
        peer = self.client_address[0]
        if peer in ('127.0.0.1', '::1', '::ffff:127.0.0.1'):
            real = (self.headers.get('X-Real-IP') or '').strip()
            fwd = [p.strip() for p in (self.headers.get('X-Forwarded-For') or '').split(',') if p.strip()]
            return (real or (fwd[-1] if fwd else peer))[:64]
        return peer

    def user_agent(self):
        return (self.headers.get('User-Agent') or '')[:400] or None

    def track(self, kind, game=None):
        act = getattr(self.server, 'activity', None)
        if act:
            act.touch(self.client_ip(), self.user_agent(), kind, game)

    @staticmethod
    def is_game_page(uri):
        path = urllib.parse.urlsplit(uri).path
        return path in ('/', '/index.html')

    @staticmethod
    def is_open(uri):
        # decide on the path the web server will actually serve: decoded and with dot segments resolved, so
        # /version.txt/../index.html or /.well-known/%2e%2e/index.html cannot ride on an open prefix
        path = posixpath.normpath('/' + urllib.parse.unquote(urllib.parse.urlsplit(uri).path))
        path = '/' + path.lstrip('/')
        return path in OPEN_FILES or any(path.startswith(d) for d in OPEN_DIRS)

    @staticmethod
    def safe_next(uri):
        uri = uri or '/'
        if not uri.startswith('/') or uri.startswith('//') or '\\' in uri or uri.startswith('/api/'):
            return '/'
        return uri

    def secure(self):
        return (self.headers.get('X-Forwarded-Proto') or '').lower() == 'https'

    def login_page(self, nxt, error='', action='/api/login', title='Master of Orion', prompt='Enter the password to play.'):
        page = (LOGIN_PAGE.replace('{{action}}', action).replace('{{title}}', html.escape(title)).replace('{{prompt}}', html.escape(prompt))
                .replace('{{next}}', html.escape(self.safe_next(nxt), quote=True)).replace('{{error}}', html.escape(error)))
        self.send(HTTPStatus.UNAUTHORIZED, page, 'text/html; charset=utf-8')

    def redirect(self, location, headers=None):
        h = {'Location': location}
        h.update(headers or {})
        self.send(HTTPStatus.SEE_OTHER, '', headers=h)

    def cookie(self, value, max_age):
        attrs = ['%s=%s' % (COOKIE, value), 'Path=/', 'Max-Age=%d' % max_age, 'HttpOnly', 'SameSite=Lax']
        if self.secure():
            attrs.append('Secure')
        return {'Set-Cookie': '; '.join(attrs)}

    # ---- /admin ---------------------------------------------------------------------------------------------------
    def admin_authed(self):
        pw = self.cfg['admin_password']
        if not pw:
            return False
        want = make_admin_token(self.server.secret, pw)
        for part in (self.headers.get('Cookie') or '').split(';'):
            k, _, v = part.strip().partition('=')
            if k == ADMIN_COOKIE and hmac.compare_digest(v.strip(), want):
                return True
        return False

    def admin_cookie(self, value, max_age):
        attrs = ['%s=%s' % (ADMIN_COOKIE, value), 'Path=/admin', 'Max-Age=%d' % max_age, 'HttpOnly', 'SameSite=Strict']
        if self.secure():
            attrs.append('Secure')
        return {'Set-Cookie': '; '.join(attrs)}

    def admin_login_page(self, error=''):
        self.login_page('/admin', error, action='/admin/login', title='MOO admin', prompt='Enter the admin password.')

    def admin(self, method, url):
        path = url.path.rstrip('/') or '/admin'
        if not self.cfg['admin_password']:
            return self.send(HTTPStatus.NOT_FOUND, 'The admin panel is off. Set admin_password in the save server\'s config '
                             '(/etc/moogenesis/moo.conf) to turn it on; no restart needed.\n')
        if path == '/admin/login' and method == 'POST':
            form = urllib.parse.parse_qs((self.read_body(8192) or b'').decode('utf-8', 'replace'))
            pw, real = (form.get('password') or [''])[0], self.cfg['admin_password']
            ok = hmac.compare_digest(pw.encode('utf-8'), real.encode('utf-8'))
            act = getattr(self.server, 'activity', None)
            if act:
                act.login(self.client_ip(), self.user_agent(), ok, 'admin')
            if ok:
                return self.redirect('/admin', self.admin_cookie(make_admin_token(self.server.secret, real), ADMIN_COOKIE_DAYS * 86400))
            time.sleep(1.0)
            return self.admin_login_page('That is not the admin password.')
        if path == '/admin/logout':
            return self.redirect('/admin', self.admin_cookie('', 0))
        if not self.admin_authed():
            return self.admin_login_page() if method in ('GET', 'HEAD') else self.redirect('/admin')
        act = self.server.activity
        query = urllib.parse.parse_qs(url.query)
        if path == '/admin' and method in ('GET', 'HEAD'):
            return self.send(200, render_admin(act, query), 'text/html; charset=utf-8',
                             {'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex'})
        if path == '/admin/sessions.csv' and method in ('GET', 'HEAD'):
            return self.send(200, render_csv(act, query), 'text/csv; charset=utf-8',
                             {'Content-Disposition': 'attachment; filename="moo-sessions-%s.csv"' % time.strftime('%Y%m%d')})
        if path == '/admin/clear' and method == 'POST':
            act.clear()
            log('activity log cleared from %s' % self.client_ip())
            return self.redirect('/admin')
        return self.send(HTTPStatus.NOT_FOUND, 'not found')

    # ---- saves ----------------------------------------------------------------------------------------------------
    def saves_dir(self):
        d = os.path.join(self.cfg['data_dir'], 'saves')
        os.makedirs(d, exist_ok=True)
        return d

    def max_bytes(self):
        try:
            return max(64, int(self.cfg['max_save_kb'])) * 1024
        except ValueError:
            return int(DEFAULTS['max_save_kb']) * 1024

    def list_saves(self):
        d, out = self.saves_dir(), []
        slots = {name[:-5] for name in os.listdir(d)
                 if name.endswith(('.slot', '.json')) and SLOT_RE.fullmatch(name[:-5])}
        for slot in sorted(slots):
            try:
                info, _ = read_slot(d, slot, header_only=True)
                out.append({'slot': slot, 'meta': info.get('meta'), 'bytes': info.get('bytes'), 'savedAt': info.get('savedAt')})
            except (OSError, ValueError, KeyError, AttributeError, TypeError):
                continue
        return out

    def api(self, method, path):
        if path == '/api/status':
            return self.send_json(200, {'ok': True, 'saves': True, 'gate': bool(self.password()), 'maxBytes': self.max_bytes()})
        if path == '/api/saves' and method == 'GET':
            return self.send_json(200, {'saves': self.list_saves()})
        m = re.match(r'^/api/saves/([^/]+)$', path)
        if not m or not SLOT_RE.match(m.group(1)):
            return self.send_json(404, {'error': 'not found'})
        slot = m.group(1)
        d = self.saves_dir()
        base = os.path.join(d, slot)
        if method == 'GET':
            try:
                info, data = read_slot(d, slot)
            except (OSError, ValueError, KeyError, TypeError):
                return self.send_json(404, {'error': 'empty slot'})
            return self.send(200, data, 'application/octet-stream', {'X-Save-Encoding': info.get('encoding', 'identity')})
        if self.headers.get('X-Requested-With') != 'moo':     # browsers will not add this header cross-site without CORS
            return self.send_json(403, {'error': 'missing X-Requested-With'})
        if method == 'DELETE':
            # Remove legacy files first so a deletion never exposes an older generation.
            for p in (base + '.json', base + '.save', base + '.slot'):
                try:
                    os.remove(p)
                except FileNotFoundError:
                    pass
            return self.send_json(200, {'ok': True})
        if method == 'PUT':
            limit = self.max_bytes()
            data = self.read_body(limit)
            if data is None:
                return self.send_json(413, {'error': 'save is larger than %d KB' % (limit // 1024)})
            if not data:
                return self.send_json(400, {'error': 'empty body'})
            enc = self.headers.get('X-Save-Encoding', 'identity')
            if enc not in ('gzip', 'identity'):
                return self.send_json(400, {'error': 'unknown encoding'})
            raw_meta = urllib.parse.unquote(self.headers.get('X-Save-Meta') or '{}')
            try:
                meta = json.loads(raw_meta) if len(raw_meta) <= MAX_META else None
            except ValueError:
                meta = None
            if not isinstance(meta, dict):
                return self.send_json(400, {'error': 'bad X-Save-Meta'})
            info = {'meta': meta, 'encoding': enc, 'bytes': len(data), 'savedAt': int(time.time() * 1000)}
            try:
                write_atomic(base + '.slot', json.dumps(info).encode('utf-8') + b'\n' + data)
            except OSError:
                return self.send_json(500, {'error': 'could not commit save'})
            return self.send_json(200, {'ok': True, 'bytes': len(data)})
        return self.send_json(405, {'error': 'method not allowed'})

    # ---- routing --------------------------------------------------------------------------------------------------
    def route(self, method):
        url = urllib.parse.urlsplit(self.path)
        path = url.path
        try:
            if path == '/admin' or path.startswith('/admin/'):
                return self.admin(method, url)
            if path == '/api/auth':
                if self.is_open(self.original_uri()):
                    return self.send(HTTPStatus.NO_CONTENT)
                if self.authed():
                    if self.is_game_page(self.original_uri()):
                        self.track('load')
                    return self.send(HTTPStatus.NO_CONTENT)
                return self.login_page(self.original_uri())       # Caddy shows this body; nginx only reads the status
            if path == '/api/login':
                if method == 'POST':
                    form = urllib.parse.parse_qs((self.read_body(8192) or b'').decode('utf-8', 'replace'))
                    pw, nxt = (form.get('password') or [''])[0], (form.get('next') or ['/'])[0]
                    real = self.password()
                    ok = not real or hmac.compare_digest(pw.encode('utf-8'), real.encode('utf-8'))
                    act = getattr(self.server, 'activity', None)
                    if act and real:
                        act.login(self.client_ip(), self.user_agent(), ok, 'game')
                    if ok:
                        return self.redirect(self.safe_next(nxt), self.cookie(self.token(real), COOKIE_DAYS * 86400) if real else None)
                    time.sleep(0.5)
                    return self.login_page(nxt, 'That is not the password.')
                nxt = (urllib.parse.parse_qs(url.query).get('next') or [self.original_uri()])[0]
                return self.redirect(self.safe_next(nxt)) if self.authed() else self.login_page(nxt)
            if path == '/api/logout':
                return self.redirect('/', self.cookie('', 0))
            if path.startswith('/api/'):
                if not self.authed():
                    return self.send_json(401, {'error': 'login required'})
                if path == '/api/ping' and method == 'POST':
                    self.track('ping', clean_game(self.read_body(2048)))
                    return self.send(HTTPStatus.NO_CONTENT)
                return self.api(method, path)
            if self.static_root and method in ('GET', 'HEAD'):
                if not (self.is_open(self.path) or self.authed()):
                    return self.login_page(self.path)
                if self.is_game_page(self.path):
                    self.track('load')
                return self.static(path)
            return self.send_json(404, {'error': 'not found'})
        except BrokenPipeError:
            pass
        except Exception as e:                                  # one bad request must never take the server down
            log('error on %s %s: %r' % (method, self.path, e))
            try:
                self.send_json(500, {'error': 'server error'})
            except Exception:
                pass

    def static(self, path):
        rel = urllib.parse.unquote(path).lstrip('/') or 'index.html'
        full = os.path.realpath(os.path.join(self.static_root, rel))
        if os.path.isdir(full):
            full = os.path.join(full, 'index.html')
        if not (full == self.static_root or full.startswith(self.static_root + os.sep)) or '/.' in '/' + rel or not os.path.isfile(full):
            return self.send(404, 'not found')
        with open(full, 'rb') as f:
            data = f.read()
        ctype = mimetypes.guess_type(full)[0] or 'application/octet-stream'
        if ctype.startswith('text/') or ctype in ('application/javascript', 'application/json'):
            ctype += '; charset=utf-8'
        self.send(200, data, ctype)

    def do_GET(self):
        self.route('GET')

    def do_HEAD(self):
        self.route('HEAD')

    def do_POST(self):
        self.route('POST')

    def do_PUT(self):
        self.route('PUT')

    def do_DELETE(self):
        self.route('DELETE')


def main():
    ap = argparse.ArgumentParser(description='Save server and password gate for Master of Orion — Reborn.')
    ap.add_argument('--config', default='/etc/moogenesis/moo.conf', help='config file (default: %(default)s; missing = defaults)')
    ap.add_argument('--listen', help='host:port (overrides the config)')
    ap.add_argument('--data-dir', help='where saves and the cookie key live (overrides the config)')
    ap.add_argument('--password', help='overrides the config ("" turns the gate off)')
    ap.add_argument('--admin-password', help='overrides the config: the /admin activity panel\'s password ("" turns the panel off)')
    ap.add_argument('--dev', action='store_true', help='local play: serve the game files too (from --static, default: the checkout)')
    ap.add_argument('--static', help='directory with index.html to serve (implies --dev)')
    ap.add_argument('--print-cookie', action='store_true', help='print the login cookie for the current password (for health checks run as root) and exit')
    a = ap.parse_args()

    overrides = {}
    if a.listen:
        overrides['listen'] = a.listen
    if a.data_dir:
        overrides['data_dir'] = a.data_dir
    if a.password is not None:
        overrides['password'] = a.password
    if a.admin_password is not None:
        overrides['admin_password'] = a.admin_password
    checkout = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    if a.dev or a.static:
        overrides.setdefault('listen', '127.0.0.1:8765')
        overrides.setdefault('data_dir', os.path.join(checkout, 'server', 'dev-data'))
        Handler.static_root = os.path.realpath(a.static or checkout)
        if not os.path.isfile(os.path.join(Handler.static_root, 'index.html')):
            ap.error('no index.html in %s' % Handler.static_root)
    cfg = Config(a.config if os.path.exists(a.config) or not (a.dev or a.static) else None, overrides)
    Handler.cfg = cfg
    if a.print_cookie:                                      # never creates the key: root must not leave a file the service cannot read
        secret = read_secret(cfg['data_dir'], create=False)
        if cfg['password'] and secret:
            print('%s=%s' % (COOKIE, make_token(secret, cfg['password'])))
        return

    host, _, port = cfg['listen'].rpartition(':')
    httpd = Server((host.strip('[]') or '127.0.0.1', int(port)), Handler)
    httpd.secret = read_secret(cfg['data_dir'])

    def keep_days():
        try:
            return max(1, int(cfg['activity_days']))
        except ValueError:
            return int(DEFAULTS['activity_days'])
    httpd.activity = Activity(cfg['data_dir'], keep_days)
    log('listening on %s · data %s · password gate %s · admin panel %s%s' % (cfg['listen'], cfg['data_dir'], 'on' if cfg['password'] else 'OFF',
                                                         'on' if cfg['admin_password'] else 'off (set admin_password)',
                                                         ' · serving ' + Handler.static_root if Handler.static_root else ''))
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == '__main__':
    main()
