/**
 * Builds the DSM package (.spk). Steps: run the workspace build (unless
 * --skip-build), stage the compiled server, web app and launcher files, install
 * production dependencies with the frozen lockfile, keep only the ARM64
 * better-sqlite3 binaries (and verify the ELF header), render icons, then pack
 * package.tgz inside the outer spk archive. Text files are normalized to LF and
 * timestamps honor SOURCE_DATE_EPOCH, so the build is reproducible.
 * Usage: node deploy/synology/build-spk.mjs [--out file.spk] [--skip-build] [--force]
 */
import { Buffer } from 'node:buffer';
import { execFileSync, spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import process from 'node:process';
import console from 'node:console';
import { fileURLToPath } from 'node:url';
import { renderIcon } from './spk-icons.mjs';
import { createTar, gzipTar, readTree } from './spk-tar.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const spkSource = join(root, 'deploy', 'synology', 'spk');
const usage =
  'Usage: node deploy/synology/build-spk.mjs [--out <file.spk>] [--skip-build] [--force]';

const args = process.argv.slice(2);
const options = { out: undefined, skipBuild: false, force: false };
for (let index = 0; index < args.length; index++) {
  if (args[index] === '--out' && args[index + 1]) options.out = args[++index];
  else if (args[index] === '--skip-build') options.skipBuild = true;
  else if (args[index] === '--force') options.force = true;
  else fail(usage);
}

/** Prints an error and exits non-zero. */
function fail(message) {
  console.error(message);
  process.exit(1);
}

/** Runs a command through the shell (needed for pnpm on Windows) and aborts on failure. */
function run(command, commandArgs, cwd) {
  const result = spawnSync([command, ...commandArgs].join(' '), {
    cwd,
    stdio: 'inherit',
    shell: true,
    env: { ...process.env, CI: 'true' },
  });
  if (result.status !== 0) fail(`${command} ${commandArgs.join(' ')} failed.`);
}

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13))
  fail('Node.js 22.13+ required.');

// DSM runs these files as POSIX text; CRLF from a Windows checkout breaks them.
const toLf = (text) => text.replaceAll('\r\n', '\n');
const lfEntries = (entries) =>
  entries.map((entry) =>
    entry.type === 'file'
      ? { ...entry, data: Buffer.from(toLf(entry.data.toString('utf8'))) }
      : entry,
  );

const info = toLf(await readFile(join(spkSource, 'INFO'), 'utf8'));
const infoValue = (key) => new RegExp(`^${key}="([^"]*)"`, 'm').exec(info)?.[1];
const packageVersion = infoValue('version');
const arch = infoValue('arch');
if (!packageVersion || !arch) fail('INFO must define version and arch.');

const output = resolve(
  options.out ?? join(root, `reelkeeper-${packageVersion}-${arch}.spk`),
);
if (existsSync(output) && !options.force) {
  fail(`Output already exists: ${output} (use --force to replace it).`);
}

if (!options.skipBuild) run('pnpm', ['build'], root);
for (const required of [
  'apps/server/dist/supervisor.js',
  'apps/web/dist/index.html',
  'packages/core/dist',
  'packages/shared/dist',
]) {
  if (!existsSync(join(root, required))) {
    fail(`Missing build output ${required}; run without --skip-build.`);
  }
}

const readJson = async (path) =>
  JSON.parse(await readFile(join(root, path), 'utf8'));
let commit;
try {
  commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
    cwd: root,
    encoding: 'utf8',
  }).trim();
} catch {
  commit = '';
}
const versions = {
  package: packageVersion,
  server: (await readJson('apps/server/package.json')).version,
  web: (await readJson('apps/web/package.json')).version,
  core: (await readJson('packages/core/package.json')).version,
  shared: (await readJson('packages/shared/package.json')).version,
  commit,
  builtAt: new Date().toISOString(),
};

