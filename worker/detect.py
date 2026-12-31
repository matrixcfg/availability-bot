"""Finds the final Search and Destroy scoreboards in a VOD and saves the clearest frame of each, untouched.

Pass 1 reads only the keyframes (one every 2 seconds on Twitch) at half resolution, so a 71-minute VOD takes about a
minute. A frame is a final scoreboard when it has the boxed SEARCH AND DESTROY label with VICTORY beside it on the
left or DEFEAT on the right. ROUND WIN and ROUND LOSS screens look the same apart from that heading, so the heading
decides, and OCR of the heading and the winner's 6 confirm it. Keyframes of the same scoreboard are one game.

Pass 2 decodes every frame around each game at full resolution, keeps the ones where the scoreboard is fully drawn
and still (the digits glitch while they animate in), and picks the sharpest. That frame is written as a lossless PNG
exactly as decoded: nothing is drawn on it, scaled or touched up. The scores are read from it with OCR.

The player table under the score is read too: each player's name with OCR, and their kills, plants and defuses by
matching each digit's shape against digits cut from real scoreboards (templates/table_digits.npz).

The map is not on the final scoreboard. It is read from the private match lobby's map card, the last one shown between
the previous game's scoreboard and this one.

The layout is Modern Warfare's at 16:9; coordinates are in a 1280x720 frame and scaled for others.
"""

import json
import re
import subprocess
from collections import Counter
from difflib import SequenceMatcher
from pathlib import Path

import cv2
import numpy as np
import pytesseract

import vision

TEMPLATES = Path(__file__).parent / 'templates'
MAPS_FILE = Path(__file__).parent / 'maps.txt'
W, H = 1280, 720


def _template(name):
    image = cv2.imread(str(TEMPLATES / name), cv2.IMREAD_GRAYSCALE)
    if image is None:
        raise RuntimeError('missing template ' + name)
    return image


BOX = _template('box.png')
VICTORY = _template('victory.png')
DEFEAT = _template('defeat.png')
LOBBY_MODE = _template('lobby_mode.png')

# Search areas, (x0, y0, x1, y1) in the 1280x720 frame, a little larger than the templates so small shifts still match.
BOX_LEFT, BOX_RIGHT = (40, 115, 290, 175), (1000, 115, 1240, 175)
HEAD_LEFT, HEAD_RIGHT = (30, 30, 320, 130), (980, 30, 1260, 130)
LOBBY_AREA = (80, 620, 400, 675)
# Where the numbers and the table are, for picking the clearest frame.
DIGIT_LEFT, DIGIT_RIGHT = (420, 190, 520, 310), (760, 190, 860, 310)
TABLE = (60, 390, 1220, 560)
# The lobby card's map name, in the 1280x720 frame.
MAP_NAME = (100, 611, 380, 644)

BOX_MIN = 0.9
HEAD_MIN = 0.75
GAP = 60  # seconds: keyframes of a final scoreboard closer than this are the same game
STILL = 2.0  # mean pixel change between frames below which the scoreboard has stopped moving


def _match(gray, template, area):
    x0, y0, x1, y1 = area
    return float(cv2.matchTemplate(gray[y0:y1, x0:x1], template, cv2.TM_CCOEFF_NORMED).max())


def classify(gray):
    """'victory', 'defeat' or None for a 1280x720 grey frame."""
    if _match(gray, BOX, BOX_LEFT) >= BOX_MIN and _match(gray, VICTORY, HEAD_LEFT) >= HEAD_MIN:
        return 'victory'
    if _match(gray, BOX, BOX_RIGHT) >= BOX_MIN and _match(gray, DEFEAT, HEAD_RIGHT) >= HEAD_MIN:
        return 'defeat'
    return None


def _probe(video):
    out = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries',
                          'stream=width,height:format=duration', '-of', 'json', str(video)],
                         capture_output=True, text=True, check=True).stdout
    info = json.loads(out)
    stream = info['streams'][0]
    return int(stream['width']), int(stream['height']), float(info['format']['duration'])


