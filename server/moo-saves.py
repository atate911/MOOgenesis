#!/usr/bin/env python3
# Save server and password gate for Master of Orion — Reborn. Python 3.8+, standard library only.
#
#   python3 server/moo-saves.py [--config /etc/moogenesis/moo.conf]          # behind nginx / Caddy (see deploy/)
#   python3 server/moo-saves.py --dev [--static .] [--listen 127.0.0.1:8765]  # local play: also serves the game files
#
# The web server asks GET /api/auth before serving any game file (nginx auth_request / Caddy forward_auth):
# 204 = let it through, 401 = show the password page instead. Saves are opaque blobs (the browser gzips them),
# one file per slot plus a small .json with the slot's summary. No accounts, no versioning: a convenience store.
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
    with open(tmp, 'wb') as f:
        f.write(data)
    os.replace(tmp, path)


def make_token(secret, password):
    return hmac.new(secret, b'moo-auth:' + password.encode('utf-8'), hashlib.sha256).hexdigest()


def make_admin_token(secret, password):
    return hmac.new(secret, b'moo-admin:' + password.encode('utf-8'), hashlib.sha256).hexdigest()


class Activity:
    """Visit log in data_dir/activity.db. One connection shared by every thread behind a lock; each call is a short transaction.
    Never lets a failure reach the caller: the log is a convenience, the game must keep working without it."""

    SCHEMA = '''
    CREATE TABLE IF NOT EXISTS sessions (
        id INTEGER PRIMARY KEY, ip TEXT NOT NULL, ua TEXT, started REAL NOT NULL, last_seen REAL NOT NULL,
        play_seconds REAL NOT NULL DEFAULT 0, pings INTEGER NOT NULL DEFAULT 0, loads INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS sessions_ip ON sessions (ip, last_seen);
    CREATE INDEX IF NOT EXISTS sessions_started ON sessions (started);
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

    def touch(self, ip, ua, kind):
        """kind 'load' (the game's page was fetched) or 'ping' (a heartbeat while it is being played)."""
        now = time.time()

        def fn(db):
            db.execute('BEGIN IMMEDIATE')
            try:
                row = db.execute('SELECT id, last_seen FROM sessions WHERE ip = ? AND last_seen >= ? ORDER BY last_seen DESC LIMIT 1',
                                 (ip, now - SESSION_GAP)).fetchone()
                if row:
                    credit = min(max(now - row[1], 0), PING_CREDIT) if kind == 'ping' else 0
                    db.execute('UPDATE sessions SET last_seen = ?, play_seconds = play_seconds + ?, pings = pings + ?, loads = loads + ?, '
                               'ua = COALESCE(?, ua) WHERE id = ?', (now, credit, int(kind == 'ping'), int(kind == 'load'), ua, row[0]))
                else:
                    db.execute('INSERT INTO sessions (ip, ua, started, last_seen, pings, loads) VALUES (?, ?, ?, ?, ?, ?)',
                               (ip, ua, now, now, int(kind == 'ping'), int(kind == 'load')))
                db.execute('COMMIT')
            except Exception:
                db.execute('ROLLBACK')
                raise
            if now - self.pruned > 3600:
                self.pruned = now
                cut = now - self.keep_days() * 86400
                db.execute('DELETE FROM sessions WHERE last_seen < ?', (cut,))
                db.execute('DELETE FROM logins WHERE ts < ?', (cut,))
        self._run(fn)

    def login(self, ip, ua, ok, kind):
        self._run(lambda db: db.execute('INSERT INTO logins (ts, ip, ua, ok, kind) VALUES (?, ?, ?, ?, ?)', (time.time(), ip, ua, int(ok), kind)))

    def query(self, sql, args=()):
        return self._run(lambda db: db.execute(sql, args).fetchall()) or []

    def clear(self):
        self._run(lambda db: db.executescript('DELETE FROM sessions; DELETE FROM logins;'))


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
  :root { color-scheme: dark; --bg: #070a1c; --panel: #0c1230; --line: #2a3160; --text: #efe6cf; --dim: #a9b0cf; --gold: #f1d58f; --bar: #6f8fe8; --bar2: #d6b36a; }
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
  .tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr)); gap: .7rem; }
  .tile { background: var(--panel); border: 1px solid var(--line); padding: .8rem 1rem; }
  .tile b { display: block; font: 600 1.7rem/1.1 "IBM Plex Sans Condensed", system-ui, sans-serif; font-variant-numeric: tabular-nums; }
  .tile span { color: var(--dim); font-size: .85rem; }
  .tile.live b { color: #7fe0a0; }
  .chart { background: var(--panel); border: 1px solid var(--line); padding: 1rem 1rem .5rem; }
  .legend { display: flex; gap: 1.2rem; color: var(--dim); font-size: .85rem; margin-bottom: .6rem; }
  .legend i { display: inline-block; width: .7rem; height: .7rem; margin-right: .35rem; vertical-align: -1px; }
  .bars { display: flex; align-items: flex-end; gap: 3px; height: 140px; }
  .day { flex: 1; display: flex; gap: 1px; align-items: flex-end; height: 100%; position: relative; min-width: 0; }
  .day i { flex: 1; display: block; min-height: 1px; }
  .day i.v { background: var(--bar); } .day i.p { background: var(--bar2); }
  .day:hover { outline: 1px solid var(--line); }
  .axis { display: flex; justify-content: space-between; color: var(--dim); font-size: .75rem; margin-top: .3rem; }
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
             ('', sessions, 'sessions'), ('', fmt_dur(play), 'total play time'), ('', fmt_dur(play / sessions) if sessions else '—', 'average play / session'),
             ('', loads, 'game loads')]
    out.append('<div class="tiles">' + ''.join('<div class="tile %s"><b>%s</b><span>%s</span></div>' % (c, esc(v), esc(t)) for c, v, t in tiles) + '</div>')

    if live and not ip_filter:
        out.append('<h2>Playing now</h2><div class="scroll"><table><tr><th>IP</th><th>Device</th><th>Since</th><th class="n">Played</th></tr>')
        for ip, ua, started, ps in live:
            out.append('<tr><td class="ip"><span class="live-dot"></span><a href="%s">%s</a></td><td>%s</td><td>%s</td><td class="n">%s</td></tr>'
                       % (esc(link(ip=ip)), esc(ip), esc(device(ua)), fmt_time(started), fmt_dur(ps)))
        out.append('</table></div>')

    # per-day chart: the range's days (24 h shows the last 14 days so there is something to compare against; All shows 90)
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
    vmax = max([len(b[0]) for b in buckets] + [1])
    pmax = max([b[1] for b in buckets] + [60])
    out.append('<h2>By day <small>sessions counted on the day they started</small></h2><div class="chart"><div class="legend">'
               '<span><i style="background:var(--bar)"></i>visitors (peak %d)</span><span><i style="background:var(--bar2)"></i>play time (peak %s)</span></div><div class="bars">'
               % (vmax, fmt_dur(pmax if any(b[1] for b in buckets) else 0)))
    for st, (ips, ps) in zip(starts, buckets):
        tip = '%s — %d visitor%s, %s played' % (time.strftime('%a %d %b', time.localtime(st)), len(ips), '' if len(ips) == 1 else 's', fmt_dur(ps))
        out.append('<div class="day" title="%s"><i class="v" style="height:%.1f%%"></i><i class="p" style="height:%.1f%%"></i></div>'
                   % (esc(tip), 100.0 * len(ips) / vmax, 100.0 * ps / pmax))
    out.append('</div><div class="axis"><span>%s</span><span>today</span></div></div>' % time.strftime('%d %b', time.localtime(starts[0])))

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

    def track(self, kind):
        act = getattr(self.server, 'activity', None)
        if act:
            act.touch(self.client_ip(), self.user_agent(), kind)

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
        for name in sorted(os.listdir(d)):
            if not name.endswith('.json') or not SLOT_RE.match(name[:-5]):
                continue
            try:
                with open(os.path.join(d, name), encoding='utf-8') as f:
                    info = json.load(f)
                if os.path.exists(os.path.join(d, name[:-5] + '.save')):
                    out.append({'slot': name[:-5], 'meta': info.get('meta'), 'bytes': info.get('bytes'), 'savedAt': info.get('savedAt')})
            except (OSError, ValueError):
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
        blob, meta_path = os.path.join(d, slot + '.save'), os.path.join(d, slot + '.json')
        if method == 'GET':
            try:
                with open(meta_path, encoding='utf-8') as f:
                    info = json.load(f)
                with open(blob, 'rb') as f:
                    data = f.read()
            except (OSError, ValueError):
                return self.send_json(404, {'error': 'empty slot'})
            return self.send(200, data, 'application/octet-stream', {'X-Save-Encoding': info.get('encoding', 'identity')})
        if self.headers.get('X-Requested-With') != 'moo':     # browsers will not add this header cross-site without CORS
            return self.send_json(403, {'error': 'missing X-Requested-With'})
        if method == 'DELETE':
            for p in (meta_path, blob):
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
            write_atomic(blob, data)                            # blob first: a slot listed by its .json always has its data
            write_atomic(meta_path, json.dumps(info).encode('utf-8'))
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
                    self.track('ping')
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
