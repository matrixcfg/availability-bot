"""Builds the README images: Discord-style mockups with made-up names, rendered by headless Edge.

Run from the repo root:  python docs/mockups/render.py
Writes docs/mockups/*.html (the sources) and docs/images/*.png plus docs/images/lineup-buttons.gif.
"""
import pathlib
import subprocess
import tempfile
import time

from PIL import Image, ImageChops

ROOT = pathlib.Path(__file__).resolve().parents[2]
MOCKUPS = ROOT / 'docs' / 'mockups'
IMAGES = ROOT / 'docs' / 'images'
EDGE = r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
BG = (49, 51, 56)  # Discord's dark chat background, #313338

STYLE = """
<style>
  body { margin: 0; background: #313338; font-family: 'Segoe UI', 'Helvetica Neue', Arial, sans-serif; color: #dbdee1; }
  .wrap { width: 640px; padding: 20px 24px; }
  .msg { display: flex; gap: 14px; margin: 0 0 18px; }
  .avatar { width: 40px; height: 40px; border-radius: 50%; flex: none; display: flex; align-items: center;
            justify-content: center; font-weight: 600; font-size: 13px; color: #fff; }
  .bot { background: #5865f2; }
  .person { background: #3ba55c; }
  .name { font-weight: 600; color: #f2f3f5; margin-right: 6px; }
  .app { background: #5865f2; color: #fff; font-size: 10px; font-weight: 600; padding: 1px 4px; border-radius: 3px;
         margin-right: 6px; vertical-align: 1px; }
  .time { color: #949ba4; font-size: 12px; }
  .body { line-height: 1.45; font-size: 15px; flex: 1; min-width: 0; }
  .line { margin: 2px 0; }
  h2 { font-size: 20px; margin: 4px 0; color: #f2f3f5; }
  .mention { background: rgba(88, 101, 242, .3); color: #c9cdfb; border-radius: 3px; padding: 0 2px; font-weight: 500; }
  .role { background: rgba(155, 89, 182, .25); color: #d4a7e8; border-radius: 3px; padding: 0 2px; font-weight: 500; }
  .stamp { background: rgba(255, 255, 255, .06); border-radius: 3px; padding: 0 3px; }
  .sub { color: #949ba4; font-size: 12px; }
  .sub a, a { color: #00a8fc; text-decoration: none; }
  .reacts { display: flex; gap: 4px; margin-top: 4px; flex-wrap: wrap; }
  .react { background: #2b2d31; border: 1px solid #2b2d31; border-radius: 8px; padding: 2px 7px; font-size: 14px;
           display: flex; align-items: center; gap: 5px; }
  .react.mine { background: rgba(88, 101, 242, .15); border-color: #5865f2; }
  .react b { font-weight: 600; font-size: 13px; color: #b5bac1; }
  .chip { display: inline-flex; width: 18px; height: 18px; border-radius: 4px; background: #4e5058; color: #fff;
          font-size: 10px; font-weight: 700; align-items: center; justify-content: center; }
  .buttons { display: flex; gap: 8px; margin-top: 8px; }
  .btn { border-radius: 4px; padding: 6px 16px; font-size: 14px; font-weight: 500; color: #fff; }
  .green { background: #248046; }
  .grey { background: #4e5058; }
  .hover { outline: 2px solid #fff; }
  .title { font-size: 20px; font-weight: 600; color: #f2f3f5; margin: 0 0 14px; }
  .title .tag { color: #949ba4; font-weight: 400; font-size: 15px; margin-right: 8px; }
  .divider { border-top: 1px solid #3f4147; margin: 6px 0 16px; }
  .reply { color: #949ba4; font-size: 13px; margin-bottom: 2px; }
  .ephemeral { color: #949ba4; font-size: 12px; margin-top: 4px; }
  .bar { background: #383a40; border-radius: 8px; padding: 12px 14px; font-size: 15px; display: flex;
         flex-wrap: wrap; gap: 6px; align-items: center; }
  .cmd { color: #f2f3f5; font-weight: 600; margin-right: 4px; }
  .opt { background: #2b2d31; border-radius: 4px; padding: 2px 6px; }
  .opt span { color: #949ba4; }
  .hint { color: #949ba4; font-size: 12px; margin: 0 0 8px; }
  .menu { background: #2b2d31; border-radius: 8px; padding: 6px; margin-bottom: 8px; }
  .menu div { padding: 6px 8px; border-radius: 4px; font-size: 14px; }
  .menu .on { background: #404249; }
  .menu span { color: #949ba4; font-size: 12px; margin-left: 8px; }
  .file { display: inline-flex; align-items: center; gap: 10px; background: #2b2d31; border: 1px solid #232428;
          border-radius: 8px; padding: 10px 14px; margin-top: 8px; min-width: 260px; }
  .file-icon { font-size: 26px; }
  .file .size { color: #949ba4; font-size: 12px; }
  .blue { background: #5865f2; }
  .btn.off { opacity: .55; }
  .quote { border-left: 4px solid #4e5058; padding-left: 10px; margin-top: 8px; }
  .modal { background: #313338; border: 1px solid #1e1f22; border-radius: 8px; width: 440px; padding: 16px;
           box-shadow: 0 8px 24px rgba(0, 0, 0, .4); margin: 0 0 18px 54px; }
  .modal h3 { margin: 0 0 14px; font-size: 20px; color: #f2f3f5; }
  .modal label { font-size: 12px; font-weight: 700; color: #b5bac1; text-transform: uppercase; letter-spacing: .02em; }
  .field { background: #1e1f22; border-radius: 4px; padding: 10px; margin-top: 8px; min-height: 84px; font-size: 14px; color: #dbdee1; }
  .modal .buttons { justify-content: flex-end; margin-top: 14px; }
  .step { color: #f0b232; font-weight: 700; font-size: 12px; letter-spacing: .05em; margin: 4px 0 10px; }
  .private { color: #949ba4; font-size: 13px; margin: -8px 0 14px; }
</style>
"""

