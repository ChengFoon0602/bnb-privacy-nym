"""Synthesize edge-tts speech per SRT cue so voiceover and burned-in subtitles align exactly."""
import asyncio
import re
import subprocess
import wave
from pathlib import Path

import edge_tts

FFMPEG = r'E:\GNU Octave\Octave-11.1.0\mingw64\bin\ffmpeg.exe'
VOICE = 'en-US-GuyNeural'
RATE = 22050
TOTAL = 180 * RATE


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
        cues.append((start, end, ' '.join(lines[2:]).strip()))
    return cues


async def synth(text, mp3, rate):
    await edge_tts.Communicate(text, VOICE, rate=rate).save(str(mp3))
    wav = mp3.with_suffix('.wav')
    subprocess.run([FFMPEG, '-y', '-hide_banner', '-loglevel', 'error', '-i', str(mp3),
                    '-ar', str(RATE), '-ac', '1', str(wav)], check=True)
    with wave.open(str(wav), 'rb') as w:
        return w.readframes(w.getnframes())


async def main():
    cues = parse_srt('docs/demo_subtitles_en.srt')
    out = bytearray(TOTAL * 2)
    Path('evidence/voice/cues').mkdir(parents=True, exist_ok=True)
    for i, (start, end, text) in enumerate(cues):
        mp3 = Path(f'evidence/voice/cues/cue_{i:02d}.mp3')
        rate, bump = 0, 0
        while True:
            pcm = await synth(text, mp3, f'+{rate}%' if rate else '+0%')
            sec = len(pcm) / 2 / RATE
            if sec <= (end - start) - 0.15 or bump >= 5:
                break
            rate += 10
            bump += 1
        pos = int(start * RATE) * 2
        limit = int(end * RATE) * 2
        out[pos:min(limit, pos + len(pcm))] = pcm[:min(len(pcm), limit - pos)]
        print(f'cue {i+1:02d} [{start:.1f}-{end:.1f}] rate=+{rate}% audio={sec:.1f}s', flush=True)
    with wave.open('evidence/demo_voiceover.wav', 'wb') as w:
        w.setparams((1, 2, RATE, TOTAL, 'NONE', 'not compressed'))
        w.writeframes(bytes(out))
    print('written evidence/demo_voiceover.wav', flush=True)


if __name__ == '__main__':
    asyncio.run(main())
