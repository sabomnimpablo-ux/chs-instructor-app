export const SECRET_RULES = [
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
  {
    label: 'Token de GitHub',
    pattern: /\b(?:ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{30,})\b/,
  },
  {
    label: 'Token JWT real',
    pattern: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/,
  },
  {
    label: 'Secreto literal asignado (BRIDGE/Cloudflare/API token)',
    pattern: /\b(?:BRIDGE_SYNC_SECRET|CHS_RED_BRIDGE_SECRET|CLOUDFLARE_API_TOKEN|CF_API_TOKEN)\s*[:=]\s*['"`](?!<)[A-Za-z0-9_\-+/=.]{16,}['"`]/i,
  },
  {
    label: 'Clave secreta / restringida de Stripe',
    pattern: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/,
  },
  {
    label: 'Secreto de firma de webhook Stripe',
    pattern: /\bwhsec_[A-Za-z0-9]{24,}\b/,
  },
];
