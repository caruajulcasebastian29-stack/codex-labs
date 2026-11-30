import {createHash, randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {access, lstat, mkdir, readFile, rename, rm, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {inflateRawSync} from 'node:zlib';
import {build} from 'esbuild';

const root = fileURLToPath(new URL('..', import.meta.url));
const desktop = path.join(root, 'desktop');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

async function ordinaryFile(file) {
  const item = await lstat(file);
  if (!item.isFile() || item.isSymbolicLink()) throw Error('Se necesita un archivo normal, sin enlaces: ' + file);
  return readFile(file);
}

// Inspect the actual embedded ZIP rather than trusting an unrelated manifest
// on disk. Only the runtime allowlist is accepted, never the source checkout,
// .env, local projects, credentials, caches or node_modules.
function inspectPayload(bytes) {
  if (bytes.length > 64 * 1024 * 1024 || bytes.length < 22) throw Error('El paquete tiene un tamaño no admitido.');
  let end = bytes.length - 22;
  while (end >= Math.max(0, bytes.length - 65557) && bytes.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0 || bytes.readUInt32LE(end) !== 0x06054b50) throw Error('No se encontró el índice del ZIP.');
  const count = bytes.readUInt16LE(end + 10), centralSize = bytes.readUInt32LE(end + 12);
  let cursor = bytes.readUInt32LE(end + 16), total = 0;
  if (cursor + centralSize !== end || count < 3 || count > 5000) throw Error('El índice del ZIP no es válido.');
  const files = new Map();
  for (let index = 0; index < count; index++) {
    if (cursor + 46 > end || bytes.readUInt32LE(cursor) !== 0x02014b50) throw Error('Entrada de ZIP no válida.');
    const flags = bytes.readUInt16LE(cursor + 8), method = bytes.readUInt16LE(cursor + 10);
    const packed = bytes.readUInt32LE(cursor + 20), unpacked = bytes.readUInt32LE(cursor + 24);
    const length = bytes.readUInt16LE(cursor + 28), extra = bytes.readUInt16LE(cursor + 30), comment = bytes.readUInt16LE(cursor + 32);
    const local = bytes.readUInt32LE(cursor + 42), name = bytes.subarray(cursor + 46, cursor + 46 + length).toString('utf8');
    const safe = /^(?:dist\/[A-Za-z0-9_./-]+|server\/src\/main\.mjs|server\/python\/[A-Za-z0-9_./-]+\.(?:py|txt|lock)|server\/powershell\/[A-Za-z0-9_./-]+\.ps1|desktop\/runtime-catalog\.json|package\.json|payload-manifest\.json|THIRD-PARTY-NOTICES\.txt)$/.test(name);
    if (!safe || name.split('/').some(part => part === '.' || part === '..' || part === '') || files.has(name) || (flags & 1) || ![0, 8].includes(method)) throw Error('El ZIP contiene un archivo no autorizado: ' + name);
    total += unpacked;
    if (total > 256 * 1024 * 1024 || local + 30 > bytes.length || bytes.readUInt32LE(local) !== 0x04034b50) throw Error('El paquete supera los límites de validación.');
    const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
    if (start + packed > bytes.readUInt32LE(end + 16)) throw Error('El contenido ZIP está truncado.');
    const compressed = bytes.subarray(start, start + packed);
    const content = method === 8 ? inflateRawSync(compressed, {maxOutputLength: Math.max(1, unpacked)}) : compressed;
    if (content.length !== unpacked) throw Error('El ZIP contiene un archivo incompleto: ' + name);
    files.set(name, content);
    cursor += 46 + length + extra + comment;
  }
  if (cursor !== end) throw Error('El índice ZIP contiene datos inesperados.');
  const manifest = JSON.parse(files.get('payload-manifest.json')?.toString('utf8') || 'null');
  if (manifest?.app !== 'Resumen Labs' || manifest.schemaVersion !== 1 || !Array.isArray(manifest.files) || manifest.files.length !== files.size - 1) throw Error('El manifiesto del paquete no es válido.');
  const seen = new Set();
  for (const descriptor of manifest.files) {
    const content = files.get(descriptor.path);
    if (!content || seen.has(descriptor.path) || content.length !== descriptor.bytes || sha256(content) !== descriptor.sha256) throw Error('Una huella del paquete no coincide: ' + descriptor.path);
    seen.add(descriptor.path);
  }
  for (const required of ['server/src/main.mjs', 'dist/index.html', 'desktop/runtime-catalog.json', 'package.json']) {
    if (!files.has(required)) throw Error('El paquete no incluye ' + required);
  }
  return {files, manifest};
}

function run(command, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {cwd: desktop, env, stdio: 'inherit', windowsHide: true, shell: false});
    child.once('error', reject);
    child.once('close', code => code === 0 ? resolve() : reject(Error('NSIS no pudo compilar el instalador (salida ' + code + ').')));
  });
}

