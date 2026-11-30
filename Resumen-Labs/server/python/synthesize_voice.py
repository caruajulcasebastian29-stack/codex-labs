"""Piper 1.3 sentence synthesis with bounded rhythm and punctuation pauses.

This controls duration and silence only. Piper does not expose emotional acting
or reliable pitch/intonation control. A model is loaded once for the whole input.
"""
import argparse
import re
import sys
import wave

import numpy as np
from piper import PiperVoice
from piper.config import SynthesisConfig


# Pace multiplier, normal sentence pause, question/exclamation pause, ellipsis.
# Modest changes retain pronunciation and the selected voice's own prosody.
DELIVERY = {
    'storyteller': (1.00, .22, .28, .37),
    'comedy': (.98, .18, .26, .36),
    'romance': (1.04, .28, .33, .42),
    'suspense': (1.03, .31, .37, .48),
    'drama': (1.05, .30, .36, .44),
    'action': (.95, .13, .19, .27),
}
RHYTHM = (1.00, .975, 1.025, .99, 1.015)


def sentence_units(text):
    """Preserve punctuation for Piper; do not split decimals/short titles."""
    units, start = [], 0
    for match in re.finditer(r'(?:[.!?…]+["\'»”)]*|\n+)(?=\s|$)', text):
        ending = match.group()
        previous = text[start:match.end()]
        if ending == '.' and re.search(r'\b(?:Sr|Sra|Srta|Dr|Dra|Ud|Uds|etc)\.$', previous, re.I):
            continue
        unit = previous.strip()
        if unit:
            units.append(unit)
        start = match.end()
    if text[start:].strip():
        units.append(text[start:].strip())
    return units


def pause_seconds(text, delivery):
    _, normal, question, ellipsis = DELIVERY[delivery]
    ending = text.rstrip('"\'»”) ')
    if ending.endswith(('…', '...')):
        return ellipsis
    if ending.endswith(('?', '!')):
        return question
    if ending.endswith((':', ';')):
        return normal * .75
    return normal


def trim_boundary_silence(audio, rate):
    """Keep quiet consonants and 25 ms margins; bound any removed silence."""
    if audio.size < rate // 10:
        return audio
    frame = max(1, rate // 100)
    blocks = audio[:audio.size // frame * frame].reshape(-1, frame)
    rms = np.sqrt(np.mean(blocks.astype(np.float64) ** 2, axis=1))
    threshold = max(20.0, float(np.max(rms)) * .006)
    spoken = np.flatnonzero(rms > threshold)
    if not spoken.size:
        return audio
    margin = round(rate * .025)
    start = min(max(0, int(spoken[0]) * frame - margin), round(rate * .15))
    end = max(min(audio.size, (int(spoken[-1]) + 1) * frame + margin), audio.size - round(rate * .25))
    return audio[start:end]


def synthesize(model, text, output, speaker, speed, delivery):
    if not text.strip():
        raise ValueError('No hay texto para generar voz.')
    voice = PiperVoice.load(model)
    if speaker < 0 or speaker >= voice.config.num_speakers:
        raise ValueError('El locutor seleccionado no existe en este modelo.')
    rate = voice.config.sample_rate
    units = sentence_units(text)
    with wave.open(str(output), 'wb') as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(rate)
        written = 0
        for index, unit in enumerate(units):
            pace = DELIVERY[delivery][0] * RHYTHM[index % len(RHYTHM)]
            # Short questions keep a slightly brisker lead-in; the model retains
            # responsibility for their intonation. No pitch shifting is applied.
            if '?' in unit and len(unit.split()) < 14:
                pace *= .985
            config = SynthesisConfig(speaker_id=speaker, length_scale=pace / speed, normalize_audio=False)
            chunks = [chunk.audio_int16_array for chunk in voice.synthesize(unit, syn_config=config)]
            if not chunks:
                raise ValueError('El modelo no devolvió audio para una frase.')
            audio = trim_boundary_silence(np.concatenate(chunks), rate)
            written += audio.size
            if written > rate * 900:
                raise ValueError('El fragmento de voz supera 15 minutos.')
            wav.writeframes(audio.astype('<i2', copy=False).tobytes())
            if index + 1 < len(units):
                pause = round(rate * pause_seconds(unit, delivery) / speed)
                wav.writeframes(b'\0\0' * pause)
                written += pause


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--model', required=True)
    parser.add_argument('--output', required=True)
    parser.add_argument('--speaker', type=int, default=0)
    parser.add_argument('--speed', type=float, default=1.0)
    parser.add_argument('--delivery', choices=DELIVERY, default='storyteller')
    args = parser.parse_args()
    if not .75 <= args.speed <= 1.3:
        parser.error('La velocidad debe estar entre 0.75 y 1.3.')
    # Explicit UTF-8 works with Node stdin on Windows regardless of console page.
    text = sys.stdin.buffer.read().decode('utf-8')
    synthesize(args.model, text, args.output, args.speaker, args.speed, args.delivery)


if __name__ == '__main__':
    main()
