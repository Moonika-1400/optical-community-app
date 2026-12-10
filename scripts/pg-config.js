'use strict';

/* Shared PostgreSQL connection helpers for maintenance scripts. */

const fs = require('fs');

function databaseUrl(kind = 'runtime') {
  const candidates =
    kind === 'migration'
      ? [process.env.DATABASE_MIGRATION_URL, process.env.DATABASE_URL, process.env.SUPABASE_DB_URL]
      : [process.env.DATABASE_URL, process.env.SUPABASE_DB_URL];
  const url = candidates.find((value) => Boolean(value && String(value).trim()));
  if (!url) {
    throw new Error(
      kind === 'migration'
        ? 'Set DATABASE_MIGRATION_URL (owner/migration connection) before running this command.'
        : 'Set DATABASE_URL (or SUPABASE_DB_URL) before running this command.'
    );
  }
  return String(url).trim();
}

function readCa() {
  const inline = process.env.DATABASE_SSL_CA || process.env.SUPABASE_CA_CERT || '';
  const file = process.env.DATABASE_SSL_CA_FILE || process.env.SUPABASE_CA_CERT_FILE || '';
  let ca = String(inline || '').replace(/\\n/g, '\n').trim();
  if (!ca && file) {
    try {
      ca = fs.readFileSync(file, 'utf8');
    } catch {
      ca = '';
    }
  }
  return ca;
}

function sslFor(url) {
  if (/localhost|127\.0\.0\.1|\[::1\]/i.test(url)) return false;
  const mode = String(process.env.DATABASE_SSL_MODE || 'require').toLowerCase();
  if (mode === 'disable' || mode === 'off') return false;
  const ca = readCa();
  const rejectUnauthorized =
    process.env.DATABASE_SSL_REJECT_UNAUTHORIZED === 'false' ? false : true;
  return ca ? { ca, rejectUnauthorized } : { rejectUnauthorized };
}

function clientConfig(kind = 'runtime') {
  const url = databaseUrl(kind);
  return {
    connectionString: url,
    ssl: sslFor(url),
    application_name: 'optical-community-scripts',
    connectionTimeoutMillis: Number.parseInt(process.env.DB_CONNECT_TIMEOUT_MS, 10) || 10000
  };
}

module.exports = { databaseUrl, clientConfig, sslFor, readCa };
