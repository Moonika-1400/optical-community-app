const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const path = require('path');
const db = require('./db');

const SECRET = process.env.JWT_SECRET || 'dev-only-secret';
const ROLES = ['student', 'professional', 'trainer', 'employer'];
const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

app.post('/api/register', async (req, res) => {
  const { name, email, role, password } = req.body || {};
  if (!name || !/^\S+@\S+\.\S+$/.test(email || '')) return res.status(400).json({ error: 'Enter your name and a valid email.' });
  if (!ROLES.includes(role)) return res.status(400).json({ error: 'Choose a role.' });
  if (!password || password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters.' });
  const hash = await bcrypt.hash(password, 12);
  try {
    db.prepare('INSERT INTO users (name,email,role,password_hash) VALUES (?,?,?,?)').run(name.trim(), email.toLowerCase(), role, hash);
    res.status(201).json({ ok: true });
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) return res.status(409).json({ error: 'This email is already registered. Log in instead.' });
    res.status(500).json({ error: 'Something went wrong. Try again.' });
  }
});

app.post('/api/login', async (req, res) => {
  const { email, password } = req.body || {};
  const u = db.prepare('SELECT * FROM users WHERE email = ?').get((email || '').toLowerCase());
  const ok = u && await bcrypt.compare(password || '', u.password_hash);
  if (!ok) return res.status(401).json({ error: 'Email or password is incorrect.' });
  const token = jwt.sign({ id: u.id, role: u.role }, SECRET, { expiresIn: '7d' });
  res.json({ token, user: { name: u.name, role: u.role } });
});

app.get('/api/me', (req, res) => {
  try {
    const p = jwt.verify((req.headers.authorization || '').replace('Bearer ', ''), SECRET);
    const u = db.prepare('SELECT name,email,role FROM users WHERE id=?').get(p.id);
    u ? res.json(u) : res.status(401).json({ error: 'Not registered' });
  } catch { res.status(401).json({ error: 'Please log in.' }); }
});

app.listen(process.env.PORT || 3000, () => console.log('Optical Community running'));
