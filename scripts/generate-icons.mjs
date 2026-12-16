import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const sourcePath = resolve(process.cwd(), 'assets', 'Glossy Document Eye Orbit Icon.png');
const outDir = resolve(process.cwd(), 'public', 'icons');
const pyScript = resolve(process.cwd(), 'scripts', 'resize-icons.py');

if (!existsSync(sourcePath)) {
  console.error(`Missing source icon: ${sourcePath}`);
  process.exit(1);
}

const result = spawnSync('python', [pyScript, sourcePath, outDir], {
  stdio: 'inherit',
});

if (result.error) {
  console.error('Failed to invoke python with Pillow:', result.error.message);
  process.exit(1);
}
process.exit(result.status ?? 1);
