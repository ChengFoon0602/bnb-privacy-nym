"""Assemble 6 SAPI voiceover segments into a 180 s mono 24 kHz WAV aligned to demo_script.md."""
import wave

STARTS = [0, 25, 55, 90, 125, 155]
RATE = 22050
TOTAL = 180 * RATE
out = bytearray(TOTAL * 2)
for i, start in enumerate(STARTS):
    with wave.open(f'evidence/voice/seg_{i}.wav', 'rb') as w:
        assert w.getframerate() == RATE and w.getnchannels() == 1 and w.getsampwidth() == 2, (i, w.getparams())
        pcm = w.readframes(w.getnframes())
        print(f'seg {i}: {w.getnframes() / RATE:.1f}s (window from {start}s)')
    pos = start * RATE * 2
    end = min(TOTAL * 2, pos + len(pcm))
    out[pos:end] = pcm[:end - pos]
with wave.open('evidence/demo_voiceover.wav', 'wb') as w:
    w.setparams((1, 2, RATE, TOTAL, 'NONE', 'not compressed'))
    w.writeframes(bytes(out))
print('written evidence/demo_voiceover.wav', len(out), 'bytes')
