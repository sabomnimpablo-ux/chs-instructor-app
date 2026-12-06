import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SECRET_RULES = [
  {
    label: 'URL real /exec de Google Apps Script',
    pattern: /https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]{25,}\/exec/i,
  },
  {
    label: 'Token de bot de Telegram',
    pattern: /\b\d{8,10}:[A-Za-z0-9_-]{30,}\b/,
  },
  {
    label: 'API key de Google',
    pattern: /\bAIza[0-9A-Za-z_-]{35}\b/,
  },
  {
    label: 'Clave privada PEM',
    pattern: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  },
];

const TEXT_EXTENSIONS = new Set(['.js', '.mjs', '.html', '.css', '.json', '.md']);

function walkFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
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
  const contextoDir = path.join(appRoot, 'Contexto');

  const errors = [];

  // Check 1: Sintaxis JS (node --check)
  const pwaFiles = walkFiles(pwaDir);
  const jsFiles = pwaFiles.filter((f) => f.endsWith('.js'));
  for (const file of jsFiles) {
    try {
      execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
    } catch (err) {
      const stderr = err && err.stderr ? String(err.stderr).trim() : err.message;
      errors.push(`Sintaxis JS inválida en ${toPosixRel(appRoot, file)}: ${stderr}`);
    }
  }
  console.log(`[Check 1] Sintaxis JS: ${jsFiles.length} archivos verificados.`);

  // Check 2: Service Worker (CACHE_NAME y APP_SHELL)
  const swPath = path.join(pwaDir, 'sw.js');
  const swContent = fs.readFileSync(swPath, 'utf8');
  const cacheMatch = swContent.match(/const\s+CACHE_NAME\s*=\s*['"]([^'"]+)['"]/);
  if (!cacheMatch) {
    errors.push('No se encontró CACHE_NAME en pwa/sw.js.');
  } else {
    console.log(`[Check 2] CACHE_NAME actual: ${cacheMatch[1]}`);
  }

  const shellMatch = swContent.match(/const\s+APP_SHELL\s*=\s*\[([\s\S]*?)\]/);
  if (!shellMatch) {
    errors.push('No se encontró APP_SHELL en pwa/sw.js.');
  } else {
    const shellEntries = [...shellMatch[1].matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]);
    const normalizedShell = new Set();

    for (const entry of shellEntries) {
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
    console.log(`[Check 2] APP_SHELL: ${shellEntries.length} entradas validadas.`);
  }

  // Check 3: manifest.json e íconos
  const manifestPath = path.join(pwaDir, 'manifest.json');
  try {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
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
    console.log(`[Check 3] manifest.json: válido (${icons.length} íconos verificados).`);
  } catch (err) {
    errors.push(`pwa/manifest.json inválido: ${err.message}`);
  }

  // Check 4: Escaneo de secretos en pwa/ y Contexto/
  const scanFiles = [...pwaFiles, ...walkFiles(contextoDir)].filter((f) =>
    TEXT_EXTENSIONS.has(path.extname(f).toLowerCase())
  );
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

  console.log('\nOK: Verificación PWA completada sin errores.');
}

main();