def _decode(video, size, start=None, length=None, keyframes=False, colour=False):
    """Yields (time, frame) from ffmpeg, decoding on the GPU when it can. Times of keyframes come from showinfo."""
    width, height = size
    channels = 3 if colour else 1
    # showinfo prints each frame's time at the info level, on stderr.
    command = ['ffmpeg', '-nostdin', '-hide_banner', '-v', 'info', '-hwaccel', 'auto']
    if keyframes:
        command += ['-skip_frame', 'nokey']
    if start is not None:
        command += ['-ss', '%.3f' % start]
    if length is not None:
        command += ['-t', '%.3f' % length]
    command += ['-i', str(video), '-an', '-sn', '-fps_mode', 'passthrough']
    filters = 'showinfo' + (',scale=%d:%d' % (width, height) if size != _native(video) else '')
    command += ['-vf', filters, '-f', 'rawvideo', '-pix_fmt', 'bgr24' if colour else 'gray', '-']
    process = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    times = _Times(process.stderr)
    frame_bytes = width * height * channels
    try:
        while True:
            data = process.stdout.read(frame_bytes)
            if len(data) < frame_bytes:
                break
            frame = np.frombuffer(data, np.uint8).reshape((height, width, channels) if colour else (height, width))
            yield (start or 0) + times.next(), frame
    finally:
        process.stdout.close()
        process.kill()
        process.wait()


_native_sizes = {}


def _native(video):
    if video not in _native_sizes:
        _native_sizes[video] = _probe(video)[:2]
    return _native_sizes[video]


class _Times:
    """Frame times from ffmpeg's showinfo lines on stderr, read as frames arrive."""

    def __init__(self, stream):
        self.stream = stream

    def next(self):
        for raw in self.stream:
            line = raw.decode(errors='replace')
            found = re.search(r'pts_time:\s*([\d.]+)', line)
            if found and 'Parsed_showinfo' in line:
                return float(found.group(1))
        return 0.0


def _area(image, area, scale):
    x0, y0, x1, y1 = (round(value * scale) for value in area)
    return image[y0:y1, x0:x1]


def _ocr(image, config):
    return pytesseract.image_to_string(image, config=config).strip()


def read_heading(frame, result, scale):
    """OCR of the heading, as a check: True when it says VICTORY or DEFEAT."""
    area = HEAD_LEFT if result == 'victory' else HEAD_RIGHT
    gray = cv2.cvtColor(_area(frame, area, scale), cv2.COLOR_BGR2GRAY)
    text = _ocr(cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV | cv2.THRESH_OTSU)[1], '--psm 7')
    return re.sub(r'[^A-Z]', '', text.upper())


def digit_shape(crop, brightness, kernel, keep=None):
    """The big score's shape in a colour crop: white on black, 40x64, or None. The digits are saturated blue or red.
    The loser's is dimmer, with scanlines through it and a fainter ghost copy beside it: pixels dimmer than
    `brightness` times the crop's brightest are dropped (the ghost), and a `kernel` closing fills the scanlines.
    When the ghost is as bright as the digit it joins it; it is always on the outer side (left of our score, right of
    theirs), so keep='left' or 'right' keeps only a digit's width on the inner side."""
    hsv = cv2.cvtColor(crop, cv2.COLOR_BGR2HSV)
    saturated = hsv[:, :, 1] > 80
    if not saturated.any():
        return None
    value = np.where(saturated, hsv[:, :, 2], 0).astype(np.uint8)
    otsu, _ = cv2.threshold(value[saturated], 0, 255, cv2.THRESH_BINARY | cv2.THRESH_OTSU)
    level = max(otsu, 90, brightness * np.percentile(value[saturated], 99))
    mask = ((value > level) & saturated).astype(np.uint8) * 255
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, np.ones(kernel, np.uint8))
    count, labels, stats, _ = cv2.connectedComponentsWithStats(mask)
    if count < 2:
        return None
    biggest = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
    x, y, w, h = stats[biggest, :4]
    if h < crop.shape[0] * 0.4:
        return None
    shape = np.where(labels[y:y + h, x:x + w] == biggest, 255, 0).astype(np.uint8)
    width = round(h * DIGIT_ASPECT)
    if keep and w > width:
        shape = shape[:, :width] if keep == 'left' else shape[:, w - width:]
    return cv2.resize(shape, (40, 64), interpolation=cv2.INTER_AREA).astype(np.float32)


