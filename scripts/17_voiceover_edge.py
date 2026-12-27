"""Generate 6 English neural voiceover segments via edge-tts, aligned to demo_script.md."""
import asyncio
import re
import subprocess
import wave
from pathlib import Path

import edge_tts

FFMPEG = r'E:\GNU Octave\Octave-11.1.0\mingw64\bin\ffmpeg.exe'
VOICE = 'en-US-GuyNeural'
STARTS = [0, 25, 55, 90, 125, 155]
WINDOWS = [25, 30, 35, 35, 30, 25]
RATES = ['+0%', '+0%', '+0%', '+0%', '+0%', '+0%']


def sections():
    src = Path('docs/demo_narration_en.md').read_text(encoding='utf-8')
    parts = re.split(r'(?m)^## ', src)[1:]
    return [re.sub(r'\s+', ' ', ' '.join(p.splitlines()[1:])).strip() for p in parts]


async def synth(text, mp3, rate):
    await edge_tts.Communicate(text, VOICE, rate=rate).save(str(mp3))
    wav = mp3.with_suffix('.wav')
    subprocess.run([FFMPEG, '-y', '-hide_banner', '-loglevel', 'error', '-i', str(mp3),
                    '-ar', '22050', '-ac', '1', str(wav)], check=True)
    with wave.open(str(wav), 'rb') as w:
        return w.getnframes() / w.getframerate()


async def main():
    Path('evidence/voice').mkdir(parents=True, exist_ok=True)
    texts = sections()
    for i, text in enumerate(texts):
        mp3 = Path(f'evidence/voice/edge_{i}.mp3')
        rate = RATES[i]
        for _ in range(7):
            sec = await synth(text, mp3, rate)
            if sec <= WINDOWS[i] - 0.5:
                break
            pct = int(re.match(r'([+-]\d+)%', rate).group(1)) + 10
            rate = f'+{pct}%'
        Path(f'evidence/voice/seg_{i}.wav').write_bytes(mp3.with_suffix('.wav').read_bytes())
        print(f'seg {i}: rate={rate} audio={sec:.1f}s start={STARTS[i]}s window={WINDOWS[i]}s', flush=True)


if __name__ == '__main__':
    asyncio.run(main())
