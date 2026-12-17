import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';

const rootDir = process.cwd();
const distDir = resolve(rootDir, 'dist');
const releaseDir = resolve(rootDir, 'release');

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function collectFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(fullPath));
    } else if (entry.isFile()) {
      results.push(fullPath);
    }
  }
  return results;
}

function verifyVersionsAndManifest() {
  const pkg = readJson(resolve(rootDir, 'package.json'));
  const srcManifest = readJson(resolve(rootDir, 'src', 'manifest.json'));
  const distManifestPath = resolve(distDir, 'manifest.json');

  if (!existsSync(distDir) || !existsSync(distManifestPath)) {
    throw new Error('Missing dist/manifest.json. Run "npm run build" before packaging.');
  }

  const distManifest = readJson(distManifestPath);
  if (pkg.version !== srcManifest.version || pkg.version !== distManifest.version) {
    throw new Error(
      `Version mismatch: package.json=${pkg.version}, src/manifest.json=${srcManifest.version}, dist/manifest.json=${distManifest.version}`
    );
  }

  if (distManifest.manifest_version !== 3) {
    throw new Error(`Expected manifest_version 3, got ${distManifest.manifest_version}`);
  }

  const requiredFiles = [
    'manifest.json',
    distManifest.background?.service_worker,
    distManifest.action?.default_popup,
    distManifest.options_page,
    ...(distManifest.web_accessible_resources?.flatMap((entry) => entry.resources ?? []) ?? []),
    ...Object.values(distManifest.icons ?? {}),
    ...Object.values(distManifest.action?.default_icon ?? {}),
  ].filter(Boolean);

  for (const relPath of new Set(requiredFiles)) {
    const target = resolve(distDir, relPath);
    if (!existsSync(target)) {
      throw new Error(`Missing required extension file in dist/: ${relPath}`);
    }
  }

  // Verify MV3 CSP safety across all bundled JS modules
  const forbiddenEvalRe = /\beval\s*\(|new\s+Function\s*\(/;
  for (const filePath of collectFiles(distDir)) {
    if (!filePath.endsWith('.js') && !filePath.endsWith('.mjs')) continue;
    const source = readFileSync(filePath, 'utf8');
    if (forbiddenEvalRe.test(source)) {
      throw new Error(`Disallowed dynamic evaluation pattern found in ${filePath}`);
    }
  }

  return pkg.version;
}

function createZipArchive(sourceDir, outZipPath) {
  const topEntries = readdirSync(sourceDir);
  if (topEntries.length === 0) {
    throw new Error(`Cannot package empty build directory: ${sourceDir}`);
  }

  const zipAttempt = spawnSync('zip', ['-rq', outZipPath, ...topEntries], {
    cwd: sourceDir,
    stdio: 'pipe',
  });
  if (!zipAttempt.error && zipAttempt.status === 0) {
    return;
  }

  // Windows bsdtar supports `-a -cf *.zip` with clean POSIX `/` archive entries
  const tarAttempt = spawnSync('tar', ['-a', '-cf', outZipPath, ...topEntries], {
    cwd: sourceDir,
    stdio: 'pipe',
  });
  if (!tarAttempt.error && tarAttempt.status === 0) {
    return;
  }

  const zipErr = zipAttempt.error?.message || zipAttempt.stderr?.toString() || 'zip failed';
  const tarErr = tarAttempt.error?.message || tarAttempt.stderr?.toString() || 'tar failed';
  throw new Error(`Unable to package ${outZipPath}. zip: ${zipErr}; tar: ${tarErr}`);
}

const version = verifyVersionsAndManifest();
const zipFilename = `czview-v${version}-chrome.zip`;
const zipPath = resolve(releaseDir, zipFilename);

rmSync(releaseDir, { recursive: true, force: true });
mkdirSync(releaseDir, { recursive: true });

createZipArchive(distDir, zipPath);

const archiveStats = statSync(zipPath);
if (archiveStats.size === 0) {
  throw new Error(`Generated empty archive: ${zipPath}`);
}

const digest = createHash('sha256').update(readFileSync(zipPath)).digest('hex');
writeFileSync(resolve(releaseDir, 'SHA256SUMS.txt'), `${digest}  ${zipFilename}\n`, 'utf8');

console.log(`Packaged ${zipFilename} (${archiveStats.size} bytes, sha256=${digest})`);
