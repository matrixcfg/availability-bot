"""Scoreboard worker: downloads a Twitch VOD, finds the final Search and Destroy scoreboards, and keeps a lossless PNG
of each until the bot has fetched them. A small HTTP API on the LAN; the bot is the only client.

    POST   /jobs                 {"videoId", "url"}  -> {"id"}   (the same videoId again gives the same job)
    GET    /jobs/<id>                                -> {"state", "progress", "error", "games"}
    GET    /jobs/<id>/files/<name>                   -> image/png
    DELETE /jobs/<id>                                -> stops it and removes its files

Every request needs "Authorization: Bearer <SCOREBOARD_SECRET>". Jobs live in <SCRATCH>/jobs/<id>/job.json, so a
restart picks up where it was. One job runs at a time; the GPU does the decoding.

Settings (environment, from /etc/scoreboard-worker/env under systemd):
    SCOREBOARD_SECRET   required: the shared secret, also set in the bot as SCOREBOARD_WORKER_SECRET
    SCOREBOARD_BIND     default 0.0.0.0:8765
    SCRATCH             default /scratch
    TWITCH_COOKIES      optional: a cookies.txt for subscriber-only VODs
"""

import hmac
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import detect

SECRET = os.environ.get('SCOREBOARD_SECRET', '')
BIND = os.environ.get('SCOREBOARD_BIND', '0.0.0.0:8765')
SCRATCH = Path(os.environ.get('SCRATCH', '/scratch'))
COOKIES = os.environ.get('TWITCH_COOKIES')
JOBS = SCRATCH / 'jobs'
KEEP_DAYS = 3  # finished jobs the bot never removed are cleared after this
VIDEO_URL = re.compile(r'^https://www\.twitch\.tv/videos/(\d{5,15})$')
FILE_NAME = re.compile(r'^[\w-]{1,64}\.png$')

lock = threading.Lock()
wake = threading.Event()
cancelled = set()


def log(*parts):
    print(time.strftime('%Y-%m-%d %H:%M:%S'), *parts, flush=True)


def job_dir(job_id):
    return JOBS / job_id


def read_job(job_id):
    try:
        return json.loads((job_dir(job_id) / 'job.json').read_text())
    except (FileNotFoundError, json.JSONDecodeError):
        return None


def save_job(job):
    path = job_dir(job['id'])
    path.mkdir(parents=True, exist_ok=True)
    temp = path / 'job.json.tmp'
    temp.write_text(json.dumps(job))
    temp.replace(path / 'job.json')


def update(job_id, **fields):
    with lock:
        job = read_job(job_id)
        if job is None:
            return None
        job.update(fields, updated=time.time())
        save_job(job)
        return job


def all_jobs():
    if not JOBS.exists():
        return []
    jobs = [read_job(path.name) for path in JOBS.iterdir() if path.is_dir()]
    return sorted((job for job in jobs if job), key=lambda job: job['created'])


class Cancelled(Exception):
    pass


def download(job, progress):
    """The VOD at source quality, into the job's folder. Returns the file."""
    out = job_dir(job['id']) / 'vod.mp4'
    if out.exists():
        return out
    partial = job_dir(job['id']) / 'vod.part.mp4'
    command = [sys.executable, '-m', 'yt_dlp', '--newline', '--progress', '-N', '8',
               '-f', 'best', '--no-part', '-o', str(partial), job['url']]
    if COOKIES:
        command[3:3] = ['--cookies', COOKIES]  # after '-m yt_dlp'
    process = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    tail = []
    for line in process.stdout:
        tail = (tail + [line.strip()])[-20:]
        found = re.search(r'\[download\]\s+([\d.]+)%', line)
        if found:
            progress('Downloading the VOD: ' + str(int(float(found.group(1)))) + '%')
        if job['id'] in cancelled:
            process.kill()
            raise Cancelled()
    if process.wait() != 0:
        problem = next((line for line in reversed(tail) if 'ERROR' in line), tail[-1] if tail else 'yt-dlp failed')
        raise RuntimeError('download failed: ' + problem[:300])
    partial.replace(out)
    return out


def run(job):
    job_id = job['id']
    last = {'text': None, 'at': 0}

    def progress(text):
        if job_id in cancelled:
            raise Cancelled()
        now = time.time()
        if text != last['text'] and now - last['at'] >= 5:
            last.update(text=text, at=now)
            update(job_id, progress=text)

    update(job_id, state='downloading', progress='Downloading the VOD…', error=None)
    log('job', job_id, 'downloading', job['url'])
    video = download(job, progress)
    update(job_id, state='scanning', progress='Scanning for final scoreboards…')
    log('job', job_id, 'scanning')
    games = detect.scan(video, job_dir(job_id), progress)
    update(job_id, state='done', progress='Done', games=games)
    log('job', job_id, 'done:', len(games), 'games')
    video.unlink(missing_ok=True)  # the PNGs stay until the bot removes the job


