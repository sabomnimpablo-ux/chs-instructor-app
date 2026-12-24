import { resolveAiTierMode } from './aiClient.js';
import { handleAiChat, handleAiExecute } from './ai.js';
import { handleAiAnalyzeImage, handleAiExtractStudents } from './aiVision.js';
import { computeSubscriptionState, handleChangeHandle, handleChangePin, handleLogin, handleLogout, requireSession } from './auth.js';
import { createCheckoutSessionForUser, createPortalSessionForUser, handleStripeWebhook, syncCheckoutSessionStatus } from './billing.js';
import {
  adminBulkCatalogPct,
  adminGetNetworkCatalogOrders,
  adminSaveCatalogItem,
  createCatalogOrder,
  createMasterReceipt,
  deleteMasterReceipt,
  deleteTenantCatalogItem,
  getCatalogForUser,
  getMasterReceipts,
  saveCatalogSettings,
  saveTenantCatalogItem,
  submitOrderToSuperior,
  updateMasterReceiptStatus
} from './catalog.js';
import {
  handleBridgeDeleteTestEvent,
  handleBridgeExportBackup,
  handleBridgePullHubSummary,
  handleBridgePullLineMendoza,
  handleBridgePushLiqEvents,
  handleBridgePushSnapshot,
  handleBridgeTtsSpeak,
  verifyBridgeSecret
} from './bridge.js';
import {
  addTrial,
  adminCreateInstructor,
  adminGetInstructorDetail,
  adminRotateInviteCode,
  adminUpdateFeedbackRequest,
  adminUpdateInstructor,
  adminUpdateSubscription,
  createFeedbackRequest,
  createSuperiorNotice,
  deleteCajaMovement,
  editCajaMovement,
  examAddCandidate,
  examCloseAndPromote,
  examSaveExpense,
  examUpdateCandidate,
  examUpdateConfig,
  getAttendanceData,
  getAttendanceMonthData,
  getCajaData,
  getExamenData,
  getFeedbackRequests,
  getHoyData,
  getMendozaNetworkData,
  getMyDojangConfig,
  getPaymentPlansData,
  getProfileFresh,
  getRedGlobalData,
  getStockData,
  getStudentDetail,
  getStudentsData,
  getSuperiorNotices,
  getTorneoData,
  getVolanteoAnalytics,
  getVolanteoData,
  importStudentsBatch,
  materialUpdateStatus,
  mergeStudents,
  recordCajaMovement,
  registerStudentFee,
  runWithIdempotency,
  saveAttendance,
  saveBillingInstructions,
  saveMyDojangConfig,
  savePaymentPlansData,
  saveVolanteo,
  setCajaExact,
  stockUpdate,
  toggleAttendanceCell,
  torneoUpdateConfig,
  torneoUpdateEntry,
  updateSuperiorNoticeStatus,
  updateTrialStatus,
  upsertGroupTurno,
  upsertStudent
} from './handlers.js';
import {
  addInternacionalArgMovement,
  addInternacionalPedidoEu,
  getInternacionalData,
  updateInternacionalStockEu
} from './internacional.js';
import {
  handleJarvisBriefText,
  handleJarvisRevoke,
  handleJarvisSession,
  handleJarvisToolCall,
  isJarvisLiveEnabled
} from './jarvisLive.js';
import { handlePublicPageGet, handlePublicPagePost } from './publicPages.js';

