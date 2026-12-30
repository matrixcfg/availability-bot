"""Finds and reads the final Search and Destroy scoreboards with an OpenAI vision model, instead of the templates and OCR.

The API takes images, not video, so the worker cuts the VOD into frames and the model does the rest:

1. Find: every keyframe (one each 2 seconds on Twitch), small, in batches. The model marks the final VICTORY and
   DEFEAT scoreboards, the in-match scoreboard with a team on 6 (a stream can miss the end screen when it is held
   open as the game ends), and the private match lobby's map card.
2. Pick and read: for each game, about a dozen full resolution frames from while its scoreboard was up, and the last
   lobby frame before it. The model picks the clearest frame with nothing over the scoreboard and reads its score,
   player table and the map. That frame is saved untouched as the game's screenshot.

Settings (environment, from /etc/scoreboard-worker/env under systemd):
    OPENAI_API_KEY      turns this on; without it the template detector in detect.py is used
    OPENAI_MODEL        default gpt-6.3-astra: picks and reads the scoreboards
    OPENAI_FIND_MODEL   default OPENAI_MODEL: finds them, a couple of thousand small frames a VOD
"""

import base64
import json
import os
import re
import time
import urllib.error
import urllib.request

import cv2

KEY = os.environ.get('OPENAI_API_KEY', '').strip()
MODEL = os.environ.get('OPENAI_MODEL', '').strip() or 'gpt-6.3-astra'
FIND_MODEL = os.environ.get('OPENAI_FIND_MODEL', '').strip() or MODEL
URL = 'https://api.openai.com/v1/responses'
TIMEOUT = 300
TRIES = 3


def enabled():
    return bool(KEY)


def image(frame, detail, kind='jpg', quality=92):
    """A frame as an input_image part. JPEG to keep requests small; the saved screenshot is a lossless PNG anyway."""
    ok, data = cv2.imencode('.' + kind, frame, [cv2.IMWRITE_JPEG_QUALITY, quality] if kind == 'jpg' else [])
    if not ok:
        raise RuntimeError('could not encode a frame')
    mime = 'jpeg' if kind == 'jpg' else kind
    return {'type': 'input_image', 'image_url': 'data:image/%s;base64,%s' % (mime, base64.b64encode(data).decode()),
            'detail': detail}


def ask(model, content, name, schema):
    """One Responses API call with a strict JSON schema; the answer as a dict. Retries what is worth retrying."""
    body = json.dumps({
        'model': model,
        'input': [{'role': 'user', 'content': content}],
        'text': {'format': {'type': 'json_schema', 'name': name, 'schema': schema, 'strict': True}},
    }).encode()
    problem = None
    for attempt in range(TRIES):
        request = urllib.request.Request(URL, data=body, method='POST', headers={
            'Authorization': 'Bearer ' + KEY, 'Content-Type': 'application/json'})
        try:
            with urllib.request.urlopen(request, timeout=TIMEOUT) as response:
                return _parse(json.loads(response.read()))
        except urllib.error.HTTPError as error:
            try:
                message = json.loads(error.read()).get('error', {}).get('message', '')
            except (ValueError, AttributeError):
                message = ''
            # A bad-key message quotes part of the key: never pass that on, as it ends up in Discord.
            message = re.sub(r'\S*sk-\S+', '[key]', message)
            problem = 'OpenAI said %d %s' % (error.code, message[:200])
            if error.code not in (408, 409, 429) and error.code < 500:
                break
        except (urllib.error.URLError, TimeoutError, ValueError) as error:
            problem = 'OpenAI could not be reached (%s)' % (getattr(error, 'reason', None) or error)
        time.sleep(10 * (attempt + 1))
    raise RuntimeError(problem)


def _parse(answer):
    for item in answer.get('output', []):
        for part in item.get('content', []) or []:
            if part.get('type') == 'refusal':
                raise RuntimeError('OpenAI refused: ' + str(part.get('refusal', ''))[:200])
            if part.get('type') == 'output_text':
                return json.loads(part['text'])
    raise RuntimeError('OpenAI gave no answer (status %s)' % answer.get('status'))


# 1. Find

FIND_PROMPT = """These are frames from a Call of Duty: Modern Warfare Twitch stream, in order, numbered from 0. The
team plays Search and Destroy; a game ends when a team wins 6 rounds.

List only the frames that are one of these, by number:
- "victory": a FINAL scoreboard, with the big heading VICTORY and SEARCH AND DESTROY under it, two big team scores
  and the two player tables.
- "defeat": the same with the big heading DEFEAT.
- "final_tab": the in-match scoreboard (TIME REMAINING top left, SEARCH AND DESTROY top right, two big team scores in
  the middle and the two player tables) where one of the two big scores is 6. The game is over then, and a stream
  sometimes shows only this, with no VICTORY or DEFEAT screen after it. The same scoreboard with neither score at 6 is
  mid-game: leave it out.
- "lobby": the private match lobby, showing the map card with the map's name.

A ROUND WIN or ROUND LOSS screen looks like a final scoreboard but is not one: leave it out. So is anything else.
Count a scoreboard even if something partly covers it. Leave out every other frame."""