# Digit shapes cut from round-end screens of the test VOD, one or two of each, in the 40x64 form above.
DIGITS = [(int(path.stem.split('-')[1]), cv2.imread(str(path), cv2.IMREAD_GRAYSCALE).astype(np.float32))
          for path in sorted(TEMPLATES.glob('digit-*.png'))]
# Tried in order until one reads confidently. On the 72 scores of the test VOD's round and final screens the first
# reads all but a thin dim 1, which the second gets.
DIGIT_STEPS = [(0.7, (7, 7)), (0.6, (13, 3)), (0.0, (13, 3))]
DIGIT_ASPECT = 0.56  # a digit's width for its height, in this font


def read_digit(frame, area, scale):
    """The big team score in that area as (digit, sure), or (None, False). A digit is sure when its shape matches one
    clearly (0.6, and 0.05 ahead of the next digit). Failing that, the best of the weaker matches, when it is still
    well ahead of the next (0.35, and 0.1 ahead), comes back not sure, so the game is flagged for a leader to check."""
    crop = _area(frame, area, scale)
    inner = 'left' if area == DIGIT_RIGHT else 'right'
    guess = None
    for brightness, kernel, keep in [step + (None,) for step in DIGIT_STEPS] + [step + (inner,) for step in DIGIT_STEPS]:
        shape = digit_shape(crop, brightness, kernel, keep)
        if shape is None:
            continue
        scores = {}
        for digit, template in DIGITS:
            score = float(cv2.matchTemplate(shape, template, cv2.TM_CCOEFF_NORMED)[0, 0])
            scores[digit] = max(scores.get(digit, -1.0), score)
        (best, score), (_, second) = sorted(scores.items(), key=lambda item: -item[1])[:2]
        if score >= 0.6 and score - second >= 0.05:
            return best, True
        if score >= 0.35 and score - second >= 0.1 and (guess is None or score - second > guess[1]):
            guess = (best, score - second)
    return (guess[0], False) if guess else (None, False)


def read_map(gray_full):
    """The map name on the lobby card, upper case as shown, or None. The name is a light grey a little brighter than
    anything around it on the card, so only pixels within a few levels of the crop's brightest are kept."""
    scale = gray_full.shape[1] / W
    crop = _area(gray_full, MAP_NAME, scale)
    if scale < 2:
        crop = cv2.resize(crop, None, fx=2 / scale, fy=2 / scale, interpolation=cv2.INTER_CUBIC)
    level = max(100, np.percentile(crop, 99) - 10)
    binary = cv2.copyMakeBorder(np.where(crop > level, 0, 255).astype(np.uint8), 15, 15, 15, 15, cv2.BORDER_CONSTANT, value=255)
    text = re.sub(r'[^A-Z0-9 ]', '', _ocr(binary, '--psm 7 -c tessedit_char_whitelist="ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 "').upper())
    text = re.sub(r'\s+', ' ', text).strip()
    return text if 3 <= len(text.replace(' ', '')) <= 24 else None


def map_before(readings, before, after=0):
    """The map of a game that ended at `before`: from the last lobby visit before it (readings closer than a minute
    apart), the last run of readings that agree, by vote, so one misread letter does not win. The host can change the
    map while everyone waits, and the card shows the last game's map at first, so only the end of the visit counts."""
    visit = []
    for at, name in readings:
        if at <= after:  # from before the previous game ended: a game with no lobby card of its own gets no map
            continue
        if at >= before:
            break
        if visit and at - visit[-1][0] > GAP:
            visit = []
        visit.append((at, name))
    if not visit:
        return None
    similar = lambda a, b: SequenceMatcher(None, a, b).ratio() >= 0.7
    run = [visit[-1][1]]
    for _, name in reversed(visit[:-1]):
        if not similar(name, run[0]):
            break
        run.append(name)
    return known_map(Counter(run).most_common(1)[0][0])