const stage = await mkdtemp(join(tmpdir(), 'reelkeeper-spk-'));
try {
  const app = join(stage, 'app');
  for (const directory of [
    'apps/server',
    'apps/web',
    'packages/core',
    'packages/shared',
  ]) {
    await mkdir(join(app, directory), { recursive: true });
  }
  for (const file of [
    'package.json',
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    'apps/server/package.json',
    'apps/web/package.json',
    'packages/core/package.json',
    'packages/shared/package.json',
  ]) {
    await cp(join(root, file), join(app, file));
  }
  for (const directory of [
    'apps/server/dist',
    'apps/server/migrations',
    'packages/core/dist',
    'packages/shared/dist',
  ]) {
    await cp(join(root, directory), join(app, directory), { recursive: true });
  }
  await cp(join(root, 'apps/web/dist'), join(app, 'web'), { recursive: true });
  for (const file of [
    'launcher.mjs',
    'package-admin.mjs',
    'package-admin.html',
    'dsm-bridge.mjs',
  ]) {
    await cp(join(spkSource, file), join(app, file));
  }
  await writeFile(
    join(app, 'version.json'),
    `${JSON.stringify(versions, null, 2)}\n`,
  );

  run(
    'pnpm',
    [
      'install',
      '--prod',
      '--frozen-lockfile',
      '--filter',
      '@reelkeeper/server...',
    ],
    app,
  );

  // Only ARM64 Synology targets are supported, so other prebuilt binaries are dropped.
  const keptPrebuilds = new Set(['linux-arm64.node', 'linuxmusl-arm64.node']);
  const include = (rel) => {
    const parts = rel.split('/');
    const name = parts.at(-1);
    if (name === '.bin' || name.endsWith('.tsbuildinfo')) return false;
    return !(
      parts.at(-2) === 'prebuilds' &&
      parts.includes('better-sqlite3') &&
      !keptPrebuilds.has(name)
    );
  };
  const appEntries = await readTree(app, 'app', include, (rel) =>
    rel.endsWith('.node') ? 0o755 : 0o644,
  );

  const native = appEntries.find((entry) =>
    /\/better-sqlite3\/prebuilds\/linux-arm64\.node$/.test(entry.name),
  );
  // ELF magic and machine type 0xB7 (AArch64) guard against shipping the wrong binary.
  const elf = native?.data;
  if (
    !elf ||
    elf.readUInt32BE(0) !== 0x7f454c46 ||
    elf.readUInt16LE(18) !== 0xb7
  ) {
    fail('better-sqlite3 linux-arm64 prebuilt binary is missing or invalid.');
  }

  const icons = Object.fromEntries(
    [16, 24, 32, 48, 64, 72, 256].map((size) => [size, renderIcon(size)]),
  );
  const uiEntries = await readTree(
    join(spkSource, 'ui'),
    'ui',
    () => true,
    (rel) => (rel.endsWith('.cgi') ? 0o755 : 0o644),
  );
  const packageEntries = [
    { name: 'app', type: 'dir', mode: 0o755 },
    ...appEntries,
    { name: 'ui', type: 'dir', mode: 0o755 },
    ...lfEntries(uiEntries),
    { name: 'ui/images', type: 'dir', mode: 0o755 },
    ...Object.entries(icons).map(([size, data]) => ({
      name: `ui/images/app_${size}.png`,
      type: 'file',
      mode: 0o644,
      data,
    })),
  ];
  const mtime =
    Number(process.env.SOURCE_DATE_EPOCH) || Math.floor(Date.now() / 1000);
  const packageTgz = gzipTar(createTar(packageEntries, mtime));

  const scripts = await readTree(
    join(spkSource, 'scripts'),
    'scripts',
    () => true,
    () => 0o755,
  );
  const conf = await readTree(
    join(spkSource, 'conf'),
    'conf',
    () => true,
    () => 0o644,
  );
  const spkEntries = [
    { name: 'INFO', type: 'file', mode: 0o644, data: Buffer.from(info) },
    { name: 'PACKAGE_ICON.PNG', type: 'file', mode: 0o644, data: icons[72] },
    {
      name: 'PACKAGE_ICON_256.PNG',
      type: 'file',
      mode: 0o644,
      data: icons[256],
    },
    { name: 'conf', type: 'dir', mode: 0o755 },
    ...lfEntries(conf),
    { name: 'scripts', type: 'dir', mode: 0o755 },
    ...lfEntries(scripts),
    { name: 'package.tgz', type: 'file', mode: 0o644, data: packageTgz },
  ];
  await writeFile(output, createTar(spkEntries, mtime));
  console.log(`Created ${output} (${basename(output)}, ${versions.server}).`);
} finally {
  await rm(stage, { recursive: true, force: true });
}
