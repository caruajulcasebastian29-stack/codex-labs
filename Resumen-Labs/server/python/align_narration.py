"""Align known narration text to an existing WAV; never transcribe or synthesize.

Implementation references for the pinned runtime:
  faster-whisper v1.2.1, WhisperModel.find_alignment:
  https://github.com/SYSTRAN/faster-whisper/blob/v1.2.1/faster_whisper/transcribe.py#L1698
  CTranslate2 v4.8.5, WhisperReplica::align:
  https://github.com/OpenNMT/CTranslate2/blob/v4.8.5/src/models/whisper.cc#L425

Whisper.align teacher-forces the supplied tokens, then applies dynamic time
warping to selected cross-attention heads. This deliberately avoids the free
ASR decoder and add_word_timestamps' duration-adjustment heuristics. Token
probabilities are rejection signals, not calibrated proof of pronunciation.
One invocation supports one mono PCM16 WAV of at most 30 seconds and one
decoder context (448 tokens including special tokens). Longer material must
be divided upstream; this worker never estimates proportional timestamps.
"""

import argparse
import array
import importlib.metadata
import json
import math
from pathlib import Path
import sys
import wave


METHOD = 'whisper-cross-attention-dtw'
MAX_INPUT_BYTES = 256 * 1024
MAX_SECONDS = 30.0
MIN_MEAN_PROBABILITY = .25
MIN_CHUNK_PROBABILITY = .20


def clean_text(text):
    return ' '.join(text.split())


def validate_request(value):
    required = {'schemaVersion', 'audioPath', 'durationSeconds', 'language', 'chunks'}
    if not isinstance(value, dict) or set(value) != required or value['schemaVersion'] != 1:
        raise ValueError('La solicitud de alineación no tiene el formato esperado.')
    duration = value['durationSeconds']
    if isinstance(duration, bool) or not isinstance(duration, (int, float)) or not math.isfinite(duration) or not .1 <= duration <= MAX_SECONDS:
        raise ValueError('Divide la intervención en fragmentos de hasta 30 segundos; el audio existente se conserva.')
    if not isinstance(value['audioPath'], str) or not Path(value['audioPath']).is_absolute() or '\0' in value['audioPath']:
        raise ValueError('La ruta del audio para alinear no es válida.')
    language = value['language']
    if not isinstance(language, str) or not language.isascii() or not language.isalpha() or language != language.lower() or not 2 <= len(language) <= 3:
        raise ValueError('El idioma de alineación no es válido.')
    chunks = value['chunks']
    if not isinstance(chunks, list) or not 1 <= len(chunks) <= 128:
        raise ValueError('Se necesitan entre 1 y 128 fragmentos conocidos de narración.')
    seen = set()
    for chunk in chunks:
        if not isinstance(chunk, dict) or set(chunk) != {'id', 'text'}:
            raise ValueError('Un fragmento de narración no tiene el formato esperado.')
        key, text = chunk['id'], chunk['text']
        if not isinstance(key, str) or not key.strip() or len(key) > 600 or any(ord(c) < 32 for c in key) or key in seen:
            raise ValueError('Los fragmentos de narración deben tener identificadores únicos.')
        if not isinstance(text, str) or not 1 <= len(text) <= 4000 or '\0' in text or not any(c.isalnum() for c in text):
            raise ValueError('Cada fragmento debe contener texto hablado, sin campos vacíos.')
        key.encode('utf-8')
        text.encode('utf-8')
        seen.add(key)
    if sum(len(c['text']) for c in chunks) > 20000:
        raise ValueError('El texto supera la ventana de alineación. Divide la intervención.')
    return value


def inspect_wav(filename, expected_duration):
    with wave.open(str(filename), 'rb') as wav:
        rate, samples = wav.getframerate(), wav.getnframes()
        if wav.getnchannels() != 1 or wav.getsampwidth() != 2 or wav.getcomptype() != 'NONE' or rate not in {16000, 22050, 24000, 44100, 48000}:
            raise ValueError('La alineación necesita un WAV mono PCM de 16 bits.')
        duration = samples / rate
        if not .1 <= duration <= MAX_SECONDS:
            raise ValueError('Divide la intervención en fragmentos de hasta 30 segundos; el audio existente se conserva.')
        if abs(duration - expected_duration) > 1 / rate + 1e-6:
            raise ValueError('La duración medida del WAV no coincide con la narración solicitada.')
        pcm = wav.readframes(samples)
        if len(pcm) != samples * 2:
            raise ValueError('El WAV de narración está incompleto.')
    values = array.array('h', pcm)
    if sys.byteorder != 'little':
        values.byteswap()
    if sum(x * x for x in values) / len(values) < 16:
        raise ValueError('El audio está vacío o en silencio; no se pueden inventar sus tiempos.')
    return duration, rate


