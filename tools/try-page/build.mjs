/**
 * Puts the built app, the test page around it and the photo check into one folder.
 * Run: node tools/try-page/build.mjs <folder> (after npm run build)
 */
import {cpSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'vite';

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(process.argv[2] ?? join(here, '../../try'));
rmSync(join(out, 'app'), {recursive: true, force: true});
mkdirSync(out, {recursive: true});
cpSync(join(here, '../../dist'), join(out, 'app'), {recursive: true});
cpSync(join(here, 'index.html'), join(out, 'index.html'));
cpSync(join(here, 'remote.js'), join(out, 'app/remote.js'));
const page = join(out, 'app/index.html');
writeFileSync(page, readFileSync(page, 'utf8').replace('<head>', '<head>\n    <script src="./remote.js"></script>'));
await build({configFile: join(here, 'photo/vite.config.ts'), logLevel: 'error', build: {outDir: join(out, 'photo'), emptyOutDir: true}});
// claude.ai serves only kinds of files it knows, so the networks travel under a name it does.
for (const name of ['finder', 'namer']) renameSync(join(out, `app/reader/${name}.tcn`), join(out, `app/reader/${name}.wasm`));
for (const folder of ['app/assets', 'photo/assets']) {
  for (const file of readdirSync(join(out, folder)).filter(name => name.endsWith('.js'))) {
    const path = join(out, folder, file);
    writeFileSync(path, readFileSync(path, 'utf8').replaceAll(/\b(finder|namer)\.tcn/g, '$1.wasm'));
  }
}
console.log(`Test page: ${out}`);