def runner():
    while True:
        wake.wait(30)
        wake.clear()
        for job in all_jobs():
            if job['state'] in ('done', 'failed'):
                if time.time() - job['updated'] > KEEP_DAYS * 86400:
                    shutil.rmtree(job_dir(job['id']), ignore_errors=True)
                continue
            try:
                run(job)
            except Cancelled:
                shutil.rmtree(job_dir(job['id']), ignore_errors=True)
                cancelled.discard(job['id'])
                log('job', job['id'], 'cancelled')
            except Exception as error:  # noqa: BLE001 - any failure is reported to the bot, which retries
                log('job', job['id'], 'failed:', repr(error))
                update(job['id'], state='failed', error=str(error)[:500])
                (job_dir(job['id']) / 'vod.mp4').unlink(missing_ok=True)
                (job_dir(job['id']) / 'vod.part.mp4').unlink(missing_ok=True)


class Handler(BaseHTTPRequestHandler):
    server_version = 'ScoreboardWorker/1'

    def log_message(self, fmt, *args):  # requests are not logged: the bot polls every minute
        pass

    def reply(self, status, body=None, content_type='application/json'):
        data = b'' if body is None else body if isinstance(body, bytes) else json.dumps(body).encode()
        self.send_response(status)
        self.send_header('Content-Type', content_type)
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def allowed(self):
        given = self.headers.get('Authorization', '')
        if SECRET and hmac.compare_digest(given.encode(), ('Bearer ' + SECRET).encode()):
            return True
        self.reply(401, {'error': 'unauthorized'})
        return False

    def parts(self):
        return [part for part in self.path.split('?')[0].split('/') if part]

    def do_POST(self):
        if not self.allowed():
            return
        if self.parts() != ['jobs']:
            return self.reply(404, {'error': 'not found'})
        try:
            length = min(int(self.headers.get('Content-Length', 0)), 10000)
            body = json.loads(self.rfile.read(length))
            video_id = str(body['videoId'])
            url = str(body['url'])
        except (ValueError, KeyError, TypeError):
            return self.reply(400, {'error': 'bad request'})
        match = VIDEO_URL.match(url)
        if not match or match.group(1) != video_id:
            return self.reply(400, {'error': 'url must be https://www.twitch.tv/videos/<videoId>'})
        with lock:
            existing = next((job for job in all_jobs() if job['videoId'] == video_id), None)
            if existing:
                return self.reply(200, {'id': existing['id']})
            job = {'id': uuid.uuid4().hex[:16], 'videoId': video_id, 'url': url, 'state': 'queued', 'progress': 'Queued',
                   'error': None, 'games': [], 'created': time.time(), 'updated': time.time()}
            save_job(job)
        log('job', job['id'], 'queued for VOD', video_id)
        wake.set()
        self.reply(200, {'id': job['id']})

    def do_GET(self):
        if not self.allowed():
            return
        parts = self.parts()
        if parts == ['health']:
            return self.reply(200, {'ok': True})
        if len(parts) >= 2 and parts[0] == 'jobs' and re.fullmatch(r'[0-9a-f]{16}', parts[1]):
            job = read_job(parts[1])
            if job is None:
                return self.reply(404, {'error': 'no such job'})
            if len(parts) == 2:
                return self.reply(200, {key: job.get(key) for key in ('state', 'progress', 'error', 'games')})
            if len(parts) == 4 and parts[2] == 'files' and FILE_NAME.match(parts[3]):
                path = job_dir(parts[1]) / parts[3]
                if path.is_file():
                    return self.reply(200, path.read_bytes(), 'image/png')
        self.reply(404, {'error': 'not found'})

    def do_DELETE(self):
        if not self.allowed():
            return
        parts = self.parts()
        if len(parts) == 2 and parts[0] == 'jobs' and re.fullmatch(r'[0-9a-f]{16}', parts[1]):
            job = read_job(parts[1])
            if job is None:
                return self.reply(404, {'error': 'no such job'})
            if job['state'] in ('downloading', 'scanning'):
                cancelled.add(job['id'])  # the runner stops it and removes the folder
            else:
                shutil.rmtree(job_dir(job['id']), ignore_errors=True)
            log('job', job['id'], 'removed')
            return self.reply(200, {'ok': True})
        self.reply(404, {'error': 'not found'})


def main():
    if len(SECRET) < 24:
        sys.exit('Set SCOREBOARD_SECRET (at least 24 characters).')
    JOBS.mkdir(parents=True, exist_ok=True)
    # A job that was running when the worker stopped starts over; its download is kept if it had finished.
    for job in all_jobs():
        if job['state'] in ('downloading', 'scanning'):
            update(job['id'], state='queued', progress='Queued (the scanner restarted)')
    threading.Thread(target=runner, daemon=True).start()
    wake.set()
    host, port = BIND.rsplit(':', 1)
    log('listening on', BIND)
    ThreadingHTTPServer((host, int(port)), Handler).serve_forever()


if __name__ == '__main__':
    main()