def known_map(name):
    """A map name as maps.txt spells it when the reading is close to one (a letter or two off), else as read. Close is
    0.75 alike, or 0.6 when no other map comes near (MIMSTR, NI read as M and the Y lost, is 0.71 Ministry)."""
    known = known_maps()
    if not known:
        return name.title()
    same = lambda each: SequenceMatcher(None, name.replace(' ', '').upper(), each.replace(' ', '').upper()).ratio()
    ranked = sorted(known, key=same, reverse=True)
    best, second = same(ranked[0]), same(ranked[1]) if len(ranked) > 1 else 0.0
    return ranked[0] if best >= 0.75 or (best >= 0.6 and best - second >= 0.2) else name.title()


def known_maps():
    return [line.strip() for line in MAPS_FILE.read_text().splitlines() if line.strip() and not line.startswith('#')] \
        if MAPS_FILE.exists() else []


# The player table: rows from the top, in the 1280x720 frame, and each side's columns as (x0, x1).
TABLE_TOP, TABLE_ROW = 421, 26.65
TABLE_ROWS = 6  # 6v6 at most; only 4v4 and 5v5 tables have been seen
TABLE_COLUMNS = {
    'us': {'name': (170, 325), 'kills': (403, 475), 'plants': (478, 550), 'defuses': (553, 625)},
    'them': {'name': (757, 912), 'kills': (990, 1062), 'plants': (1065, 1137), 'defuses': (1140, 1212)},
}
TABLE_SURE = 0.1  # how far ahead of the next digit a table digit's best match must be to count as read
GLYPH_W, GLYPH_H = 14, 22
_table = np.load(TEMPLATES / 'table_digits.npz')
TABLE_DIGITS = list(zip(_table['digits'].tolist(), _table['shapes'].astype(np.float32)))


def _table_cell(frame, x0, x1, row):
    """A table cell, grey, at 2 pixels per 1280-frame unit, the brighter of each pixel's colours (the player's own
    row is yellow)."""
    scale = frame.shape[1] / W
    y0, y1 = int((TABLE_TOP + row * TABLE_ROW + 3) * scale), int((TABLE_TOP + (row + 1) * TABLE_ROW - 3) * scale)
    cell = frame[y0:y1, int(x0 * scale):int(x1 * scale)].max(axis=2)
    return cv2.resize(cell, None, fx=2 / scale, fy=2 / scale, interpolation=cv2.INTER_CUBIC)


def table_glyphs(frame, x0, x1, row):
    """The digits in a table cell, left to right, each as a GLYPH_W x GLYPH_H shape; [] for an empty cell."""
    cell = _table_cell(frame, x0, x1, row)
    if int(cell.max()) - int(np.median(cell)) < 60:
        return []
    _, binary = cv2.threshold(cell, 0, 255, cv2.THRESH_BINARY | cv2.THRESH_OTSU)
    columns = np.where(binary.max(axis=0) > 0)[0]
    if not len(columns):
        return []
    runs, start, previous = [], columns[0], columns[0]
    for column in columns[1:]:
        if column > previous + 1:
            runs.append((start, previous))
            start = column
        previous = column
    runs.append((start, previous))
    glyphs = []
    for a, z in runs:
        piece = binary[:, a:z + 1]
        rows = np.where(piece.max(axis=1) > 0)[0]
        if len(rows) < 0.2 * binary.shape[0] or z - a < 1:
            continue
        glyphs.append(cv2.resize(piece[rows[0]:rows[-1] + 1], (GLYPH_W, GLYPH_H), interpolation=cv2.INTER_AREA).astype(np.float32))
    return glyphs


