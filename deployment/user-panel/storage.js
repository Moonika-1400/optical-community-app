'use strict';

/*
 * Deployment build: local upload storage only.
 *
 * Upload keys are the same `/uploads/...` paths used by the existing app, e.g.
 *   posts/1712345678-abcd.jpg
 *
 * Files live under UPLOAD_DIR (on Render: /var/data/uploads). The Supabase
 * Storage driver from the in-progress migration is not included here.
 */

const fs = require('fs');
const path = require('path');

const UPLOAD_DIR = process.env.UPLOAD_DIR
  ? path.resolve(process.env.UPLOAD_DIR)
  : path.join(__dirname, 'public', 'uploads');

function safeKey(key) {
  const value = String(key || '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '');
  if (!/^[A-Za-z0-9._/-]+$/.test(value) || value.includes('..')) {
    throw new Error('Invalid storage key.');
  }
  return value;
}

function localPath(key) {
  const absolute = path.resolve(UPLOAD_DIR, safeKey(key));
  if (!absolute.startsWith(`${path.resolve(UPLOAD_DIR)}${path.sep}`)) {
    throw new Error('Invalid storage path.');
  }
  return absolute;
}

async function put(key, buffer) {
  const clean = safeKey(key);
  const target = localPath(clean);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, buffer);
  return clean;
}

async function get(key) {
  const clean = safeKey(key);
  const target = localPath(clean);
  try {
    return { buffer: await fs.promises.readFile(target), contentType: '' };
  } catch {
    return null;
  }
}

async function remove(key) {
  const clean = safeKey(key);
  try {
    await fs.promises.unlink(localPath(clean));
    return true;
  } catch {
    return false;
  }
}

function contentTypeFor(key) {
  const ext = path.extname(String(key || '')).toLowerCase();
  return (
    {
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.png': 'image/png',
      '.webp': 'image/webp',
      '.pdf': 'application/pdf',
      '.doc': 'application/msword',
      '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      '.txt': 'text/plain; charset=utf-8',
      '.zip': 'application/zip',
      '.mp4': 'video/mp4',
      '.webm': 'video/webm'
    }[ext] || 'application/octet-stream'
  );
}

module.exports = {
  driver: 'local',
  bucket: '',
  uploadDir: UPLOAD_DIR,
  put,
  get,
  remove,
  contentTypeFor,
  safeKey
};
