'use strict';

/*
 * Read-only encryption-key diagnostic.
 *
 * Usage:
 *   npm run encryption:check
 *
 * Prints only table names, column names, checked counts and failed counts.
 * It never reads the canary plain text back into output, never prints values,
 * and never writes, repairs or creates a canary.
 *
 * Exit codes:
 *   0  canary verified, or an uninitialized legacy database whose encrypted
 *      values all decrypt with the current key
 *   1  key missing, canary mismatch, metadata table missing, or a decrypt failure
 */

require('dotenv').config({ quiet: true });

const { openReadOnlyDatabase } = require('../readonly-db');
const encryption = require('../encryption');
const encryptionHealth = require('../encryption-health');

let database = null;

function printWarnings(warnings) {
  for (const warning of warnings) console.warn(warning);
}

async function main() {
  const production = process.env.NODE_ENV === 'production';
  const loaded = encryption.loadEncryptionKey({ production, createLocal: false });
  printWarnings(loaded.warnings);
  if (!loaded.key) {
    console.error(loaded.error ? loaded.error.message : 'No encryption key is configured.');
    process.exitCode = 1;
    return;
  }

  // A separate read-only connection. It never loads the application database
  // layer, so no table is created and no migration runs.
  database = await openReadOnlyDatabase();
  const state = await encryptionHealth.inspectKey(database, loaded.key);

  if (state.tableMissing) {
    console.error('Encryption metadata table is missing. Run db:migrate first.');
    process.exitCode = 1;
    return;
  }

  console.log('Encryption key check (read-only)');
  if (state.canary === 'verified') {
    console.log('canary: verified');
  } else if (state.canary === 'missing') {
    console.log('canary: not initialized (legacy database)');
  } else {
    console.log('canary: FAILED (the current key did not create it)');
  }

  for (const entry of state.results) {
    const name = `${entry.table}.${entry.column}`;
    if (entry.skipped) {
      console.log(`${name}: skipped (column missing)`);
    } else {
      console.log(`${name}: checked=${entry.checked} failed=${entry.failed}`);
    }
  }
  if (state.phoneHash && state.phoneHash.skipped) {
    console.log('users.phone_hash: skipped (table missing)');
  } else if (state.phoneHash) {
    console.log(
      `users.phone_hash: checked=${state.phoneHash.checked} failed=${state.phoneHash.failed} unverifiable=${state.phoneHash.unverifiable}`
    );
  }
  console.log(`total: checked=${state.checked} failed=${state.failed}`);

  const phoneHashFailed = state.phoneHash ? state.phoneHash.failed : 0;
  if (state.canary === 'missing' && state.failed === 0 && phoneHashFailed === 0) {
    console.log(
      'result: OK, but the canary is not initialized. The next application start will create it.'
    );
  } else if (state.ok) {
    console.log('result: OK');
  } else {
    console.log('result: FAILED');
    process.exitCode = 1;
  }
}

main()
  .catch((error) => {
    // Never print values. Driver messages describe the connection or schema only.
    console.error('Encryption check could not run:', error && error.message ? error.message : 'unknown error');
    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      await database?.close();
    } catch {
      /* ignore */
    }
  });