def decode_pcm_audio(filename):
    """Decode the already validated PCM WAV without faster-whisper's av.open.

    The pinned PyAV 19 no longer accepts decode_audio's metadata_errors keyword.
    Building an AudioFrame directly also avoids opening arbitrary containers.
    SWResample changes only the sample rate, keeping the real audio timeline.
    """
    import av
    import numpy as np

    with wave.open(str(filename), 'rb') as wav:
        rate = wav.getframerate()
        pcm = wav.readframes(wav.getnframes())
    samples = np.frombuffer(pcm, dtype='<i2').reshape(1, -1)
    frame = av.AudioFrame.from_ndarray(samples, format='s16', layout='mono')
    frame.sample_rate = rate
    resampler = av.AudioResampler(format='s16', layout='mono', rate=16000)
    converted = resampler.resample(frame) + resampler.resample(None)
    if not converted:
        raise ValueError('No se pudo remuestrear el WAV de narración.')
    return np.concatenate([part.to_ndarray().reshape(-1) for part in converted]).astype(np.float32) / 32768.0


def timing_from_alignment(chunks, token_counts, path, probabilities, num_frames, tokens_per_second, duration):
    """Convert the complete DTW token path into exact supplied chunk boundaries."""
    token_count = sum(token_counts)
    if not token_count or len(chunks) != len(token_counts) or any(not isinstance(n, int) or isinstance(n, bool) or n <= 0 for n in token_counts):
        raise ValueError('No se pudieron representar todos los fragmentos como tokens.')
    if len(probabilities) != token_count or any(not math.isfinite(p) or not 0 <= p <= 1 for p in probabilities):
        raise ValueError('El alineador no devolvió probabilidades válidas para todo el texto.')
    if not isinstance(num_frames, int) or num_frames < 2 or not math.isfinite(tokens_per_second) or tokens_per_second <= 0:
        raise ValueError('La escala temporal del alineador no es válida.')
    max_time_index = num_frames // 2 - 1
    if not path or len(path) > token_count + max_time_index + 2:
        raise ValueError('El alineador no devolvió una ruta temporal completa.')
    jumps = {}
    previous = None
    for pair in path:
        if len(pair) != 2 or any(not isinstance(v, int) or isinstance(v, bool) for v in pair):
            raise ValueError('La ruta temporal de alineación no es válida.')
        text_index, time_index = pair
        if not 0 <= text_index <= token_count or not 0 <= time_index <= max_time_index:
            raise ValueError('La alineación queda fuera del audio o del texto conocido.')
        if previous is None:
            if pair[0] != 0 or pair[1] != 0:
                raise ValueError('La alineación omitió el comienzo del texto o del audio.')
        else:
            change = (text_index - previous[0], time_index - previous[1])
            if change not in {(1, 0), (0, 1), (1, 1)}:
                raise ValueError('La alineación contiene saltos, duplicados o retrocesos.')
        jumps.setdefault(text_index, time_index / tokens_per_second)
        previous = pair
    if previous != (token_count, max_time_index) and list(previous) != [token_count, max_time_index]:
        raise ValueError('La alineación omitió parte del texto o del audio.')
    if len(jumps) != token_count + 1:
        raise ValueError('La alineación no cubre todos los tokens conocidos.')
    mean_probability = sum(probabilities) / token_count
    if mean_probability < MIN_MEAN_PROBABILITY:
        raise ValueError('La correspondencia entre voz y guion es demasiado incierta. Revisa el texto o el audio.')
    result, cursor = [], 0
    for chunk, count in zip(chunks, token_counts):
        start, end = jumps[cursor], jumps[cursor + count]
        probability = sum(probabilities[cursor:cursor + count]) / count
        if start < 0 or end > duration + 1e-6 or end - start < .04 - 1e-9:
            raise ValueError('No se pudo medir un intervalo hablado válido para cada frase. Divide o revisa la intervención.')
        if probability < MIN_CHUNK_PROBABILITY:
            raise ValueError('Una frase no coincide con suficiente confianza con el audio. Revisa su texto.')
        result.append({**chunk, 'start': round(start, 4), 'end': round(end, 4), 'tokenStart': cursor, 'tokenEnd': cursor + count, 'meanProbability': probability})
        cursor += count
    return result, mean_probability


