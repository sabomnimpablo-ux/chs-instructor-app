import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { SECRET_RULES } from '../../../hooks/secret_rules.mjs';

const TEXT_EXTENSIONS = new Set(['.js', '.mjs', '.html', '.css', '.json', '.jsonc', '.md', '.sql']);
const SKIP_DIRS = new Set(['node_modules', '.wrangler', '.git']);

function walkFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

function toPosixRel(baseDir, filePath) {
  return path.relative(baseDir, filePath).split(path.sep).join('/');
}

function main() {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const appRoot = path.resolve(scriptDir, '..', '..', '..', '..');
  const pwaDir = path.join(appRoot, 'pwa');
  const workerSrcDir = path.join(appRoot, 'worker', 'src');
  const workerMigrationsDir = path.join(appRoot, 'worker', 'migrations');
  const contextoDir = path.join(appRoot, 'Contexto');
  const memoriaDir = path.join(appRoot, 'Memoria');

  const errors = [];

  // Check 1: Sintaxis JS (pwa/ y worker/src/)
  const pwaFiles = walkFiles(pwaDir);
  const workerSrcFiles = walkFiles(workerSrcDir);
  const jsFiles = [...pwaFiles, ...workerSrcFiles].filter((f) => f.endsWith('.js'));
  for (const file of jsFiles) {
    try {
      execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
    } catch (err) {
      const stderr = err && err.stderr ? String(err.stderr).trim() : err.message;
      errors.push(`Sintaxis JS inválida en ${toPosixRel(appRoot, file)}: ${stderr}`);
    }
  }
  console.log(
    `[Check 1] Sintaxis JS: ${jsFiles.length} archivos verificados (${pwaFiles.filter((f) => f.endsWith('.js')).length} pwa + ${workerSrcFiles.filter((f) => f.endsWith('.js')).length} worker/src).`
  );

  // Check 2: Service Worker (CACHE_NAME, APP_SHELL, anti-ERR_FAILED y cruce de versiones)
  const swPath = path.join(pwaDir, 'sw.js');
  const swContent = fs.readFileSync(swPath, 'utf8');
  const cacheMatch = swContent.match(/const\s+CACHE_NAME\s*=\s*['"]([^'"]+)['"]/);
  const cacheName = cacheMatch ? cacheMatch[1] : '';
  if (!cacheName) {
    errors.push('No se encontró CACHE_NAME en pwa/sw.js.');
  } else {
    console.log(`[Check 2] CACHE_NAME actual: ${cacheName}`);
  }

  const shellMatch = swContent.match(/const\s+APP_SHELL\s*=\s*\[([\s\S]*?)\]/);
  if (!shellMatch) {
    errors.push('No se encontró APP_SHELL en pwa/sw.js.');
  } else {
    const shellEntries = [...shellMatch[1].matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]);
    const normalizedShell = new Set();

    for (const entry of shellEntries) {
      if (entry === './index.html' || entry === 'index.html' || entry === '/index.html') {
        errors.push(`Entrada prohibida en APP_SHELL (${entry}): provoca ERR_FAILED en Android por redirect 308 de Cloudflare Pages.`);
        continue;
      }
      if (entry === './') continue;
      const cleanRel = entry.replace(/^\.\//, '');
      normalizedShell.add(cleanRel);
      const diskPath = path.join(pwaDir, cleanRel);
      if (!fs.existsSync(diskPath)) {
        errors.push(`Archivo declarado en APP_SHELL no existe: pwa/${cleanRel}`);
      }
    }

    const expectedAssets = pwaFiles
      .filter((f) => (f.endsWith('.js') || f.endsWith('.css')) && path.basename(f) !== 'sw.js')
      .map((f) => toPosixRel(pwaDir, f));

    for (const rel of expectedAssets) {
      if (!normalizedShell.has(rel)) {
        errors.push(`Archivo faltante en APP_SHELL de pwa/sw.js: ./${rel}`);
      }
    }
    console.log(`[Check 2] APP_SHELL: ${shellEntries.length} entradas validadas (sin index.html).`);
  }

  // Cruce de versiones: app.js <-> sw.js <-> worker/src/index.js <-> worker/package.json
  const appJsContent = fs.readFileSync(path.join(pwaDir, 'js', 'app.js'), 'utf8');
  const pwaVerMatch = appJsContent.match(/const\s+PWA_VERSION\s*=\s*['"]([^'"]+)['"]/);
  const backendVerMatch = appJsContent.match(/const\s+BACKEND_VERSION\s*=\s*['"]([^'"]+)['"]/);
  const workerIndexContent = fs.readFileSync(path.join(workerSrcDir, 'index.js'), 'utf8');
  const workerIndexVerMatch = workerIndexContent.match(/version:\s*['"]([0-9]+\.[0-9]+\.[0-9]+)['"]/);
  const workerPkg = JSON.parse(fs.readFileSync(path.join(appRoot, 'worker', 'package.json'), 'utf8'));

  const pwaVersion = pwaVerMatch ? pwaVerMatch[1] : '';
  const appRedMatch = backendVerMatch ? backendVerMatch[1].match(/Red CHS D1 v([0-9]+\.[0-9]+\.[0-9]+)/) : null;
  const appRedVersion = appRedMatch ? appRedMatch[1] : '';
  const workerIndexVersion = workerIndexVerMatch ? workerIndexVerMatch[1] : '';
  const workerPkgVersion = typeof workerPkg?.version === 'string' ? workerPkg.version.trim() : '';

  if (!pwaVersion) {
    errors.push('No se encontró PWA_VERSION en pwa/js/app.js.');
  } else if (cacheName && !new RegExp(`^chs-instructor-pwa-${pwaVersion}[a-z]?$`).test(cacheName)) {
    errors.push(
      `Desalineación de versión PWA: PWA_VERSION='${pwaVersion}' en app.js no coincide con CACHE_NAME='${cacheName}' en sw.js.`
    );
  }

  if (!appRedVersion || !workerIndexVersion || !workerPkgVersion) {
    errors.push('No se pudieron leer las versiones de Red CHS en app.js, worker/src/index.js o worker/package.json.');
  } else if (appRedVersion !== workerIndexVersion || workerIndexVersion !== workerPkgVersion) {
    errors.push(
      `Desalineación Red CHS: app.js='${appRedVersion}', worker/src/index.js='${workerIndexVersion}', worker/package.json='${workerPkgVersion}'.`
    );
  } else {
    console.log(`[Check 2] Versiones sincronizadas: PWA ${pwaVersion} (${cacheName}) | Red CHS v${workerIndexVersion}.`);
  }

  // Check 3: manifest.json (íconos y start_url)
  const manifestPath = path.join(pwaDir, 'manifest.json');
  try {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (typeof manifest.start_url === 'string' && /index\.html/i.test(manifest.start_url)) {
      errors.push(`pwa/manifest.json start_url no debe contener index.html (${manifest.start_url}).`);
    }
    const icons = Array.isArray(manifest.icons) ? manifest.icons : [];
    if (icons.length === 0) {
      errors.push('pwa/manifest.json no declara íconos en icons[].');
    }
    for (const icon of icons) {
      const src = typeof icon?.src === 'string' ? icon.src.replace(/^\.\//, '') : '';
      if (!src || !fs.existsSync(path.join(pwaDir, src))) {
        errors.push(`Ícono faltante en pwa/manifest.json: ${icon?.src || '(vacío)'}`);
      }
    }
    console.log(`[Check 3] manifest.json: válido (${icons.length} íconos verificados, start_url='${manifest.start_url}').`);
  } catch (err) {
    errors.push(`pwa/manifest.json inválido: ${err.message}`);
  }

  // Check 4: Escaneo de secretos en todo el workspace relevante
  const rootDocs = [
    path.join(appRoot, 'AGENTS.md'),
    path.join(appRoot, 'DEPLOY_PWA.md'),
    path.join(appRoot, 'worker', 'wrangler.jsonc'),
    path.join(appRoot, 'worker', 'package.json'),
  ].filter((f) => fs.existsSync(f));

  const scanFiles = [
    ...pwaFiles,
    ...workerSrcFiles,
    ...walkFiles(workerMigrationsDir),
    ...walkFiles(contextoDir),
    ...walkFiles(memoriaDir),
    ...walkFiles(path.join(appRoot, '.agents')),
    ...rootDocs,
  ].filter((f) => TEXT_EXTENSIONS.has(path.extname(f).toLowerCase()));

  let secretHits = 0;
  for (const file of scanFiles) {
    const content = fs.readFileSync(file, 'utf8');
    for (const rule of SECRET_RULES) {
      if (rule.pattern.test(content)) {
        secretHits += 1;
        errors.push(`Posible secreto (${rule.label}) detectado en ${toPosixRel(appRoot, file)}`);
      }
    }
  }
  console.log(`[Check 4] Escaneo de secretos: ${scanFiles.length} archivos revisados (${secretHits} hallazgos).`);

  if (errors.length > 0) {
    console.error('\nERRORES DETECTADOS:');
    for (const e of errors) {
      console.error(`- ${e}`);
    }
    process.exit(1);
  }

  console.log('\nOK: Verificación PWA y Worker completada sin errores.');
}

main();