def read_number(frame, x0, x1, row):
    """A table cell's number as (number, sure), or (None, False) when the cell is empty."""
    glyphs = table_glyphs(frame, x0, x1, row)
    if not glyphs:
        return None, False
    digits, sure = '', True
    for glyph in glyphs:
        scores = {}
        for digit, template in TABLE_DIGITS:
            score = float(cv2.matchTemplate(glyph, template, cv2.TM_CCOEFF_NORMED)[0, 0])
            scores[digit] = max(scores.get(digit, -1.0), score)
        (best, score), (_, second) = sorted(scores.items(), key=lambda item: -item[1])[:2]
        digits += str(best)
        sure = sure and score - second >= TABLE_SURE
    return int(digits), sure


def read_name(frame, x0, x1, row):
    """A player's name as OCR reads it (styled letters come out as their nearest plain ones), or ''."""
    cell = _table_cell(frame, x0, x1, row)
    level = max(110, int(np.percentile(cell, 99)) - 60)
    binary = cv2.copyMakeBorder(np.where(cell >= level, 0, 255).astype(np.uint8), 10, 10, 10, 10, cv2.BORDER_CONSTANT, value=255)
    return re.sub(r'\s+', ' ', _ocr(binary, '--psm 7')).strip()


def read_table(frame, names=True):
    """{'us': [...], 'them': [...]}: each side's players top to bottom as {name, kills, plants, defuses, sure}. A row
    with no kills number is no player (an empty cell is never taken as 0). names=False skips the slow name OCR."""
    table = {}
    for side, columns in TABLE_COLUMNS.items():
        players = []
        for row in range(TABLE_ROWS):
            kills, kills_sure = read_number(frame, *columns['kills'], row)
            if kills is None:
                break
            plants, plants_sure = read_number(frame, *columns['plants'], row)
            defuses, defuses_sure = read_number(frame, *columns['defuses'], row)
            players.append({'name': read_name(frame, *columns['name'], row) if names else '', 'kills': kills,
                            'plants': plants, 'defuses': defuses, 'sure': kills_sure and plants_sure and defuses_sure
                            and plants is not None and defuses is not None})
        table[side] = players
    return table


# The most a player can get in one Search and Destroy game: 11 rounds at most (6-5), one plant or defuse a round, and
# no more kills a round than the other side has players.
MOST_ROUNDS = 11


def table_whole(table):
    """True when a read table could be a real one: both sides there (not always the same size: players leave) and every
    number possible. Anything over the top (a 3-digit kills count) means something was covering the table, like a
    menu or an overlay."""
    us, them = table.get('us', []), table.get('them', [])
    if len(us) < 2 or len(them) < 2:
        return False
    for player in us + them:
        if player['plants'] is None or player['defuses'] is None:
            return False
        if player['kills'] > MOST_ROUNDS * len(us) or player['plants'] > MOST_ROUNDS or player['defuses'] > MOST_ROUNDS:
            return False
    return True


def score_whole(frame, result, scale):
    """True when the big score reads as a final one: the winner's 6, and a losing score of 0 to 5."""
    us, _ = read_digit(frame, DIGIT_LEFT, scale)
    them, _ = read_digit(frame, DIGIT_RIGHT, scale)
    winner, loser = (us, them) if result == 'victory' else (them, us)
    return winner == 6 and loser is not None and loser <= 5


def _clearness(gray):
    """How sharp the numbers and table are: the variance of the Laplacian."""
    parts = [_area(gray, area, gray.shape[1] / W) for area in (DIGIT_LEFT, DIGIT_RIGHT, TABLE)]
    return float(sum(cv2.Laplacian(part, cv2.CV_64F).var() for part in parts))


