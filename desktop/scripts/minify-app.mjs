// Minifiziert src/ und renderer/*.js nach .minbuild (nur für den Installer, nicht für die Entwicklung).
import { minify } from 'terser';
import { mkdirSync, readdirSync, readFileSync, writeFileSync, copyFileSync, rmSync } from 'node:fs';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, '.minbuild');
rmSync(out, { recursive: true, force: true });

async function walk(srcDir, destDir) {
  mkdirSync(destDir, { recursive: true });
  for (const entry of readdirSync(srcDir, { withFileTypes: true })) {
    const from = join(srcDir, entry.name);
    const to = join(destDir, entry.name);
    if (entry.isDirectory()) {
      await walk(from, to);
      continue;
    }
    if (extname(entry.name) === '.js') {
      const result = await minify(readFileSync(from, 'utf8'), {
        compress: { passes: 2 },
        mangle: true,
        format: { comments: false },
        ecma: 2022,
      });
      if (!result.code) throw new Error(`Minify fehlgeschlagen: ${from}`);
      writeFileSync(to, result.code);
    } else {
      copyFileSync(from, to);
    }
  }
}

await walk(join(root, 'src'), join(out, 'src'));
await walk(join(root, 'renderer'), join(out, 'renderer'));
console.log('Minify ok → .minbuild');
