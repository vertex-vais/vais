// Packt die minifizierten Quellen aus .minbuild (vorher: npm run minify).
const { existsSync } = require('node:fs');
const { join } = require('node:path');
const pkg = require('./package.json');

const minMain = join(__dirname, '.minbuild', 'src', 'main.js');
if (!existsSync(minMain)) {
  throw new Error('Zuerst „npm run minify“ ausführen (legt .minbuild an).');
}

module.exports = {
  ...pkg.build,
  files: [
    { from: '.minbuild/src', to: 'src' },
    { from: '.minbuild/renderer', to: 'renderer' },
    'assets/**',
    'package.json',
  ],
};