KEYCAPS = ['7️⃣', '8️⃣', '9️⃣', '🔟', '<span class="chip">11</span>', '<span class="chip">12</span>', '❌']
NUMBERS = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣']


def bot_message(time, body):
    return (f'<div class="msg"><div class="avatar bot">NØX</div><div class="body">'
            f'<div><span class="name">NØX Bot</span><span class="app">APP</span><span class="time">{time}</span></div>'
            f'{body}</div></div>')


def person_message(name, initials, time, body):
    return (f'<div class="msg"><div class="avatar person">{initials}</div><div class="body">'
            f'<div><span class="name">{name}</span><span class="time">{time}</span></div>{body}</div></div>')


def mention(name):
    return f'<span class="mention">@{name}</span>'


def page(content):
    return f'<!doctype html><meta charset="utf-8">{STYLE}<div class="wrap">{content}</div>'


def availability():
    def day(title, counts):
        reacts = ''.join(f'<div class="react">{emoji}<b>{count}</b></div>' for emoji, count in zip(KEYCAPS, counts))
        return f'<h2>{title}</h2><div class="reacts">{reacts}</div><div style="height:10px"></div>'
    body = (day('Monday 12/7', [1, 2, 3, 3, 2, 1, 4]) + day('Tuesday 12/8', [2, 3, 4, 5, 4, 2, 2])
            + day('Wednesday 12/9', [1, 3, 5, 5, 3, 2, 3]) + day('Thursday 12/10', [2, 4, 5, 6, 5, 3, 1])
            + day('Friday 12/11', [2, 3, 5, 6, 6, 4, 2]) + day('Saturday 12/12', [4, 6, 8, 8, 7, 5, 1])
            + day('Sunday 12/13', [1, 2, 4, 4, 3, 2, 3])
            + '<div class="line"><span class="role">@NØX</span></div>'
            + '<div class="line">Availability is up for Monday 12/7 to Sunday 12/13 so put reacts in!!</div>')
    return page(bot_message('Saturday at 12:00 PM', body))


def game_command():
    options = [('league', 'CBL'), ('opponent', '5*'), ('date', '12/12'), ('time', '10pm'), ('size', '6v6')]
    chips = ''.join(f'<span class="opt"><span>{key}:</span> {value}</span>' for key, value in options)
    return page('<div class="hint">Type /game and fill in the options. Add test:True to try it without pinging anyone.</div>'
                f'<div class="bar"><span class="cmd">/game</span>{chips}</div>')


PLAYERS = ['Ace', 'Blaze', 'Cipher', 'Drift', 'Echo', 'Flux']


