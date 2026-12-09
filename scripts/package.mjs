import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packager } from '@electron/packager';

const arch = process.argv[2] || process.arch;
if (process.platform !== 'darwin' || !['arm64', 'x64'].includes(arch)) {
  throw new Error('Сборка требует macOS и архитектуру arm64 или x64.');
}

const root = fileURLToPath(new URL('..', import.meta.url));
const output = path.join(root, 'dist');
const [bundleDirectory] = await packager({
  dir: root,
  out: output,
  name: 'WhiteMaxMac',
  platform: 'darwin',
  arch,
  appBundleId: 'com.artblashin67.whitemaxmac',
  appCategoryType: 'public.app-category.social-networking',
  icon: path.join(root, 'assets', 'WhiteMaxMac.icns'),
  asar: true,
  overwrite: true,
  osxSign: {
    identity: '-',
    identityValidation: false,
    continueOnError: false,
    // Ad-hoc signatures have no Team ID for hardened library validation.
    optionsForFile: () => ({ hardenedRuntime: false })
  },
  ignore: [/^\/(test|scripts|dist)(\/|$)/, /^\/assets\/WhiteMaxMac\.icns$/, /^\/README\.md$/],
  extendInfo: { LSMinimumSystemVersion: '13.0' }
});

const app = path.join(bundleDirectory, 'WhiteMaxMac.app');
const binary = path.join(app, 'Contents', 'MacOS', 'WhiteMaxMac');
const expectedArch = arch === 'x64' ? 'x86_64' : arch;
const actualArch = execFileSync('lipo', ['-archs', binary], { encoding: 'utf8' }).trim();
if (actualArch !== expectedArch) throw new Error('Неверная архитектура приложения: ' + actualArch);
execFileSync('codesign', ['--verify', '--deep', '--strict', '--verbose=2', app], { stdio: 'inherit' });

const staging = mkdtempSync(path.join(tmpdir(), 'whitemax-dmg-'));
const image = path.join(output, 'WhiteMaxMac-' + arch + '.dmg');
try {
  execFileSync('ditto', [app, path.join(staging, 'WhiteMaxMac.app')], { stdio: 'inherit' });
  symlinkSync('/Applications', path.join(staging, 'Applications'));
  execFileSync('hdiutil', [
    'create', '-volname', 'WhiteMaxMac', '-srcfolder', staging, '-format', 'UDZO', '-ov', image
  ], { stdio: 'inherit' });
  execFileSync('hdiutil', ['verify', image], { stdio: 'inherit' });
} finally {
  rmSync(staging, { recursive: true, force: true });
}
