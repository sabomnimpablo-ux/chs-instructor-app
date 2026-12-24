import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

import worker from '../src/index.js';
import { resolveAiTierMode } from '../src/aiClient.js';
import { handleAiChat } from '../src/ai.js';
import { handleAiAnalyzeImage, handleAiExtractStudents } from '../src/aiVision.js';
import { handleJarvisSession } from '../src/jarvisLive.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.resolve(__dirname, '..', 'migrations');

function createD1Shim() {
  const raw = new DatabaseSync(':memory:', { enableDoubleQuotedStringLiterals: true });
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  for (const file of files) {
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    raw.exec(sql);
  }

  function makeStatement(sql, boundArgs = []) {
    return {
      bind(...args) {
        return makeStatement(sql, args);
      },
      async first(col) {
        const row = raw.prepare(sql).get(...boundArgs);
        if (!row) return null;
        return col ? row[col] : row;
      },
      async all() {
        const results = raw.prepare(sql).all(...boundArgs);
        return { results, success: true };
      },
      async run() {
        const info = raw.prepare(sql).run(...boundArgs);
        return { success: true, meta: { changes: info.changes, last_row_id: info.lastInsertRowid } };
      }
    };
  }

  return {
    raw,
    prepare(sql) {
      return makeStatement(sql);
    },
    async batch(statements) {
      const out = [];
      for (const st of statements) {
        out.push(await st.run());
      }
      return out;
    }
  };
}

function seedTenant(db) {
  db.raw
    .prepare(
      `INSERT INTO users (id, display_name, role, dan_rank, formal_address, locale, currency, currency_symbol, pin_salt, pin_hash, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run('u_test', 'Instructor Prueba', 'director_line', 2, 'vos', 'es-ES', 'EUR', '€', 'salt', 'hash', 'Activo');

  db.raw
    .prepare('INSERT INTO dojangs (id, tenant_id, nombre, active) VALUES (?, ?, ?, 1)')
    .run('d_test', 'u_test', 'Sede Centro');

  db.raw
    .prepare('INSERT INTO groups_turnos (id, tenant_id, label, sede, active) VALUES (?, ?, ?, ?, 1)')
    .run('g_test', 'u_test', 'Adultos 20:00', 'Sede Centro');

  db.raw
    .prepare('INSERT INTO caja_accounts (tenant_id, account_name, balance, is_apartado) VALUES (?, ?, ?, 0)')
    .run('u_test', 'Efectivo', 150);

  db.raw
    .prepare(
      `INSERT INTO students (id, tenant_id, cognome_nome, nome_breve, sede, turno, grado, stato, cuota_estado, cuota_monto, email, cellulare)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run('st_test_1', 'u_test', 'Alumno Confidencial Prueba', 'Alumno C.', 'Sede Centro', 'Adultos 20:00', '8° Gup (Amarillo)', 'Activo', 'Al día', 50, 'privado@example.com', '+34600112233');

  return db.raw.prepare('SELECT * FROM users WHERE id = ?').get('u_test');
}

test('wrangler.jsonc configures AI_TIER_MODE=workers_only and JARVIS_LIVE_ENABLED=true', () => {
  const wranglerPath = path.resolve(__dirname, '..', 'wrangler.jsonc');
  const cfg = JSON.parse(fs.readFileSync(wranglerPath, 'utf8'));
  assert.equal(cfg.vars.AI_TIER_MODE, 'workers_only');
  assert.equal(cfg.vars.JARVIS_LIVE_ENABLED, 'true');
  assert.equal(resolveAiTierMode(cfg.vars), 'workers_only');
});

test('GET / and GET /health expose version 1.30.1, aiTierMode=workers_only and jarvisLiveEnabled=true', async () => {
  const db = createD1Shim();
  const env = {
    DB: db,
    AI_TIER_MODE: 'workers_only',
    JARVIS_LIVE_ENABLED: 'true'
  };

  for (const endpoint of ['https://chs-red-api.workers.dev/', 'https://chs-red-api.workers.dev/health']) {
    const res = await worker.fetch(new Request(endpoint, { method: 'GET' }), env);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.version, '1.30.1');
    assert.equal(body.aiTierMode, 'workers_only');
    assert.equal(body.jarvisLiveEnabled, true);
  }
});

