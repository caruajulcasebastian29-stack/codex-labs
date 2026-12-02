"""Local ASR worker: JSON lines on stdout; no movie upload or automatic downloads."""
import argparse, json, os, sys, wave
from pathlib import Path

def emit(value):
    print(json.dumps(value, ensure_ascii=False), flush=True)

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--model-dir', required=True)
    parser.add_argument('--check', action='store_true')
    parser.add_argument('--download', choices=['small', 'tiny'])
    parser.add_argument('--audio')
    parser.add_argument('--checkpoint-dir', type=Path)
    parser.add_argument('--language', default='auto')
    args = parser.parse_args()
    try:
        from faster_whisper import WhisperModel
        import numpy as np
    except ImportError:
        emit({'error': 'Falta faster-whisper. Ejecuta npm run setup:ai.'})
        return 1
    if args.download:
        from faster_whisper.utils import download_model
        download_model(args.download, output_dir=args.model_dir)
        emit({'ready': True})
        return 0
    ready = all((Path(args.model_dir) / name).is_file() for name in ['model.bin', 'config.json', 'tokenizer.json'])
    if args.check:
        emit({'ready': ready, 'message': 'Modelo local disponible.' if ready else 'Falta el modelo local. Ejecuta npm run setup:ai.'})
        return 0
    if not ready:
        raise RuntimeError('Falta el modelo local. Ejecuta npm run setup:ai.')
    model = None
    if args.checkpoint_dir:
        args.checkpoint_dir.mkdir(parents=True, exist_ok=True)
    with wave.open(args.audio, 'rb') as audio:
        if audio.getframerate() != 16000 or audio.getnchannels() != 1 or audio.getsampwidth() != 2:
            raise RuntimeError('El audio de trabajo no tiene el formato esperado.')
        total = audio.getnframes() / 16000
        offset = 0
        while offset < total:
            checkpoint = args.checkpoint_dir / f'{offset}.json' if args.checkpoint_dir else None
            saved = None
            if checkpoint:
                try:
                    value = json.loads(checkpoint.read_text(encoding='utf-8'))
                    rows = value['segments']
                    if value['total'] == total and isinstance(rows, list) and all(
                        isinstance(row, dict) and isinstance(row.get('start'), (int, float)) and
                        isinstance(row.get('end'), (int, float)) and row.get('end') > row.get('start') and
                        isinstance(row.get('text'), str) and isinstance(row.get('words'), list)
                        for row in rows
                    ):
                        saved = rows
                except (FileNotFoundError, ValueError, KeyError, TypeError):
                    pass
            if saved is None:
                if model is None:
                    model = WhisperModel(args.model_dir, device='cpu', compute_type='int8',
                                         cpu_threads=max(1, min(4, os.cpu_count() or 1)),
                                         local_files_only=True)
                # Read 60 new seconds with one second of preceding context.
                start = max(0, offset - 1)
                audio.setpos(start * 16000)
                samples = np.frombuffer(audio.readframes(61 * 16000 if offset else 60 * 16000),
                                        dtype=np.int16).astype(np.float32) / 32768.0
                segments, info = model.transcribe(samples, language=None if args.language == 'auto' else args.language,
                                                  beam_size=5, word_timestamps=True, vad_filter=True,
                                                  condition_on_previous_text=False)
                saved = []
                for segment in segments:
                    words = [{'start': round(w.start + start, 3), 'end': round(min(w.end + start, total), 3),
                              'text': w.word} for w in (segment.words or [])
                             if w.end + start > offset and w.start + start < total]
                    text = ''.join(w['text'] for w in words).strip()
                    if text:
                        saved.append({'start': max(offset, words[0]['start']), 'end': words[-1]['end'],
                                      'text': text, 'words': words, 'language': info.language})
                if checkpoint:
                    temporary = checkpoint.with_suffix('.tmp')
                    temporary.write_text(json.dumps({'total': total, 'segments': saved}, ensure_ascii=False),
                                         encoding='utf-8')
                    os.replace(temporary, checkpoint)
            for segment in saved:
                emit({'segment': segment})
            offset += 60
            emit({'progress': min(total, offset) / total})
    emit({'done': True})
    return 0

if __name__ == '__main__':
    try:
        sys.exit(main())
    except Exception as error:
        emit({'error': str(error)[:400]})
        sys.exit(1)
