"""Prepare Piper voices without publishing interrupted downloads as models."""
import argparse
from contextlib import contextmanager
import gc
import json
import os
import pathlib
import shutil
import urllib.request
import uuid

from piper import PiperVoice
from piper.download_voices import download_voice


CATALOG = {'es_ES-davefx-medium', 'es_ES-sharvard-medium', 'es_MX-claude-high', 'es_AR-daniela-high'}
OWNER = 'resumen-labs-voice-preparation-v1'


def is_link(path):
    return path.is_symlink() or getattr(path, 'is_junction', lambda: False)()


@contextmanager
def preparation_lock(folder):
    # A killed Python process releases this OS lock. Another preparation must
    # never clean up a staging folder while its owner is still downloading.
    lock_path = folder / '.resumen-voice-preparation.lock'
    if is_link(lock_path):
        raise RuntimeError('La ruta de preparación de voces contiene un enlace no admitido.')
    with lock_path.open('a+b') as lock:
        if lock.seek(0, 2) == 0:
            lock.write(b'\0')
            lock.flush()
        lock.seek(0)
        try:
            if os.name == 'nt':
                import msvcrt
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as error:
            raise RuntimeError('Ya hay una preparación de voces trabajando en esta carpeta.') from error
        try:
            yield
        finally:
            lock.seek(0)
            if os.name == 'nt':
                msvcrt.locking(lock.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(lock.fileno(), fcntl.LOCK_UN)


def remove_owned_stage(stage):
    """Remove only our marked scratch files, preserving unknown/manual files."""
    if is_link(stage) or not stage.is_dir():
        return
    try:
        owner = json.loads((stage / '.owner.json').read_text(encoding='utf-8'))
        name = owner['voice']
        if owner['appId'] != OWNER or name not in CATALOG or uuid.UUID(stage.name).hex != stage.name:
            return
        allowed = {'.owner.json', name + '.onnx', name + '.onnx.json', name + '.MODEL_CARD.txt', name + '.source.txt'}
        if any(child.name not in allowed or is_link(child) or not child.is_file() for child in stage.iterdir()):
            return
    except (OSError, ValueError, KeyError, TypeError):
        return
    shutil.rmtree(stage)


def loadable_voice(model):
    if not model.is_file() or not pathlib.Path(str(model) + '.json').is_file():
        return False
    try:
        voice = PiperVoice.load(str(model))
        # Release ONNX handles before renaming files on Windows.
        del voice
        gc.collect()
        return True
    except Exception:
        return False


def publish_voice(stage, folder, name):
    model_files = [name + '.onnx', name + '.onnx.json']
    old_files = [file for file in model_files if os.path.lexists(folder / file)]
    backup = None
    if old_files:
        backups = folder / '.resumen-voice-backups'
        if is_link(backups):
            raise RuntimeError('La carpeta de respaldo de voces contiene un enlace no admitido.')
        backup = backups / uuid.uuid4().hex
        backup.mkdir(parents=True)
        # Invalid previous files can include manual edits. Keep them rather than
        # delete them merely because Piper cannot currently open the pair.
        for file in old_files:
            shutil.copy2(folder / file, backup / file, follow_symlinks=False)
    published = []
    try:
        for file in model_files:
            os.replace(stage / file, folder / file)
            published.append(file)
    except BaseException:
        for file in reversed(published):
            if file in old_files:
                os.replace(backup / file, folder / file)
            else:
                (folder / file).unlink(missing_ok=True)
        raise
    # Existing source notes and cards may have been annotated manually.
    for suffix in ('.MODEL_CARD.txt', '.source.txt'):
        target = folder / (name + suffix)
        try:
            with target.open('xb') as output, (stage / (name + suffix)).open('rb') as source:
                shutil.copyfileobj(source, output)
        except FileExistsError:
            pass
    if backup:
        print(f'Archivos anteriores conservados en {backup}', flush=True)


def prepare_voice(folder, stages, name):
    if loadable_voice(folder / (name + '.onnx')):
        print(f'Voz existente comprobada: {name}', flush=True)
        return
    stage = stages / uuid.uuid4().hex
    stage.mkdir()
    (stage / '.owner.json').write_text(json.dumps({'appId': OWNER, 'voice': name}), encoding='utf-8')
    try:
        language, speaker, quality = name.split('-')
        url = f'https://huggingface.co/rhasspy/piper-voices/resolve/main/{language[:2]}/{language}/{speaker}/{quality}/MODEL_CARD'
        with urllib.request.urlopen(url, timeout=60) as response:
            card = response.read()
        (stage / f'{name}.MODEL_CARD.txt').write_bytes(card)
        (stage / f'{name}.source.txt').write_text(url + '\n', encoding='utf-8')
        # Piper 1.3 skips any nonempty final file, even an interrupted download.
        # A fresh stage avoids that trap without changing its download protocol.
        download_voice(name, stage)
        if not loadable_voice(stage / (name + '.onnx')):
            raise RuntimeError('La voz descargada no pudo cargarse. Vuelve a preparar la voz; los archivos anteriores se conservan.')
        publish_voice(stage, folder, name)
    finally:
        remove_owned_stage(stage)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--directory', required=True)
    parser.add_argument('voices', nargs='+')
    args = parser.parse_args()
    if not set(args.voices).issubset(CATALOG):
        parser.error('Voz fuera del catálogo previsto')
    folder = pathlib.Path(args.directory)
    folder.mkdir(parents=True, exist_ok=True)
    with preparation_lock(folder):
        stages = folder / '.resumen-voice-preparation'
        if is_link(stages):
            raise RuntimeError('La carpeta temporal de voces contiene un enlace no admitido.')
        stages.mkdir(exist_ok=True)
        for previous in stages.iterdir():
            remove_owned_stage(previous)
        for name in args.voices:
            prepare_voice(folder, stages, name)


if __name__ == '__main__':
    main()
