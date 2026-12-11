import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SECRET_RULES } from './secret_rules.mjs';

function respond(payload) {
  process.stdout.write(JSON.stringify(payload));
}

function deny(reason) {
  respond({ decision: 'deny', reason });
}

function getArgIgnoreCase(obj, lowerKeys) {
  if (!obj || typeof obj !== 'object') return undefined;
  const set = new Set(lowerKeys);
  for (const [k, v] of Object.entries(obj)) {
    if (set.has(k.toLowerCase())) {
      return v;
    }
  }
  return undefined;
}

function resolveCanonicalPath(rawPath) {
  const resolved = path.resolve(rawPath);
  const missingSegments = [];
  let cursor = resolved;

  while (!fs.existsSync(cursor)) {
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    missingSegments.unshift(path.basename(cursor));
    cursor = parent;
  }

  let realBase = cursor;
  try {
    realBase = fs.realpathSync.native ? fs.realpathSync.native(cursor) : fs.realpathSync(cursor);
  } catch {
    realBase = cursor;
  }

  return path.join(realBase, ...missingSegments);
}

function isInsideDir(baseDir, targetPath) {
  const normBase = process.platform === 'win32' ? baseDir.toLowerCase() : baseDir;
  const normTarget = process.platform === 'win32' ? targetPath.toLowerCase() : targetPath;
  const rel = path.relative(normBase, normTarget);
  if (rel === '') return true;
  if (rel === '..' || rel.startsWith(`..${path.sep}`)) return false;
  return !path.isAbsolute(rel);
}

function extractTargetPath(args) {
  const candidate = getArgIgnoreCase(args, [
    'path',
    'targetfile',
    'absolutepath',
    'file_path',
    'filepath',
  ]);
  return typeof candidate === 'string' ? candidate.trim() : '';
}

function extractWrittenContent(args) {
  const parts = [];
  const textKeys = new Set([
    'content',
    'replacement',
    'codecontent',
    'replacementcontent',
    'new_string',
    'newtext',
    'text',
  ]);
  const arrayKeys = new Set(['replacementchunks', 'edits']);

  for (const [key, val] of Object.entries(args)) {
    const lk = key.toLowerCase();
    if (textKeys.has(lk) && typeof val === 'string') {
      parts.push(val);
    } else if (arrayKeys.has(lk) && Array.isArray(val)) {
      for (const item of val) {
        if (typeof item === 'string') {
          parts.push(item);
        } else if (item && typeof item === 'object') {
          for (const [ik, iv] of Object.entries(item)) {
            if (textKeys.has(ik.toLowerCase()) && typeof iv === 'string') {
              parts.push(iv);
            }
          }
        }
      }
    }
  }
  return parts.join('\n');
}

function checkSecrets(text) {
  for (const rule of SECRET_RULES) {
    if (rule.pattern.test(text)) {
      return rule.label;
    }
  }
  return null;
}

const SHELL_MUTATION_RE =
  /(?:^|[;&|\s])(?:Set-Content|Add-Content|Out-File|Tee-Object|tee|Copy-Item|Move-Item|Remove-Item|New-Item|Clear-Content|Rename-Item|ni|rm|del|erase|rmdir|rd|mv|move|cp|copy|sc|ac)\b|>{1,2}\s*['"]?[^\s&|;]+|\bfs\.(?:promises\.)?(?:writeFile|appendFile|rm|unlink|mkdir|rename|copyFile)/i;

const SIBLING_WORKSPACE_RE =
  /(?:Desktop[\\/])(?:Segretaria|IA|ASD-Control|Apprendimento|Logistica)\b|\.\.[\\/]\.\.[\\/]/i;

const DESKTOP_ANY_PATH_RE =
  /(?:C:[\\/]Users[\\/][^\\/]+|\$env:USERPROFILE|\$HOME|%USERPROFILE%)[\\/]Desktop[\\/]([A-Za-z0-9._-]+)/gi;

function referencesExternalWorkspace(commandLine) {
  if (SIBLING_WORKSPACE_RE.test(commandLine)) return true;
  DESKTOP_ANY_PATH_RE.lastIndex = 0;
  let match;
  while ((match = DESKTOP_ANY_PATH_RE.exec(commandLine)) !== null) {
    if (match[1].toLowerCase() !== 'app') {
      return true;
    }
  }
  return false;
}

function handleRunCommand(args) {
  const cmd = getArgIgnoreCase(args, ['commandline', 'command']);
  if (typeof cmd !== 'string' || !cmd.trim()) {
    deny('Guardrail fail-closed: falta CommandLine para validar run_command.');
    return;
  }

  const secretLabel = checkSecrets(cmd);
  if (secretLabel) {
    deny(`Regla de privacidad y cero secretos: bloqueado en terminal por detección de ${secretLabel}.`);
    return;
  }

  if (SHELL_MUTATION_RE.test(cmd) && referencesExternalWorkspace(cmd)) {
    deny(
      'Regla Single Writer: bloqueada mutación por terminal hacia otro workspace fuera de c:\\Users\\gilme\\Desktop\\App.'
    );
    return;
  }

  respond({ decision: 'allow' });
}

function main() {
  const raw = fs.readFileSync(0, 'utf8');
  const payload = JSON.parse(raw);

  if (!payload || typeof payload !== 'object' || !payload.toolCall || typeof payload.toolCall !== 'object') {
    deny('Guardrail fail-closed: payload de hook inválido o sin toolCall.');
    return;
  }

  const toolName = String(payload.toolCall.name || '').trim().toLowerCase();
  const args = payload.toolCall.args && typeof payload.toolCall.args === 'object' ? payload.toolCall.args : {};

  if (toolName === 'run_command') {
    handleRunCommand(args);
    return;
  }

  const targetRaw = extractTargetPath(args);
  if (!targetRaw) {
    deny('Guardrail fail-closed: falta la ruta destino para validar Single Writer.');
    return;
  }

  const workspaceRootRaw = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const workspaceRoot = resolveCanonicalPath(workspaceRootRaw);
  const baseForRelative =
    typeof payload.cwd === 'string' && payload.cwd.trim() ? payload.cwd.trim() : workspaceRoot;
  const targetPath = resolveCanonicalPath(path.resolve(baseForRelative, targetRaw));

  const allowedRoots = [workspaceRoot];
  if (typeof payload.artifactDirectoryPath === 'string' && payload.artifactDirectoryPath.trim()) {
    allowedRoots.push(resolveCanonicalPath(payload.artifactDirectoryPath.trim()));
  }

  const insideAllowed = allowedRoots.some((root) => isInsideDir(root, targetPath));
  if (!insideAllowed) {
    deny(
      `Regla Single Writer: solo se permite editar dentro de ${workspaceRoot}. Coordiná cambios de otros workspaces mediante Contexto/.`
    );
    return;
  }

  const writtenText = extractWrittenContent(args);
  const secretLabel = checkSecrets(writtenText);
  if (secretLabel) {
    deny(`Regla de privacidad y cero secretos: bloqueado por detección de ${secretLabel}.`);
    return;
  }

  respond({ decision: 'allow' });
}

try {
  main();
} catch (err) {
  const msg = err && err.message ? err.message : String(err);
  deny(`Guardrail fail-closed: ${msg}`);
}