def align_known_narration(request, model_dir):
    request = validate_request(request)
    duration, sample_rate = inspect_wav(request['audioPath'], request['durationSeconds'])
    directory = Path(model_dir)
    if not directory.is_absolute() or not all((directory / name).is_file() for name in ['model.bin', 'config.json', 'tokenizer.json']):
        raise ValueError('Falta el modelo local de Whisper. Prepara el transcriptor de esta edición; no se descargará otro modelo al alinear.')
    config = json.loads((directory / 'config.json').read_text(encoding='utf-8'))
    if not config.get('alignment_heads'):
        raise ValueError('El modelo local no incluye alignment_heads. Vuelve a preparar el transcriptor compatible antes de alinear.')
    if importlib.metadata.version('faster-whisper') != '1.2.1' or importlib.metadata.version('ctranslate2') != '4.8.5':
        raise ValueError('La alineación requiere los componentes de transcripción fijados por esta edición. Vuelve a prepararlos.')
    from faster_whisper import WhisperModel
    from faster_whisper.audio import pad_or_trim
    from faster_whisper.tokenizer import Tokenizer

    model = WhisperModel(str(directory), device='cpu', compute_type='int8', cpu_threads=2, num_workers=1, local_files_only=True)
    if not model.model.is_multilingual and request['language'] != 'en':
        raise ValueError('El modelo local no admite el idioma de la narración. Prepara Whisper multilingüe.')
    tokenizer = Tokenizer(model.hf_tokenizer, model.model.is_multilingual, task='transcribe', language=request['language'])
    pieces = [tokenizer.encode(' ' + clean_text(chunk['text'])) for chunk in request['chunks']]
    tokens = [token for piece in pieces for token in piece]
    if not tokens or len(tokens) + len(tokenizer.sot_sequence) + 2 > model.max_length:
        raise ValueError('El texto excede el contexto de alineación de Whisper. Divide la intervención conservando el audio existente.')
    if any(not piece for piece in pieces) or any(token >= tokenizer.eot for token in tokens):
        raise ValueError('El guion contiene tokens especiales o texto que no puede alinearse.')
    if clean_text(tokenizer.decode(tokens)) != ' '.join(clean_text(c['text']) for c in request['chunks']):
        raise ValueError('El tokenizador no conserva exactamente el texto conocido del guion.')

    audio = decode_pcm_audio(request['audioPath'])
    if abs(len(audio) / 16000 - duration) > .02:
        raise ValueError('La decodificación cambió la duración del WAV; no se publicarán tiempos aproximados.')
    frames = min(model.feature_extractor.nb_max_frames, len(audio) // model.feature_extractor.hop_length)
    features = pad_or_trim(model.feature_extractor(audio), length=model.feature_extractor.nb_max_frames)
    encoder_output = model.encode(features)
    aligned = model.model.align(encoder_output, tokenizer.sot_sequence, [tokens], frames, median_filter_width=7)
    if len(aligned) != 1:
        raise ValueError('El alineador no devolvió un único resultado para este audio.')
    result = aligned[0]
    # These are precisely the DTW jump times used by faster-whisper's
    # find_alignment, without its downstream ASR or word-duration heuristics.
    chunks, confidence = timing_from_alignment(request['chunks'], [len(piece) for piece in pieces], result.alignments, result.text_token_probs, frames, model.tokens_per_second, duration)
    return {'schemaVersion': 1, 'method': METHOD, 'duration': duration, 'sampleRate': sample_rate, 'language': request['language'], 'tokenCount': len(tokens), 'meanProbability': confidence, 'chunks': chunks}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--model-dir', required=True)
    args = parser.parse_args()
    raw = sys.stdin.buffer.read(MAX_INPUT_BYTES + 1)
    if len(raw) > MAX_INPUT_BYTES:
        raise ValueError('La solicitud de alineación es demasiado grande.')
    request = json.loads(raw.decode('utf-8'))
    print(json.dumps(align_known_narration(request, args.model_dir), ensure_ascii=False, allow_nan=False), flush=True)


if __name__ == '__main__':
    # Node and the native validator exchange UTF-8 even on Windows systems
    # whose default redirected-pipe encoding is an ANSI code page.
    sys.stdout.reconfigure(encoding='utf-8')
    sys.stderr.reconfigure(encoding='utf-8')
    try:
        main()
    except Exception as error:
        print(json.dumps({'error': str(error)[:700]}, ensure_ascii=False), flush=True)
        sys.exit(1)