def pass_one(video, duration, progress):
    """Final scoreboard keyframes [(time, result)] and lobby map readings [(time, map)]."""
    finals, maps = [], []
    last_lobby = -999
    for at, gray in _decode(video, (W, H), keyframes=True):
        progress('Pass 1: %d%%' % min(99, 100 * at / max(duration, 1)))
        result = classify(gray)
        if result:
            finals.append((at, result))
        elif at - last_lobby >= 10 and _match(gray, LOBBY_MODE, LOBBY_AREA) >= 0.8:
            last_lobby = at
            # The name is read from a full resolution frame: small text at half size reads badly.
            for _, full in _decode(video, _native(video), start=at, length=0.05):
                name = read_map(cv2.cvtColor(full, cv2.COLOR_BGR2GRAY) if full.ndim == 3 else full)
                if name:
                    maps.append((at, name))
                break
    return finals, maps


def group(finals):
    """[[first, last, result]] per game from the final scoreboard keyframes."""
    games = []
    for at, result in finals:
        if games and at - games[-1][1] <= GAP and games[-1][2] == result:
            games[-1][1] = at
        else:
            games.append([at, at, result])
    return games


def best_frame(video, first, last, result, duration):
    """The clearest still frame of a final scoreboard, at full resolution: (time, bgr frame, whole) or None.

    Sharpness alone is not enough: a Start menu or overlay over the scoreboard is crisp text and wins on it. So a frame
    whose score and table both read as possible beats any that don't, and one with only a possible table beats one
    with neither. whole is True only for the first kind."""
    start = max(0.0, first - 3)
    length = min(duration, last + 4) - start
    native = _native(video)
    scale = native[0] / W
    best, previous, checked = None, None, -999.0
    for at, frame in _decode(video, native, start=start, length=length, colour=True):
        small = cv2.resize(cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY), (W, H), interpolation=cv2.INTER_AREA)
        moving = None if previous is None else float(np.mean(cv2.absdiff(small, previous)))
        previous = small
        if classify(small) != result or moving is None or moving > STILL:
            continue
        clear = _clearness(small)
        # Reading the table takes about a tenth of a second, so only frames that could win are read: a clearer one,
        # or, while no whole one has been found, one every quarter second.
        if best is not None and clear <= best[0][1] and (best[0][0] == 2 or at - checked < 0.25):
            continue
        checked = at
        table = table_whole(read_table(frame, names=False))
        rank = (2 if table and score_whole(frame, result, scale) else 1 if table else 0, clear)
        if best is None or rank > best[0]:
            best = (rank, at, frame.copy())
    return (best[1], best[2], best[0][0] == 2) if best else None


def scan(video, folder, progress):
    """[{offset, result, us, them, map, review, why, file, players, reader}] for each completed game, oldest first.
    Each PNG is saved in folder under its file name. With an OpenAI key the model finds and reads the scoreboards
    (vision.py); without one the templates and OCR here do."""
    video = Path(video)
    width, height, duration = _probe(video)
    if abs(width / height - 16 / 9) > 0.02:
        raise RuntimeError('the VOD is %dx%d; only 16:9 is supported' % (width, height))
    if vision.enabled():
        return scan_with_vision(video, folder, progress, duration)
    scale = width / W
    finals, maps = pass_one(video, duration, progress)
    games = group(finals)
    found = []
    for number, (first, last, result) in enumerate(games, 1):
        progress('Pass 2: game %d of %d' % (number, len(games)))
        picked = best_frame(video, first, last, result, duration)
        if not picked:
            continue
        at, frame, whole = picked
        game = read_locally(frame, result, scale, whole, map_before(maps, first, games[number - 2][1] if number > 1 else 0))
        if game.pop('early'):
            continue
        found.append(save_game(folder, len(found) + 1, at, frame, game))
    return found


def ended_early(us, them):
    """True when both scores were read and neither team got to 6: a game ended early (a forfeit, the host ending
    it), which isn't a played game. A score that couldn't be read is left for a leader to check instead."""
    return isinstance(us, int) and isinstance(them, int) and 6 not in (us, them)


def save_game(folder, number, at, frame, game):
    """Writes the game's frame as a lossless PNG, untouched, and gives the game as the bot gets it."""
    file = 'game-%d.png' % number
    if not cv2.imwrite(str(Path(folder) / file), frame, [cv2.IMWRITE_PNG_COMPRESSION, 6]):
        raise RuntimeError('could not save ' + file)
    why = game.pop('why')
    return {'offset': round(at, 2), **game, 'review': bool(why), 'why': '; '.join(why) or None, 'file': file}


