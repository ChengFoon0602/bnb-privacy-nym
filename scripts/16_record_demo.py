"""Record 180 s demo with burned-in English subtitles, then mux with voiceover."""
import re
import subprocess
import time
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageGrab

FFMPEG = r'E:\GNU Octave\Octave-11.1.0\mingw64\bin\ffmpeg.exe'
EDGE = r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
DURATION = 180
FPS = 5
W, H = 1260, 840


def parse_srt(path):
    blocks = re.split(r'\n\s*\n', Path(path).read_text(encoding='utf-8').strip())
    cues = []
    for b in blocks:
        lines = b.splitlines()
        m = re.match(r'(\d\d):(\d\d):(\d\d),(\d\d\d) --> (\d\d):(\d\d):(\d\d),(\d\d\d)', lines[1])
        if not m:
            continue
        v = [int(x) for x in m.groups()]
        start = v[0] * 3600 + v[1] * 60 + v[2] + v[3] / 1000
        end = v[4] * 3600 + v[5] * 60 + v[6] + v[7] / 1000
        cues.append((start, end, lines[2:]))
    return cues


def load_font(size):
    for name in ('C:/Windows/Fonts/consola.ttf', 'C:/Windows/Fonts/arial.ttf'):
        if Path(name).exists():
            return ImageFont.truetype(name, size)
    return ImageFont.load_default()


def burn(img, lines, font):
    overlay = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)
    line_h = 30
    box_h = line_h * len(lines) + 18
    top = H - box_h - 26
    draw.rectangle([0, top, W, H], fill=(5, 8, 12, 210))
    for i, line in enumerate(lines):
        tw = draw.textlength(line, font=font)
        x = (W - tw) / 2
        y = top + 9 + i * line_h
        for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            draw.text((x + dx, y + dy), line, font=font, fill=(0, 0, 0))
        draw.text((x, y), line, font=font, fill=(255, 255, 255))
    return Image.alpha_composite(img.convert('RGBA'), overlay).convert('RGB')


def main():
    cues = parse_srt('docs/demo_subtitles_en.srt')
    font = load_font(22)
    overlays = {i: burn(Image.new('RGB', (W, H), (0, 0, 0)), c[2], font) for i, c in enumerate(cues)}
    proc = subprocess.Popen([EDGE, '--start-fullscreen', '--inprivate', '--new-window', 'http://127.0.0.1:8787/?demo=1'])
    print('launched Edge', proc.pid, flush=True)
    time.sleep(5)
    try:
        import ctypes
        ctypes.windll.user32.SetCursorPos(5, 1600)  # 移开标签页 tooltip
    except Exception:
        pass
    out = cv2.VideoWriter('evidence/demo_raw.mp4', cv2.VideoWriter_fourcc(*'mp4v'), FPS, (W, H))
    assert out.isOpened(), 'VideoWriter failed'
    t0 = time.monotonic()
    for frame in range(DURATION * FPS):
        target = frame / FPS
        now = time.monotonic() - t0
        if now < target:
            time.sleep(min(0.05, target - now))
        shot = ImageGrab.grab().convert('RGB').resize((W, H), Image.Resampling.LANCZOS)
        active = next((i for i, c in enumerate(cues) if c[0] <= target < c[1]), None)
        if active is not None:
            # 只取预渲染字幕条区域，避免每帧重绘文字
            strip = overlays[active].crop((0, H - 120, W, H))
            shot.paste(strip, (0, H - 120))
        out.write(cv2.cvtColor(np.array(shot), cv2.COLOR_RGB2BGR))
        if frame % (FPS * 30) == 0:
            print(f'recorded {target:.0f}s / {DURATION}s', flush=True)
    out.release()
    print('raw video done', flush=True)
    cmd = [FFMPEG, '-y', '-hide_banner', '-loglevel', 'error',
           '-i', 'evidence/demo_raw.mp4', '-i', 'evidence/demo_voiceover.wav',
           '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '23',
           '-c:a', 'aac', '-b:a', '128k', '-shortest', '-movflags', '+faststart',
           'evidence/demo_pitch.mp4']
    subprocess.run(cmd, check=True)
    print('final evidence/demo_pitch.mp4', flush=True)


if __name__ == '__main__':
    main()