def lineup_post(spots, subs, hover=None, extra=''):
    lines = ''.join(f'<div class="line">{NUMBERS[i]} {mention(p) if p else "<i>open</i>"}</div>' for i, p in enumerate(spots))
    sub_line = f'<div style="height:10px"></div><div class="line">🔄 {" ".join(mention(s) for s in subs)}</div>' if subs else ''
    take = '' if all(spots) else f'<div class="btn green{" hover" if hover == "take" else ""}">Take open spot</div>'
    drop = f'<div class="btn grey{" hover" if hover == "drop" else ""}">Drop out</div>'
    body = ('<div class="line"><b>Lineups!!</b> <span class="role">@NØX</span></div>'
            '<div class="line"><b>CBL</b> · <span class="stamp">Saturday, December 12, 2026 10:00 PM</span>'
            ' (<span class="stamp">in 2 days</span>)</div><div style="height:10px"></div>'
            f'{lines}{sub_line}<div style="height:10px"></div>'
            '<div class="sub">6v6 · picked at random from 10pm reacts on <a>Saturday 12/12</a></div>'
            '<div class="sub">📅 Phone: open the file below · Computer: <a>Google Calendar</a> · <a>Discord event</a></div>'
            '<div class="file"><div class="file-icon">📅</div><div><a>add-to-calendar.ics</a><div class="size">512 bytes</div></div></div>'
            f'<div class="buttons">{take}{drop}</div>')
    return page('<div class="title"><span class="tag">#schedule-lineup</span>NØX vs 5* 12/12 @ 10pm ET</div>'
                + bot_message('Today at 6:30 PM', body) + extra)


def thread_reply(text, who):
    return ('<div class="divider"></div>'
            + bot_message('Today at 6:41 PM', f'<div class="reply">↳ {who} used a button</div><div class="line">{text}</div>'))


def lineup_command():
    menu = ('<div class="menu"><div class="on">/lineup swap <span>Replace a starter with someone else in the same spot</span></div>'
            '<div>/lineup add <span>Put someone in the first open spot (a sub moves up)</span></div>'
            '<div>/lineup remove <span>Take someone out; the first sub moves up, or the spot opens</span></div></div>')
    bar = ('<div class="bar"><span class="cmd">/lineup swap</span><span class="opt"><span>out:</span> @Drift</span>'
           '<span class="opt"><span>in:</span> @Gale</span></div>')
    reply = bot_message('Today at 7:05 PM', '<div class="reply">↳ Leader used /lineup swap</div>'
                        f'<div class="line">{mention("Gale")} is in for {mention("Drift")} at spot 4, who moves to the subs.</div>')
    return page(f'<div class="hint">Leaders run /lineup inside the game\'s post.</div>{menu}{bar}<div style="height:18px"></div>{reply}')


def lineup_repost():
    chat = (person_message('Flux', 'FL', 'Today at 9:44 PM', '<div class="line">who has the callouts for hotel</div>')
            + person_message('Echo', 'EC', 'Today at 9:46 PM', '<div class="line">same as last week, we hold B</div>')
            + person_message('Drift', 'DR', 'Today at 9:48 PM', '<div class="line">on in 5</div>'))
    lines = ''.join(f'<div class="line">{NUMBERS[i]} {mention(p)}</div>' for i, p in enumerate(['Ace', 'Blaze', 'Gale', 'Drift', 'Echo', 'Flux']))
    repost = bot_message('Today at 9:51 PM', '<div class="line">⏰ <b>Game starts <span class="stamp">in 9 minutes</span></b>'
                         ' (<span class="stamp">10:00 PM</span>). The lineup:</div><div style="height:10px"></div>'
                         f'{lines}<div style="height:10px"></div><div class="line">🔄 {mention("Halo")}</div>')
    return page('<div class="title"><span class="tag">#schedule-lineup</span>NØX vs 5* 12/12 @ 10pm ET</div>'
                '<div class="hint">…the lineup post is far above, past all the chat…</div>'
                + chat + '<div class="divider"></div>' + repost)