FIND_BATCH = 40       # small frames a find request
FIND_PARALLEL = 4     # find requests at once
FIND_SIZE = (768, 432)
PICK_FRAMES = 12      # full resolution frames the model picks a game's screenshot from
HELD_BEFORE_END = 180  # seconds: an end screen this soon after a held in-match scoreboard is the same game's


def scan_with_vision(video, folder, progress, duration):
    """scan(), with the OpenAI model finding the scoreboards, picking each one's frame and reading it."""
    from concurrent.futures import ThreadPoolExecutor
    progress('Pass 1: cutting the VOD into frames')
    keyframes = [(at, vision.small(frame)) for at, frame in _decode(video, FIND_SIZE, keyframes=True, colour=True)]
    batches = [keyframes[start:start + FIND_BATCH] for start in range(0, len(keyframes), FIND_BATCH)]
    marks, done = [], [0]

    def find(batch):
        found = [(batch[index][0], kind) for index, kind in vision.find([part for _, part in batch])]
        done[0] += 1
        progress('Pass 1: looking for scoreboards, %d%%' % (100 * done[0] // len(batches)))
        return found

    with ThreadPoolExecutor(FIND_PARALLEL) as pool:
        for found in pool.map(find, batches):
            marks += found
    marks.sort()
    games = group([(at, kind) for at, kind in marks if kind in ('victory', 'defeat')])
    # The in-match scoreboard with a team on 6 is a game only when no end screen follows it: held open as the game
    # ends, it can be all the stream shows. Its result comes from the reading.
    for held in group([(at, 'held') for at, kind in marks if kind == 'final_tab']):
        if not any(held[0] - GAP <= first <= held[1] + HELD_BEFORE_END for first, _, _ in games):
            games.append(held)
    games.sort()
    lobbies = [at for at, kind in marks if kind == 'lobby']
    native = _native(video)
    known = known_maps()
    found = []
    for number, (first, last, result) in enumerate(games, 1):
        progress('Pass 2: game %d of %d, picking and reading its scoreboard' % (number, len(games)))
        # Frames from the first keyframe it was seen on to just after the last, spread evenly.
        start, end = max(0.0, first - 0.5), min(duration, last + 2.0)
        step = max(0.25, (end - start) / PICK_FRAMES)
        frames, next_at = [], start
        for at, frame in _decode(video, native, start=start, length=end - start, colour=True):
            if at >= next_at and len(frames) < PICK_FRAMES:
                frames.append((at, frame.copy()))
                next_at = at + step
        if not frames:
            continue
        previous_end = games[number - 2][1] if number > 1 else 0
        lobby_at = next((at for at in reversed(lobbies) if previous_end < at < first), None)
        lobby = next((frame for _, frame in _decode(video, native, start=lobby_at, length=0.05, colour=True)), None) \
            if lobby_at is not None else None
        held = result == 'held'
        try:
            seen = vision.read([frame for _, frame in frames], lobby, known)
        except Exception as error:
            if held:  # only ever seen on the in-match scoreboard: without a reading it isn't known to be a game
                continue
            at, frame = frames[len(frames) // 2]
            found.append(save_game(folder, len(found) + 1, at, frame, {
                'result': result, 'us': None, 'them': None, 'map': None, 'players': {'us': [], 'them': []},
                'reader': vision.MODEL, 'why': ["the scoreboard couldn't be read (%s)" % error]}))
            continue
        if held:
            # The result is whichever side is on 6; a misread mid-game scoreboard (no 6 after all) is no game.
            result = 'victory' if seen['us'] == 6 else 'defeat' if seen['them'] == 6 else None
            if not result or not final_score(result, seen['us'], seen['them']):
                continue
            seen['result'] = result
        elif ended_early(seen['us'], seen['them']):
            continue
        at, frame = frames[seen['pick'] if seen['pick'] is not None else len(frames) // 2]
        found.append(save_game(folder, len(found) + 1, at, frame, checked(seen, result, known, lobby is not None)))
    return found


def checked(seen, found_as, known, had_lobby):
    """The model's reading as a game, with anything doubtful flagged for a leader: something over the scoreboard, a
    score that can't be final, a map not in the list, a number it couldn't see or that's impossible."""
    why = []
    if seen['pick'] is None or seen['covered']:
        # Its notes only here: otherwise they are remarks (styled names, which frame it picked), not doubts.
        why.append('something covers part of the scoreboard in every frame%s' % (': ' + seen['notes'].rstrip('. ') if seen['notes'] else ''))
    result = seen['result'] or found_as
    if seen['result'] and seen['result'] != found_as:
        why.append('first seen as a %s, then read as %s' % (found_as.upper(), seen['result'].upper()))
    us, them = seen['us'], seen['them']
    if not final_score(result, us, them):
        why.append('the score read as %s-%s, which is not a final score' % ('?' if us is None else us, '?' if them is None else them))
    name = seen['map']
    if name and known and name not in known:
        name = known_map(name)
        if name not in known:
            why.append('map read as "%s", which is not in the map list' % name)
    if not name:
        why.append('map not found in the lobby' if not had_lobby else "the lobby's map card couldn't be read")
    players = {side: [{**row, 'sure': None not in (row['kills'], row['plants'], row['defuses'])} for row in seen['players'][side]]
               for side in ('us', 'them')}
    if seen['pick'] is None or seen['covered'] or not table_whole(
            {side: [{**row, 'kills': row['kills'] or 0} for row in rows] for side, rows in players.items()}):
        why.append("the player table couldn't be read, so no bonuses were taken from it")
        players = {'us': [], 'them': []}
    elif any(not row['sure'] for rows in players.values() for row in rows):
        why.append('some of the player table was unreadable')
    return {'result': result, 'us': us, 'them': them, 'map': name, 'players': players, 'reader': vision.MODEL, 'why': why}


def final_score(result, us, them):
    """True when a final score is possible: the winner on 6, the loser on 0 to 5."""
    winner, loser = (us, them) if result == 'victory' else (them, us)
    return winner == 6 and isinstance(loser, int) and 0 <= loser <= 5


def read_locally(frame, result, scale, whole, name):
    """The detector's own reading of a final scoreboard frame: {result, us, them, map, players, reader, why}. name is
    the map from the lobby readings, or None."""
    why = [] if whole else ['the scoreboard looked covered (a menu or overlay?) in every frame']
    heading = read_heading(frame, result, scale)
    if heading not in ('VICTORY', 'DEFEAT'):
        why.append('heading read as "%s"' % heading)
    (us, us_sure), (them, them_sure) = read_digit(frame, DIGIT_LEFT, scale), read_digit(frame, DIGIT_RIGHT, scale)
    early = us_sure and them_sure and ended_early(us, them)  # both digits clear, and neither is 6
    winner, loser, loser_sure = (us, them, them_sure) if result == 'victory' else (them, us, us_sure)
    if winner != 6:
        why.append("the winner's score didn't read as 6")
    if loser is None or loser > 5:
        why.append("the losing score couldn't be read")
        loser = None
    elif not loser_sure:
        why.append('the losing score (%d) was hard to read' % loser)
    us, them = (6, loser) if result == 'victory' else (loser, 6)
    if not name:
        why.append('map not found in the lobby')
    elif known_maps() and name not in known_maps():
        why.append('map read as "%s", which is not in the map list' % name)
    players = read_table(frame)
    if not table_whole(players):
        # A covered table reads as junk (a 164-kill game): give no bonuses from it at all.
        why.append("the player table couldn't be read, so no bonuses were taken from it")
        players = {'us': [], 'them': []}
    return {'result': result, 'us': us, 'them': them, 'map': name, 'players': players, 'reader': 'detector', 'why': why,
            'early': early}