const TENANT_WRITE_ACTIONS = new Set([
  'PWA_SAVE_ATTENDANCE',
  'PWA_TOGGLE_ATTENDANCE_CELL',
  'PWA_UPSERT_GROUP',
  'PWA_SAVE_MY_DOJANG_CONFIG',
  'PWA_SAVE_PAYMENT_PLANS',
  'PWA_CAJA_MOVEMENT',
  'PWA_CAJA_SET_EXACT',
  'PWA_CAJA_EDIT_MOVEMENT',
  'PWA_CAJA_DELETE_MOVEMENT',
  'PWA_REGISTER_ABBONAMENTO',
  'PWA_UPSERT_STUDENT',
  'PWA_IMPORT_STUDENTS',
  'PWA_MERGE_STUDENTS',
  'PWA_PROVA_UPDATE_STATUS',
  'PWA_ADD_TRIAL',
  'PWA_EXAM_ADD_CANDIDATE',
  'PWA_EXAM_UPDATE_CANDIDATE',
  'PWA_EXAM_SAVE_EXPENSE',
  'PWA_EXAM_UPDATE_CONFIG',
  'PWA_EXAM_CLOSE_AND_PROMOTE',
  'PWA_STOCK_UPDATE',
  'PWA_MATERIAL_UPDATE_STATUS',
  'PWA_CATALOG_SAVE_SETTINGS',
  'PWA_CATALOG_CREATE_ORDER',
  'PWA_MATERIAL_SUBMIT_SUPERIOR',
  'PWA_ADMIN_SAVE_CATALOG_ITEM',
  'PWA_ADMIN_BULK_CATALOG_PCT',
  'PWA_CATALOG_SAVE_LOCAL_ITEM',
  'PWA_CATALOG_DELETE_LOCAL_ITEM',
  'PWA_MASTER_CREATE_RECEIPT',
  'PWA_MASTER_UPDATE_RECEIPT_STATUS',
  'PWA_MASTER_DELETE_RECEIPT',
  'PWA_CREATE_FEEDBACK',
  'PWA_ADMIN_UPDATE_FEEDBACK',
  'PWA_CREATE_SUPERIOR_NOTICE',
  'PWA_UPDATE_SUPERIOR_NOTICE_STATUS',
  'PWA_VOLANTEO_SAVE',
  'PWA_TORNEO_UPDATE_CONFIG',
  'PWA_TORNEO_UPDATE_ENTRY',
  'PWA_INT_ADD_ARG_MOVEMENT',
  'PWA_INT_ADD_PEDIDO_EU',
  'PWA_INT_UPDATE_STOCK_EU',
  'PWA_AI_ANALYZE_IMAGE',
  'PWA_AI_EXTRACT_STUDENTS',
  'PWA_AI_EXECUTE'
]);

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Jarvis-Shortcut-Token',
  'Access-Control-Max-Age': '86400'
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Cache-Control': 'no-store'
};

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...SECURITY_HEADERS,
      ...CORS_HEADERS,
      ...extraHeaders
    }
  });
}

