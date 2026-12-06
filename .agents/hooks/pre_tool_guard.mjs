import fs from 'node:fs';
import path from 'node:path';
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

function respond(payload) {
  process.stdout.write(JSON.stringify(payload));
}

function deny(reason) {
  respond({ decision: 'deny', reason });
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
  const candidate = args.Path || args.TargetFile || args.AbsolutePath || args.path || '';
  return typeof candidate === 'string' ? candidate.trim() : '';
}

function extractWrittenContent(args) {
  const parts = [];
  for (const key of ['Content', 'Replacement', 'CodeContent', 'ReplacementContent']) {
    if (typeof args[key] === 'string') {
      parts.push(args[key]);
    }
  }
  if (Array.isArray(args.ReplacementChunks)) {
    for (const chunk of args.ReplacementChunks) {
      if (chunk && typeof chunk.ReplacementContent === 'string') {
        parts.push(chunk.ReplacementContent);
      }
    }
  }
  return parts.join('\n');
}

function main() {
  const raw = fs.readFileSync(0, 'utf8');
  const payload = JSON.parse(raw);

  if (!payload || typeof payload !== 'object' || !payload.toolCall || typeof payload.toolCall !== 'object') {
    deny('Guardrail fail-closed: payload de hook inválido o sin toolCall.');
    return;
  }

  const args = payload.toolCall.args && typeof payload.toolCall.args === 'object' ? payload.toolCall.args : {};
  const targetRaw = extractTargetPath(args);
  if (!targetRaw) {
    deny('Guardrail fail-closed: falta la ruta destino para validar Single Writer.');
    return;
  }

  const workspaceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const baseForRelative = typeof payload.cwd === 'string' && payload.cwd.trim() ? payload.cwd.trim() : workspaceRoot;
  const targetPath = path.resolve(baseForRelative, targetRaw);

  const allowedRoots = [workspaceRoot];
  if (typeof payload.artifactDirectoryPath === 'string' && payload.artifactDirectoryPath.trim()) {
    allowedRoots.push(path.resolve(payload.artifactDirectoryPath.trim()));
  }

  const insideAllowed = allowedRoots.some((root) => isInsideDir(root, targetPath));
  if (!insideAllowed) {
    deny(
      `Regla Single Writer: solo se permite editar dentro de ${workspaceRoot}. Coordiná cambios de otros workspaces mediante Contexto/.`
    );
    return;
  }

  const writtenText = extractWrittenContent(args);
  for (const rule of SECRET_RULES) {
    if (rule.pattern.test(writtenText)) {
      deny(`Regla de privacidad y cero secretos: bloqueado por detección de ${rule.label}.`);
      return;
    }
  }

  respond({ decision: 'allow' });
}

try {
  main();
} catch (err) {
  const msg = err && err.message ? err.message : String(err);
  deny(`Guardrail fail-closed: ${msg}`);
}