async function compilerPath(explicit) {
  if (explicit) {
    const selected = path.resolve(explicit);
    await ordinaryFile(selected);
    return selected;
  }
  const candidates = process.platform === 'win32'
    ? [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean).map(base => path.join(base, 'NSIS', 'makensis.exe'))
    : [path.resolve(root, '..', '..', 'tools', 'nsis', 'usr', 'bin', 'makensis')];
  for (const directory of (process.env.PATH || '').split(path.delimiter).filter(Boolean)) candidates.push(path.join(directory, process.platform === 'win32' ? 'makensis.exe' : 'makensis'));
  for (const candidate of candidates) {
    try { await access(candidate); return candidate; } catch { }
  }
  throw Error('No se encontró NSIS 3.11. Instálalo en el equipo de compilación o indica --makensis <ruta>.');
}

async function validatePreviousOutput(destination) {
  try {
    const bytes = await ordinaryFile(destination);
    const expected = await ordinaryFile(destination + '.sha256');
    const record = JSON.parse((await ordinaryFile(destination + '.metadata.json')).toString('utf8'));
    if (expected.toString('utf8') !== sha256(bytes) + '  ' + path.basename(destination) + '\n' || record.appId !== 'resumen-labs-local-v1' || record.schemaVersion !== 1 || record.sha256 !== sha256(bytes)) throw Error('El instalador anterior tiene modificaciones manuales. No se sobrescribió.');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    for (const suffix of ['', '.sha256', '.metadata.json']) {
      try { await access(destination + suffix); } catch (missing) { if (missing.code === 'ENOENT') continue; throw missing; }
      throw Error('La salida contiene un artefacto que no se reconoce como un instalador anterior. No se sobrescribió: ' + destination + suffix);
    }
  }
}