test('workers_only skips Gemini in ai.js and aiVision.js even when GEMINI_API_KEY is present, using Workers AI only', async () => {
  const db = createD1Shim();
  const user = seedTenant(db);

  const geminiCalls = [];
  const workersAiCalls = [];
  const origFetch = globalThis.fetch;

  globalThis.fetch = async (url, init) => {
    geminiCalls.push({ url: String(url), init });
    throw new Error('Gemini should NOT be called in workers_only mode');
  };

  const fakeImgBase64 = 'A'.repeat(160);
  const env = {
    DB: db,
    AI_TIER_MODE: 'workers_only',
    JARVIS_LIVE_ENABLED: 'true',
    GEMINI_API_KEY: 'test-gemini-key-not-used-for-pii',
    AI: {
      async run(model, args) {
        workersAiCalls.push({ model, args });
        const userContent = JSON.stringify(args?.messages || []);
        if (userContent.includes('Extraé todos los alumnos') || userContent.includes('Extraé en JSON válido todos los alumnos')) {
          return {
            response: JSON.stringify({
              docType: 'lista',
              rows: [{ nombre: 'Laura Gómez', sede: 'Sede Centro', grado: '10° Gup (Blanco)' }],
              advertencias: []
            })
          };
        }
        if (userContent.includes('Analizá esta imagen')) {
          return {
            response: JSON.stringify({
              intent: 'caja_expense',
              reply: 'Gasto de colchonetas detectado.',
              actions: [{ tool: 'UPDATE_CAJA', tipo: 'Egreso', monto: 45, cuenta: 'Efectivo', detalle: 'Materiales' }],
              advertencias: []
            })
          };
        }
        return {
          response: JSON.stringify({
            reply: 'Todo registrado mediante Workers AI.',
            actions: []
          })
        };
      }
    }
  };

  try {
    // 1. ai.js: handleAiChat
    const chatRes = await handleAiChat(db, env, user, { message: '¿Cómo está la caja hoy?' });
    assert.equal(chatRes.ok, true);
    assert.equal(workersAiCalls.length, 1);
    assert.equal(chatRes.data.reply, 'Todo registrado mediante Workers AI.');
    assert.equal(geminiCalls.length, 0);

    // 2. aiVision.js: handleAiExtractStudents (voice)
    const voiceRes = await handleAiExtractStudents(db, env, user, {
      mode: 'voice',
      text: 'Laura Gómez sede centro blanco'
    });
    assert.equal(voiceRes.ok, true);
    assert.match(voiceRes.data.engine, /^workers:/);
    assert.equal(voiceRes.data.rows.length, 1);
    assert.equal(geminiCalls.length, 0);

    // 3. aiVision.js: handleAiExtractStudents (image)
    const extractImgRes = await handleAiExtractStudents(db, env, user, {
      mode: 'lista',
      images: [{ mimeType: 'image/jpeg', data: fakeImgBase64 }]
    });
    assert.equal(extractImgRes.ok, true);
    assert.match(extractImgRes.data.engine, /^workers:/);
    assert.equal(extractImgRes.data.rows.length, 1);
    assert.equal(geminiCalls.length, 0);

    // 4. aiVision.js: handleAiAnalyzeImage (image)
    const imgRes = await handleAiAnalyzeImage(db, env, user, {
      context: 'caja',
      images: [{ mimeType: 'image/jpeg', data: fakeImgBase64 }]
    });
    assert.equal(imgRes.ok, true);
    assert.match(imgRes.data.engine, /^workers:/);
    assert.equal(imgRes.data.intent, 'caja_expense');
    assert.equal(geminiCalls.length, 0);
    assert.ok(workersAiCalls.length >= 4);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('handleJarvisSession stays enabled in 0_PII when AI_TIER_MODE=workers_only and JARVIS_LIVE_ENABLED=true', async () => {
  const db = createD1Shim();
  const user = seedTenant(db);

  const fetchCalls = [];
  const mockFetch = async (url, init) => {
    const u = String(url);
    const body = init?.body ? JSON.parse(init.body) : {};
    fetchCalls.push({ url: u, body });

    if (u.endsWith('/interactions')) {
      return new Response(JSON.stringify({ id: 'inter_test_0pii_001' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    if (u.endsWith('/interactions/inter_test_0pii_001/auth_tokens')) {
      return new Response(
        JSON.stringify({ auth_token: 'auth_tokens/ephemeral_test_token_12345', expires_at: '2026-12-24T02:00:00.000Z' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response('Not Found', { status: 404 });
  };

  const env = {
    DB: db,
    AI_TIER_MODE: 'workers_only',
    JARVIS_LIVE_ENABLED: 'true',
    GEMINI_API_KEY: 'test-gemini-key-jarvis-live'
  };

  const sessionRes = await handleJarvisSession(env, db, user, {}, mockFetch);
  assert.equal(sessionRes.status, 200);
  assert.equal(sessionRes.body.ok, true);
  assert.equal(sessionRes.body.data.privacy, '0_PII');
  assert.equal(sessionRes.body.data.interactionId, 'inter_test_0pii_001');
  assert.equal(sessionRes.body.data.brief.totals.activeStudentsCount, 1);
  assert.equal(fetchCalls.length, 2);

  // Verify 0_PII: student name, email, phone from DB must NOT appear in system_instruction or brief
  const serializedPayload = JSON.stringify({ fetchCalls, brief: sessionRes.body.data.brief });
  assert.equal(serializedPayload.includes('Alumno Confidencial Prueba'), false);
  assert.equal(serializedPayload.includes('privado@example.com'), false);
  assert.equal(serializedPayload.includes('600112233'), false);
});