FIND_SCHEMA = {
    'type': 'object', 'additionalProperties': False, 'required': ['frames'],
    'properties': {'frames': {'type': 'array', 'items': {
        'type': 'object', 'additionalProperties': False, 'required': ['index', 'kind'],
        'properties': {'index': {'type': 'integer'}, 'kind': {'type': 'string', 'enum': ['victory', 'defeat', 'final_tab', 'lobby']}},
    }}},
}


def small(frame):
    """A keyframe as the find step sends it, encoded at once so a whole VOD's worth fits in memory."""
    return image(frame, 'low', quality=80)


def find(images):
    """[(index, kind)] for a batch of small() frames."""
    content = [{'type': 'input_text', 'text': FIND_PROMPT}]
    for index, part in enumerate(images):
        content += [{'type': 'input_text', 'text': 'Frame %d:' % index}, part]
    answer = ask(FIND_MODEL, content, 'frames', FIND_SCHEMA)
    return [(each['index'], each['kind']) for each in answer['frames'] if 0 <= each['index'] < len(images)]


# 2. Pick and read

READ_PROMPT = """These are frames from a Call of Duty: Modern Warfare Twitch stream, taken a moment apart while one
Search and Destroy game's FINAL scoreboard was on screen, numbered from 0. A game ends when a team wins 6 rounds.
The scoreboard is either the end screen, with the big heading VICTORY or DEFEAT, or the in-match scoreboard (TIME
REMAINING top left) held open as the last round ended, with one team on 6. Some frames may show neither.
{lobby}

pick: the number of the frame to keep as proof of the result. Always pick one: the frame where the big scores and
every player row (names and numbers) are fully drawn and readable, nothing hides any of them (a Windows Start menu, a
popup, a notification, a fade to black), and the sharpest of those. A frame where the player rows are missing,
faded out or still animating in is never a good pick. If no frame is clear, the one that shows the most.

Then read the frame you picked, exactly as shown. Never guess a number you can't see: use null for it.
- covered: true only if something in the frame you picked hides a score, a player name or a number. A small overlay
  that hides none of them (a voice chat or stream widget at the edge, the FPS counter, a music widget) doesn't count.
- result: "victory" if the big heading says VICTORY (top left), "defeat" if it says DEFEAT (top right). On the
  in-match scoreboard: "victory" if the left score is 6, "defeat" if the right one is.
- us: the big score on the left (our team's). them: the big score on the right.
- players.us: the left table, top to bottom: the PLAYER name exactly as written, KILLS, PLANTS, DEFUSES. Not the
  SCORE column. players.them: the right table the same way. Only rows with a player.
- map: {maps}
- notes: only if covered, what hides what, in a few words. Otherwise ""."""

_number = {'type': ['integer', 'null']}
_player = {
    'type': 'object', 'additionalProperties': False, 'required': ['name', 'kills', 'plants', 'defuses'],
    'properties': {'name': {'type': 'string'}, 'kills': _number, 'plants': _number, 'defuses': _number},
}
READ_SCHEMA = {
    'type': 'object', 'additionalProperties': False,
    'required': ['pick', 'covered', 'result', 'us', 'them', 'map', 'players', 'notes'],
    'properties': {
        'pick': _number,
        'covered': {'type': 'boolean'},
        'result': {'type': ['string', 'null'], 'enum': ['victory', 'defeat', None]},
        'us': _number,
        'them': _number,
        'map': {'type': ['string', 'null']},
        'players': {
            'type': 'object', 'additionalProperties': False, 'required': ['us', 'them'],
            'properties': {'us': {'type': 'array', 'items': _player}, 'them': {'type': 'array', 'items': _player}},
        },
        'notes': {'type': 'string'},
    },
}


def read(frames, lobby, maps):
    """The model's pick of a game's frames and its reading of that frame, as READ_SCHEMA's dict. lobby: the last
    lobby frame before the game, or None."""
    listed = ', '.join(maps)
    prompt = READ_PROMPT.replace('{lobby}', 'After them is the lobby from before the game, with its map card.'
                                 if lobby is not None else '')
    where = ('the map name on the lobby map card' if lobby is not None else
             'the small map name under SEARCH AND DESTROY at the top right of the scoreboard, null if none shows')
    prompt = prompt.replace('{maps}', where + ('. It is one of: %s. Give it as spelled there, or null if it is not '
                                               'one of them.' % listed if listed else ', as written.'))
    content = [{'type': 'input_text', 'text': prompt}]
    for index, frame in enumerate(frames):
        content += [{'type': 'input_text', 'text': 'Frame %d:' % index}, image(frame, 'original')]
    if lobby is not None:
        content += [{'type': 'input_text', 'text': 'Lobby:'}, image(lobby, 'original')]
    answer = ask(MODEL, content, 'scoreboard', READ_SCHEMA)
    if answer['pick'] is not None and not 0 <= answer['pick'] < len(frames):
        answer['pick'] = None
    return answer
