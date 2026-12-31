# Scoreboard worker

This worker finds the final Search and Destroy scoreboards in a Twitch VOD and keeps a lossless PNG of each. The bot
(`scoreboards.mjs`) sends it jobs over the LAN and posts the results.

There are two readers:

- **OpenAI (`vision.py`), when `OPENAI_API_KEY` is set.** The API takes images, not video, so the worker cuts the VOD
  into frames. The model finds the final scoreboards and lobby map cards among the keyframes (one each 2 seconds,
  sent small, in batches). Then, for each game, it picks the clearest of about a dozen full resolution frames with
  nothing over the scoreboard, and reads the score, the player table and the map. Its pick is saved untouched.
  If the in-match scoreboard is held open as the last round ends, the stream can skip the VICTORY or DEFEAT screen
  entirely, so the model also finds that scoreboard with a team on 6. It counts as a game only when no end screen
  follows within 3 minutes, and only if the reading is a final score. Its map comes from the scoreboard's own map tag
  when there was no lobby card.
- **The template detector (`detect.py`), without a key.** Ordinary code, free: templates for the screens and digits,
  Tesseract OCR for names and maps.

A game needs a team on 6: one whose scores both read clearly with neither at 6 (a game ended early, VICTORY or DEFEAT
screen or not) isn't posted at all. Either way, anything doubtful (something over the scoreboard, a score that can't be final, a map not in the list,
an unreadable or impossible number) is posted with a ⚠️ for a leader, and an impossible table gives no bonuses.

**OpenAI cost**, by OpenAI's prices at the time of writing: a 70-minute VOD is about 2,100 keyframes. Finding with
`gpt-6.3-astra` is about 380,000 tokens (about $3); picking and reading four games about 130,000 (about $1). Set
`OPENAI_FIND_MODEL=gpt-6-luna` to find with the cheapest model: about 4 cents, so about $1 a series.

- `server.py`: the HTTP API and the job queue. Jobs are kept on disk, so a restart picks up where it was.
- `vision.py`: the OpenAI reader. Its docstring says how it works.
- `detect.py`: frame cutting for the OpenAI reader, and the two-pass template detector. Its docstring says how that works.
- `templates/`: crops of the game's interface (the SEARCH AND DESTROY box, the VICTORY and DEFEAT headings, the
  lobby's mode line) and the score digits 0 to 6, all at 1280x720, and `table_digits.npz`, the player table's digits
  from real scoreboards at 1440p and 1080p.
- `maps.txt`: known map names. A reading a letter or two off becomes the listed spelling; add new maps as they come out.
- `scoreboard-worker.service`: the systemd unit.

## Needs

- Linux with an NVIDIA GPU passed through, or the CPU, which is slower.
- ffmpeg, Tesseract (`tesseract-ocr`), and Python 3.11 or newer.
- A venv with `numpy`, `opencv-python-headless`, `pytesseract` and `yt-dlp`.
- `/etc/scoreboard-worker/env` with:

  ```
  SCOREBOARD_SECRET=<64 hex characters>
  SCOREBOARD_BIND=0.0.0.0:8765
  SCRATCH=/scratch
  # Optional: an OpenAI key turns on the OpenAI reader. The models default to gpt-6.3-astra.
  OPENAI_API_KEY=<an OpenAI API key>
  OPENAI_MODEL=gpt-6.3-astra
  OPENAI_FIND_MODEL=gpt-6.3-astra
  ```

  The secret is the only thing protecting the port. The bot sends it as `SCOREBOARD_WORKER_SECRET`.

## Installing or updating

```
scp server.py detect.py vision.py scoreboard@<worker>:/opt/scoreboard-worker/app/
scp maps.txt scoreboard@<worker>:/opt/scoreboard-worker/app/
scp templates/*.png templates/*.npz scoreboard@<worker>:/opt/scoreboard-worker/app/templates/
ssh scoreboard@<worker> sudo systemctl restart scoreboard-worker
ssh scoreboard@<worker> sudo journalctl -u scoreboard-worker -n 200 --no-pager
```

## How well it works

The test VOD is a 71-minute clan battle of four games. On a GTX 1650 SUPER:

- **Twitch download (1080p60 H.264, the best Twitch offers for this VOD):** all four games were found with the right
  times, results, scores and maps. One losing score was read correctly but flagged as hard to read. Downloading and
  scanning took about 5 minutes.
- **Original upload (1440p60 HEVC):** the same four games, with nothing flagged, in 92 seconds.
- **Player table:** all 288 kills, plants and defuses read correctly on the four scoreboards, at 1440p and from
  Twitch at 1080p. Only 4v4 and 5v5 tables have been seen; a sixth row should work but is untested.
- **Score digits:** all 80 read correctly. That's 72 from the round and final screens at 1440p, and 8 from the final
  screens at 1080p.

Anything it isn't sure of is posted with a ⚠️ and the reason, for a leader to check:

- a heading that doesn't read as VICTORY or DEFEAT,
- a winner's score that isn't 6,
- a losing score it can't read,
- no lobby map card before the game.

## Limits

- It needs a 16:9 VOD with Modern Warfare's layout. If a game update moves the scoreboard, the templates have to be
  cut again from a new VOD.
- Our team is the left side of the scoreboard. That is the side of the player whose stream it is.
- The map comes from the private match lobby's map card. Without one before the game, the map is left blank and the
  game is flagged.