export async function buildInstaller({makensis, output = path.join(desktop, 'dist', 'ResumenLabs-Instalar.exe')} = {}) {
  output = path.resolve(output);
  if (!output.toLowerCase().endsWith('.exe') || [root, desktop].some(directory => output === directory)) throw Error('La salida debe ser un archivo .exe.');
  const payloadPath = path.join(desktop, 'dist', 'ResumenLabs-payload.zip');
  const bytes = await ordinaryFile(payloadPath);
  const payloadSha256 = sha256(bytes);
  if ((await ordinaryFile(payloadPath + '.sha256')).toString('utf8') !== payloadSha256 + '  ' + path.basename(payloadPath) + '\n') throw Error('El ZIP no coincide con su SHA256. Ejecuta primero build-payload.mjs.');
  const {files, manifest} = inspectPayload(bytes);
  const pkg = JSON.parse((await ordinaryFile(path.join(root, 'package.json'))).toString('utf8'));
  if (!/^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/.test(pkg.version) || manifest.version !== pkg.version || manifest.sourceLockSha256 !== sha256(await ordinaryFile(path.join(root, 'package-lock.json')))) throw Error('El paquete no corresponde a esta versión o al archivo de dependencias actual. Regenera build-payload.mjs.');
  const catalogBytes = await ordinaryFile(path.join(desktop, 'runtime-catalog.json'));
  if (!catalogBytes.equals(files.get('desktop/runtime-catalog.json'))) throw Error('El catálogo cambió desde que se creó el paquete. Regenera build-payload.mjs.');
  const catalog = JSON.parse(catalogBytes.toString('utf8'));
  if (catalog.schemaVersion !== 1 || catalog.platform !== 'windows-x64') throw Error('El catálogo no corresponde a Windows x64.');
  for (const name of ['node', 'ffmpeg', 'python', 'ollama', 'vcredist']) {
    const component = catalog.components?.[name];
    if (!component || !/^https:\/\//.test(component.url) || !/^[a-f0-9]{64}$/i.test(component.sha256) || !component.version) throw Error('El componente no está fijado a una descarga HTTPS y SHA256: ' + name);
  }
  const inputHashes = {};
  for (const name of ['installer.nsi', 'bootstrap.ps1', 'launch.ps1', 'apply-update.ps1', 'update-tools.ts', 'uninstall-guard.ps1', 'runtime-catalog.json']) inputHashes[name] = sha256(await ordinaryFile(path.join(desktop, name)));
  for (const name of ['server/src/update-package.ts', 'shared/src/update-key.ts', 'shared/src/updates.ts']) inputHashes['../'+name] = sha256(await ordinaryFile(path.join(root, name)));
  await validatePreviousOutput(output);
  await mkdir(path.dirname(output), {recursive: true});
  const compiler = await compilerPath(makensis || process.env.MAKENSIS);
  const env = {...process.env};
  if (!env.NSISDIR && process.platform !== 'win32') {
    const share = path.resolve(path.dirname(compiler), '..', 'share', 'nsis');
    try { await access(path.join(share, 'Include', 'MUI2.nsh')); env.NSISDIR = share; } catch { }
  }
  const flag = process.platform === 'win32' ? '/' : '-';
  const temporary = path.join(path.dirname(output), '.ResumenLabs-build-' + randomUUID() + '.exe');
  const temporarySources = path.join(path.dirname(output), '.ResumenLabs-sources-' + randomUUID());
  const definitions = {
    DESKTOP_DIR: temporarySources,
    BOOTSTRAP_FILE: path.join(temporarySources, 'bootstrap.ps1'),
    LAUNCHER_FILE: path.join(temporarySources, 'launch.ps1'),
    UPDATE_WORKER_FILE: path.join(temporarySources, 'apply-update.ps1'),
    UPDATE_TOOLS_FILE: path.join(temporarySources, 'update-tools.mjs'),
    CATALOG_FILE: path.join(temporarySources, 'runtime-catalog.json'),
    UNINSTALL_GUARD_FILE: path.join(temporarySources, 'uninstall-guard.ps1'),
    PAYLOAD_FILE: payloadPath, PAYLOAD_SHA256: payloadSha256, OUTPUT_FILE: temporary,
    APP_VERSION: pkg.version, FILE_VERSION: pkg.version.split('-')[0] + '.0'
  };
  try {
    await mkdir(temporarySources);
    // Windows PowerShell 5.1 treats BOM-less files as the current ANSI code
    // page. Embed UTF-8 with BOM so Spanish text and parsing are consistent.
    for (const name of ['bootstrap.ps1', 'launch.ps1', 'apply-update.ps1', 'uninstall-guard.ps1', 'runtime-catalog.json']) {
      const source = await ordinaryFile(path.join(desktop, name));
      const content = name.endsWith('.ps1') && !source.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]))
        ? Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), source]) : source;
      await writeFile(path.join(temporarySources, name), content);
    }
    await build({entryPoints:[path.join(desktop,'update-tools.ts')],outfile:path.join(temporarySources,'update-tools.mjs'),bundle:true,platform:'node',target:'node22',format:'esm',minify:true,banner:{js:"import {createRequire as __updateCreateRequire} from 'node:module'; const require=__updateCreateRequire(import.meta.url);"}});
    await run(compiler, [flag + 'INPUTCHARSET', 'UTF8', flag + 'V3', ...Object.entries(definitions).map(([name, value]) => flag + 'D' + name + '=' + value), path.join(desktop, 'installer.nsi')], env);
    const executable = await ordinaryFile(temporary);
    if (executable.length < 1024 || executable.toString('ascii', 0, 2) !== 'MZ') throw Error('NSIS no produjo un ejecutable Windows.');
    const peOffset = executable.readUInt32LE(0x3c);
    if (peOffset + 6 > executable.length || executable.readUInt32LE(peOffset) !== 0x00004550) throw Error('El ejecutable no contiene una cabecera PE válida.');
    const fingerprint = sha256(executable);
    for (const [name, fingerprint] of Object.entries(inputHashes)) {
      if (sha256(await ordinaryFile(path.join(desktop, name))) !== fingerprint) throw Error('Un archivo cambió durante la compilación. Vuelve a ejecutar el empaquetador: ' + name);
    }
    if (sha256(await ordinaryFile(payloadPath)) !== payloadSha256) throw Error('El paquete cambió durante la compilación. Vuelve a ejecutar el empaquetador.');
    const metadata = {
      schemaVersion: 1, appId: 'resumen-labs-local-v1', appVersion: pkg.version,
      platform: 'windows-x64', installerArchitecture: 'x86-unicode', filename: path.basename(output),
      bytes: executable.length, sha256: fingerprint, payloadSha256,
      peMachine: '0x' + executable.readUInt16LE(peOffset + 4).toString(16),
      inputSha256: inputHashes, builtAt: new Date().toISOString(),
      validation: {compiled: true, peHeader: true, executedOnWindows: false, narrativeQualityValidated: false}
    };
    await rename(temporary, output);
    await writeFile(output + '.sha256', fingerprint + '  ' + path.basename(output) + '\n');
    await writeFile(output + '.metadata.json', JSON.stringify(metadata, null, 2) + '\n');
    return {file: output, ...metadata};
  } finally {
    await rm(temporary, {force: true});
    await rm(temporarySources, {recursive: true, force: true});
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const options = {};
  for (let index = 2; index < process.argv.length; index++) {
    const arg = process.argv[index];
    if (arg === '--makensis' && process.argv[index + 1]) options.makensis = process.argv[++index];
    else if (arg === '--out' && process.argv[index + 1]) options.output = process.argv[++index];
    else throw Error('Opción desconocida: ' + arg);
  }
  buildInstaller(options).then(result => console.log(JSON.stringify(result, null, 2))).catch(error => { console.error(error.message); process.exitCode = 1; });
}