def tickets():
    panel = bot_message('Today at 3:50 PM', '<h2>🎫 Tickets</h2>'
                        '<div class="line">Need a leader? Press <b>Open a ticket</b> and type your question or issue.'
                        ' It opens a private thread with you and the CBL Leaders or PXL Leaders, and whichever leader is free answers you there.</div>'
                        '<div class="buttons"><div class="btn blue hover">🎫 Open a ticket</div></div>')
    form = ('<div class="modal"><h3>Open a ticket</h3><label>What do you need?</label>'
            '<div class="field">Can I get added to the PXL roster? I\'ve been subbing for a few weeks</div>'
            '<div class="buttons"><div class="btn grey">Cancel</div><div class="btn blue">Submit</div></div></div>')
    opening = bot_message('Today at 3:52 PM', f'<div class="line">🎫 <b>Ticket from {mention("Rook")}</b> '
                          '<span class="role">@CBL Leaders</span> <span class="role">@PXL Leaders</span></div>'
                          f'<div class="sub">Private: {mention("Rook")} and the leaders. A leader presses <b>I\'ve got this</b> so the others know.</div>'
                          '<div class="quote">Can I get added to the PXL roster? I\'ve been subbing for a few weeks</div>'
                          '<div class="buttons"><div class="btn green off">🙋 Handled by Vex</div><div class="btn grey">🔒 Close ticket</div></div>')
    claimed = bot_message('Today at 3:55 PM', f'<div class="line">🙋 {mention("Vex")} has this one.</div>')
    answer = person_message('Vex', 'VX', 'Today at 3:56 PM', '<div class="line">yep, adding you now. Welcome to PXL</div>')
    return page('<div class="step">1 · PRESS OPEN A TICKET</div>' + panel
                + '<div class="step">2 · TYPE YOUR QUESTION OR ISSUE</div>' + form
                + '<div class="step">3 · A PRIVATE THREAD OPENS, AND THE LEADERS ARE PINGED</div>'
                + '<div class="title"><span class="tag">🔒 private thread</span>Ticket · Rook</div>'
                + opening + claimed + answer)


def render(name, html):
    source = MOCKUPS / (name + '.html')
    source.write_text(html, encoding='utf-8')
    raw = IMAGES / (name + '.raw.png')
    # A separate profile, so the screenshot is taken even while Edge is open for other things.
    # Headless Edge now and then exits without writing the file, so it gets a few tries.
    for attempt in range(4):
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as profile:
            subprocess.run([EDGE, '--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=2',
                            '--user-data-dir=' + profile, '--no-first-run', '--window-size=700,1400',
                            '--screenshot=' + str(raw), source.as_uri()],
                           capture_output=True, timeout=60)
        if raw.exists():
            break
        time.sleep(2)
    else:
        raise RuntimeError('Edge did not write a screenshot of ' + source.name)
    image = Image.open(raw).convert('RGB')
    raw.unlink()
    # Trim the empty background below and right of the content, keeping a margin.
    box = ImageChops.difference(image, Image.new('RGB', image.size, BG)).getbbox()
    margin = 40
    image = image.crop((0, 0, min(image.width, box[2] + margin), min(image.height, box[3] + margin)))
    out = IMAGES / (name + '.png')
    image.save(out, optimize=True)
    return image


def main():
    MOCKUPS.mkdir(parents=True, exist_ok=True)
    IMAGES.mkdir(parents=True, exist_ok=True)
    render('availability', availability())
    render('game-command', game_command())
    render('lineup-post', lineup_post(PLAYERS[:5] + [None], ['Gale', 'Halo']))
    render('lineup-command', lineup_command())
    render('lineup-repost', lineup_repost())
    render('tickets', tickets())

    # The buttons, step by step: someone takes the open spot, then a starter drops out and a sub moves up.
    start = PLAYERS[:5] + [None]
    frames = [
        render('frame-1', lineup_post(start, [])),
        render('frame-2', lineup_post(start, [], hover='take')),
        render('frame-3', lineup_post(PLAYERS[:6], [], extra=thread_reply(f'{mention("Flux")} is in for spot 6.', 'Flux'))),
        render('frame-4', lineup_post(PLAYERS[:6], ['Gale'], hover='drop')),
        render('frame-5', lineup_post(['Ace', 'Blaze', 'Gale', 'Drift', 'Echo', 'Flux'], [],
                                      extra=thread_reply(f'{mention("Cipher")} is out. {mention("Gale")} moves up to spot 3.', 'Cipher'))),
    ]
    width = max(frame.width for frame in frames)
    height = max(frame.height for frame in frames)
    padded = []
    for frame in frames:
        canvas = Image.new('RGB', (width, height), BG)
        canvas.paste(frame, (0, 0))
        padded.append(canvas.resize((width // 2, height // 2), Image.LANCZOS).convert('P', palette=Image.ADAPTIVE, colors=128))
    padded[0].save(IMAGES / 'lineup-buttons.gif', save_all=True, append_images=padded[1:],
                   duration=[1600, 900, 2200, 900, 2600], loop=0, optimize=True)
    for n in range(1, 6):
        (IMAGES / f'frame-{n}.png').unlink()
        (MOCKUPS / f'frame-{n}.html').unlink()
    # An Edge try that seemed to fail can still write its screenshot late; clear those strays.
    time.sleep(5)
    for stray in IMAGES.glob('*.raw.png'):
        stray.unlink(missing_ok=True)


if __name__ == '__main__':
    main()