function extractBearerToken(request, body) {
  const authHeader = String(request.headers.get('Authorization') || '').trim();
  if (/^Bearer\s+/i.test(authHeader)) {
    return authHeader.replace(/^Bearer\s+/i, '').trim();
  }
  return String(body?.token || '').trim();
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: { ...CORS_HEADERS, ...SECURITY_HEADERS } });
    }

    if (request.method === 'GET') {
      const portalMatch = url.pathname.match(/^\/f\/([a-z0-9_-]+)\/?$/i);
      if (portalMatch) {
        return handlePublicPageGet(env.DB, portalMatch[1], 'portal', url);
      }
      const publicMatch = url.pathname.match(/^\/f\/([a-z0-9_-]+)\/([a-z0-9_-]+)\/?$/i);
      if (publicMatch) {
        return handlePublicPageGet(env.DB, publicMatch[1], publicMatch[2], url);
      }
      const qPage = url.searchParams.get('page');
      const qUser = url.searchParams.get('u');
      if (qPage && qUser) {
        return handlePublicPageGet(env.DB, qUser, qPage, url);
      }
      if (url.pathname === '/api/jarvis/brief-text') {
        return handleJarvisBriefText(request, env);
      }
      if (url.pathname === '/' || url.pathname === '/health') {
        return jsonResponse({
          ok: true,
          service: 'chs-red-api',
          backendType: 'cloudflare-d1',
          version: '1.30.1',
          aiTierMode: resolveAiTierMode(env),
          jarvisLiveEnabled: isJarvisLiveEnabled(env),
          serverTime: new Date().toISOString()
        });
      }
    }

    if (request.method === 'POST') {
      if (url.pathname === '/webhooks/stripe') {
        // Firma validada sobre el cuerpo crudo antes de cualquier JSON.parse.
        return handleStripeWebhook(request, env);
      }
      if (
        url.pathname === '/api/jarvis/session' ||
        url.pathname === '/api/jarvis/tool-call' ||
        url.pathname === '/api/jarvis/revoke'
      ) {
        let jBody = {};
        try {
          const text = await request.text();
          jBody = text ? JSON.parse(text) : {};
        } catch (_) {
          return jsonResponse({ ok: false, errorCode: 'BAD_JSON', error: 'Body JSON inválido.' }, 400);
        }
        const jToken = extractBearerToken(request, jBody);
        const jAuth = await requireSession(env.DB, jToken);
        if (!jAuth.ok) {
          return jsonResponse(jAuth, 401);
        }
        const payloadObj = jBody?.payload && typeof jBody.payload === 'object' ? jBody.payload : jBody;
        try {
          const out =
            url.pathname === '/api/jarvis/session'
              ? await handleJarvisSession(env, env.DB, jAuth.user, payloadObj)
              : url.pathname === '/api/jarvis/tool-call'
                ? await handleJarvisToolCall(env, env.DB, jAuth.user, payloadObj)
                : await handleJarvisRevoke(env, env.DB, jAuth.user, payloadObj);
          const extra = out.retryAfter ? { 'Retry-After': String(out.retryAfter) } : {};
          return jsonResponse(out.body, out.status || 200, extra);
        } catch (err) {
          console.error(JSON.stringify({ event: 'jarvis_live_error', route: url.pathname, error: err instanceof Error ? err.message : 'unknown' }));
          return jsonResponse({ ok: false, errorCode: 'SERVER_ERROR', error: 'Error interno en Jarvis Live.' }, 500);
        }
      }
      const publicPostMatch = url.pathname.match(/^\/f\/([a-z0-9_-]+)\/([a-z0-9_-]+)\/?$/i);
      if (publicPostMatch) {
        return handlePublicPagePost(env.DB, publicPostMatch[1], publicPostMatch[2], request, url);
      }
    }

    if (request.method !== 'POST') {
      return jsonResponse({ ok: false, errorCode: 'METHOD_NOT_ALLOWED', error: 'Usar POST.' }, 405);
    }

    let body;
    try {
      const text = await request.text();
      body = text ? JSON.parse(text) : {};
    } catch (_) {
      return jsonResponse({ ok: false, errorCode: 'BAD_JSON', error: 'Body JSON inválido.' }, 400);
    }

    const action = String(body?.action || '').trim();
    const reqId = String(body?.reqId || '').trim();
    const token = String(body?.token || '').trim();
    const payload = body?.payload && typeof body.payload === 'object' ? body.payload : {};
    const serverTime = new Date().toISOString();

    console.log(JSON.stringify({ event: 'pwa_request', action, hasToken: Boolean(token) }));

    const wrap = (res) => jsonResponse({ action, reqId, serverTime, ...res });

    try {
      if (action.startsWith('BRIDGE_')) {
        const bAuth = await verifyBridgeSecret(env, body?.bridgeSecret || payload?.bridgeSecret || token);
        if (!bAuth.ok) return wrap(bAuth);
        if (action === 'BRIDGE_PUSH_SNAPSHOT') return wrap(await handleBridgePushSnapshot(env.DB, payload));
        if (action === 'BRIDGE_PULL_LINE_MENDOZA') return wrap(await handleBridgePullLineMendoza(env.DB, payload));
        if (action === 'BRIDGE_PULL_HUB_SUMMARY') return wrap(await handleBridgePullHubSummary(env.DB, payload));
        if (action === 'BRIDGE_PUSH_LIQ_EVENTS') return wrap(await handleBridgePushLiqEvents(env.DB, payload));
        if (action === 'BRIDGE_DELETE_TEST_EVENT') return wrap(await handleBridgeDeleteTestEvent(env.DB, payload));
        if (action === 'BRIDGE_EXPORT_BACKUP') return wrap(await handleBridgeExportBackup(env.DB, env));
        if (action === 'BRIDGE_TTS_SPEAK') return wrap(await handleBridgeTtsSpeak(env, payload));
        return wrap({ ok: false, errorCode: 'UNKNOWN_ACTION', error: `Acción bridge desconocida: ${action}` });
      }

      if (action === 'PWA_LOGIN') {
        return wrap(await handleLogin(env.DB, payload, env));
      }

      const auth = await requireSession(env.DB, token);
      if (!auth.ok) {
        return wrap(auth);
      }
      const { user, tokenHash } = auth;

      if (TENANT_WRITE_ACTIONS.has(action)) {
        const subState = computeSubscriptionState(user);
        if (subState.isWriteBlocked) {
          const usted = user.formal_address === 'usted';
          return wrap({
            ok: false,
            errorCode: subState.status === 'trial_card_required' ? 'SUBSCRIPTION_CARD_REQUIRED' : 'SUBSCRIPTION_SUSPENDED',
            error:
              subState.status === 'trial_card_required'
                ? usted
                  ? 'Finalizó su semana de prueba. Active sus 30 días gratis con tarjeta desde Ajustes → Mi Suscripción para seguir guardando cambios (sus datos están intactos).'
                  : 'Terminó tu semana de prueba. Activá tus 30 días gratis con tarjeta desde Ajustes → Mi Suscripción para seguir guardando cambios (tus datos están intactos).'
                : usted
                  ? 'Su suscripción está vencida (modo solo lectura). Puede regularizar desde Ajustes → Mi Suscripción para volver a guardar cambios.'
                  : 'Tu suscripción está vencida (modo solo lectura). Renová desde Ajustes → Mi Suscripción para volver a guardar cambios.'
          });
        }
      }

      if (action === 'PWA_LOGOUT') return wrap(await handleLogout(env.DB, tokenHash));
      if (action === 'PWA_CHANGE_PIN') return wrap(await handleChangePin(env.DB, user, payload));
      if (action === 'PWA_CHANGE_HANDLE') return wrap(await handleChangeHandle(env.DB, user, payload, env));
      if (action === 'PWA_GET_PROFILE') return wrap(await getProfileFresh(env.DB, user, env));
      if (action === 'PWA_GET_MY_DOJANG_CONFIG') return wrap(await getMyDojangConfig(env.DB, user));
      if (action === 'PWA_GET_PAYMENT_PLANS') return wrap(await getPaymentPlansData(env.DB, user));

      // Suscripción (nunca bloqueadas por estado de cobro: permiten regularizar)
      if (action === 'PWA_BILLING_CREATE_CHECKOUT' || action === 'PWA_BILLING_CREATE_PORTAL' || action === 'PWA_BILLING_SYNC_SESSION') {
        try {
          if (action === 'PWA_BILLING_CREATE_CHECKOUT') return wrap(await createCheckoutSessionForUser(env.DB, env, user, payload));
          if (action === 'PWA_BILLING_CREATE_PORTAL') return wrap(await createPortalSessionForUser(env.DB, env, user, payload));
          return wrap(await syncCheckoutSessionStatus(env.DB, env, user, payload));
        } catch (err) {
          console.error(JSON.stringify({ event: 'billing_error', action, error: err instanceof Error ? err.message : String(err) }));
          return wrap({
            ok: false,
            errorCode: 'BILLING_GATEWAY_ERROR',
            error: 'No se pudo conectar con la pasarela de pago. Intentá de nuevo en unos minutos o usá el pago manual por transferencia.'
          });
        }
      }

      // Lecturas
      if (action === 'PWA_GET_HOY') return wrap(await getHoyData(env.DB, user));
      if (action === 'PWA_GET_ATTENDANCE') return wrap(await getAttendanceData(env.DB, user, payload));
      if (action === 'PWA_GET_ATTENDANCE_MONTH') return wrap(await getAttendanceMonthData(env.DB, user, payload));
      if (action === 'PWA_GET_CAJA') return wrap(await getCajaData(env.DB, user));
      if (action === 'PWA_GET_STUDENTS') return wrap(await getStudentsData(env.DB, user, payload));
      if (action === 'PWA_GET_STUDENT_DETAIL') return wrap(await getStudentDetail(env.DB, user, payload));
      if (action === 'PWA_GET_EXAMEN') return wrap(await getExamenData(env.DB, user));
      if (action === 'PWA_GET_STOCK') return wrap(await getStockData(env.DB, user, payload));
      if (action === 'PWA_GET_CATALOG') return wrap(await getCatalogForUser(env.DB, user, payload));
      if (action === 'PWA_ADMIN_GET_NETWORK_ORDERS') return wrap(await adminGetNetworkCatalogOrders(env.DB, user));
      if (action === 'PWA_MASTER_GET_RECEIPTS') return wrap(await getMasterReceipts(env.DB, user));
      if (action === 'PWA_GET_FEEDBACK') return wrap(await getFeedbackRequests(env.DB, user));
      if (action === 'PWA_GET_SUPERIOR_NOTICES') return wrap(await getSuperiorNotices(env.DB, user, payload));
      if (action === 'PWA_GET_VOLANTEO') return wrap(await getVolanteoData(env.DB, user));
      if (action === 'PWA_GET_VOLANTEO_ANALYTICS') return wrap(await getVolanteoAnalytics(env.DB, user, payload));
      if (action === 'PWA_GET_MENDOZA') return wrap(await getMendozaNetworkData(env.DB, user));
      if (action === 'PWA_GET_RED_GLOBAL') return wrap(await getRedGlobalData(env.DB, user));
      if (action === 'PWA_GET_INTERNACIONAL') return wrap(await getInternacionalData(env.DB, env, user));
      if (action === 'PWA_GET_TORNEO') return wrap(await getTorneoData(env.DB, user));

      // IA
      if (action === 'PWA_AI_CHAT') return wrap(await handleAiChat(env.DB, env, user, payload));
      if (action === 'PWA_AI_ANALYZE_IMAGE') return wrap(await handleAiAnalyzeImage(env.DB, env, user, payload));
      if (action === 'PWA_AI_EXTRACT_STUDENTS') return wrap(await handleAiExtractStudents(env.DB, env, user, payload));
      if (action === 'PWA_AI_EXECUTE') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => handleAiExecute(env.DB, user, payload)));
      }

      // Escrituras con idempotencia por reqId
      if (action === 'PWA_SAVE_ATTENDANCE') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => saveAttendance(env.DB, user, payload)));
      }
      if (action === 'PWA_TOGGLE_ATTENDANCE_CELL') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => toggleAttendanceCell(env.DB, user, payload)));
      }
      if (action === 'PWA_SAVE_MY_DOJANG_CONFIG') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => saveMyDojangConfig(env.DB, user, payload, env)));
      }
      if (action === 'PWA_SAVE_PAYMENT_PLANS') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => savePaymentPlansData(env.DB, user, payload)));
      }
      if (action === 'PWA_UPSERT_GROUP') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => upsertGroupTurno(env.DB, user, payload)));
      }
      if (action === 'PWA_CAJA_MOVEMENT') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => recordCajaMovement(env.DB, user, payload)));
      }
      if (action === 'PWA_CAJA_SET_EXACT') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => setCajaExact(env.DB, user, payload)));
      }
      if (action === 'PWA_CAJA_EDIT_MOVEMENT') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => editCajaMovement(env.DB, user, payload)));
      }
      if (action === 'PWA_CAJA_DELETE_MOVEMENT') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => deleteCajaMovement(env.DB, user, payload)));
      }
      if (action === 'PWA_REGISTER_ABBONAMENTO') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => registerStudentFee(env.DB, user, payload)));
      }
      if (action === 'PWA_UPSERT_STUDENT') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => upsertStudent(env.DB, user, payload)));
      }
      if (action === 'PWA_IMPORT_STUDENTS') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => importStudentsBatch(env.DB, user, payload)));
      }
      if (action === 'PWA_MERGE_STUDENTS') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => mergeStudents(env.DB, user, payload)));
      }
      if (action === 'PWA_PROVA_UPDATE_STATUS') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => updateTrialStatus(env.DB, user, payload)));
      }
      if (action === 'PWA_ADD_TRIAL') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => addTrial(env.DB, user, payload)));
      }
      if (action === 'PWA_EXAM_ADD_CANDIDATE') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => examAddCandidate(env.DB, user, payload)));
      }
      if (action === 'PWA_EXAM_UPDATE_CANDIDATE') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => examUpdateCandidate(env.DB, user, payload)));
      }
      if (action === 'PWA_EXAM_SAVE_EXPENSE') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => examSaveExpense(env.DB, user, payload)));
      }
      if (action === 'PWA_EXAM_UPDATE_CONFIG') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => examUpdateConfig(env.DB, user, payload)));
      }
      if (action === 'PWA_EXAM_CLOSE_AND_PROMOTE') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => examCloseAndPromote(env.DB, user, payload)));
      }
      if (action === 'PWA_STOCK_UPDATE') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => stockUpdate(env.DB, user, payload)));
      }
      if (action === 'PWA_MATERIAL_UPDATE_STATUS') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => materialUpdateStatus(env.DB, user, payload)));
      }
      if (action === 'PWA_CATALOG_SAVE_SETTINGS') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => saveCatalogSettings(env.DB, user, payload)));
      }
      if (action === 'PWA_CATALOG_CREATE_ORDER') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => createCatalogOrder(env.DB, user, payload, 'instructor')));
      }
      if (action === 'PWA_MATERIAL_SUBMIT_SUPERIOR') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => submitOrderToSuperior(env.DB, user, payload)));
      }
      if (action === 'PWA_ADMIN_SAVE_CATALOG_ITEM') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => adminSaveCatalogItem(env.DB, user, payload)));
      }
      if (action === 'PWA_ADMIN_BULK_CATALOG_PCT') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => adminBulkCatalogPct(env.DB, user, payload)));
      }
      if (action === 'PWA_CATALOG_SAVE_LOCAL_ITEM') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => saveTenantCatalogItem(env.DB, user, payload)));
      }
      if (action === 'PWA_CATALOG_DELETE_LOCAL_ITEM') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => deleteTenantCatalogItem(env.DB, user, payload)));
      }
      if (action === 'PWA_MASTER_CREATE_RECEIPT') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => createMasterReceipt(env.DB, user, payload)));
      }
      if (action === 'PWA_MASTER_UPDATE_RECEIPT_STATUS') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => updateMasterReceiptStatus(env.DB, user, payload)));
      }
      if (action === 'PWA_MASTER_DELETE_RECEIPT') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => deleteMasterReceipt(env.DB, user, payload)));
      }
      if (action === 'PWA_CREATE_FEEDBACK') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => createFeedbackRequest(env.DB, user, payload)));
      }
      if (action === 'PWA_ADMIN_UPDATE_FEEDBACK') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => adminUpdateFeedbackRequest(env.DB, user, payload)));
      }
      if (action === 'PWA_CREATE_SUPERIOR_NOTICE') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => createSuperiorNotice(env.DB, user, payload)));
      }
      if (action === 'PWA_UPDATE_SUPERIOR_NOTICE_STATUS') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => updateSuperiorNoticeStatus(env.DB, user, payload)));
      }
      if (action === 'PWA_VOLANTEO_SAVE') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => saveVolanteo(env.DB, user, payload)));
      }
      if (action === 'PWA_ADMIN_CREATE_INSTRUCTOR') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => adminCreateInstructor(env.DB, user, payload)));
      }
      if (action === 'PWA_ADMIN_UPDATE_INSTRUCTOR') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => adminUpdateInstructor(env.DB, user, payload)));
      }
      if (action === 'PWA_ADMIN_GET_INSTRUCTOR_DETAIL') {
        return wrap(await adminGetInstructorDetail(env.DB, user, payload));
      }
      if (action === 'PWA_ADMIN_ROTATE_INVITE_CODE') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => adminRotateInviteCode(env.DB, user)));
      }
      if (action === 'PWA_ADMIN_UPDATE_SUBSCRIPTION') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => adminUpdateSubscription(env.DB, user, payload)));
      }
      if (action === 'PWA_SAVE_BILLING_INSTRUCTIONS') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => saveBillingInstructions(env.DB, user, payload)));
      }
      if (action === 'PWA_TORNEO_UPDATE_CONFIG') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => torneoUpdateConfig(env.DB, user, payload)));
      }
      if (action === 'PWA_TORNEO_UPDATE_ENTRY') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => torneoUpdateEntry(env.DB, user, payload)));
      }
      if (action === 'PWA_INT_ADD_ARG_MOVEMENT') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => addInternacionalArgMovement(env.DB, env, user, payload, reqId)));
      }
      if (action === 'PWA_INT_ADD_PEDIDO_EU') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => addInternacionalPedidoEu(env.DB, env, user, payload, reqId)));
      }
      if (action === 'PWA_INT_UPDATE_STOCK_EU') {
        return wrap(await runWithIdempotency(env.DB, user.id, reqId, action, () => updateInternacionalStockEu(env.DB, env, user, payload, reqId)));
      }

      return wrap({ ok: false, errorCode: 'UNKNOWN_ACTION', error: `Acción desconocida: ${action}` });
    } catch (err) {
      console.error(JSON.stringify({ event: 'pwa_error', action, error: err instanceof Error ? err.message : String(err) }));
      return wrap({ ok: false, errorCode: 'SERVER_ERROR', error: 'Error interno del servidor.' });
    }
  }
};
