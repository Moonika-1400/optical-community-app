'use strict';

/*
 * Copy existing local uploads to Supabase Storage with identical keys.
 *
 * Requires SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and
 * SUPABASE_STORAGE_BUCKET (default: optical-uploads).
 *
 * Usage: npm run storage:sync
 */

require('dotenv').config();

const fs = require('fs');
const path = require('path');
const storage = require('../storage');

const SOURCE = process.env.UPLOAD_DIR
  ? path.resolve(process.env.UPLOAD_DIR)
  : path.join(__dirname, '..', 'public', 'uploads');
const FOLDERS = ['avatars', 'posts', 'chat'];

async function main() {
  if (storage.driver !== 'supabase') {
    throw new Error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to copy uploads to Supabase Storage.');
  }

  let copied = 0;
  let skipped = 0;
  for (const folder of FOLDERS) {
    const directory = path.join(SOURCE, folder);
    if (!fs.existsSync(directory)) continue;
    for (const name of fs.readdirSync(directory)) {
      const absolute = path.join(directory, name);
      if (!fs.statSync(absolute).isFile()) continue;
      const key = `${folder}/${name}`;
      const existing = await storage.get(key);
      if (existing && existing.buffer.length === fs.statSync(absolute).size) {
        skipped += 1;
        continue;
      }
      await storage.put(key, await fs.promises.readFile(absolute), storage.contentTypeFor(name));
      copied += 1;
      console.log(`uploaded ${key}`);
    }
  }

  console.log(`\nDone. uploaded=${copied} already-present=${skipped} bucket=${storage.bucket}`);
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
