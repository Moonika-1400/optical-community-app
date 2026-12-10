'use strict';

/*
 * SQL dialect bridge for the PostgreSQL adapter.
 *
 * The application was written for SQLite: `?` positional placeholders, named
 * `@name` placeholders and object/array parameter styles. This module compiles
 * those statements to PostgreSQL `$1..$n` without touching string literals,
 * quoted identifiers, comments or `::type` casts.
 */

const namedPattern = /^[A-Za-z_][A-Za-z0-9_]*/;
const dollarPattern = /^\$[A-Za-z_][A-Za-z0-9_]*\$|^\$\$/;

function isWordChar(ch) {
  return Boolean(ch) && /[A-Za-z0-9_]/.test(ch);
}

function compileSql(sql) {
  let text = '';
  let i = 0;
  let positional = 0;
  const slots = [];
  const named = new Map();

  function addNamed(name) {
    if (!named.has(name)) {
      named.set(name, slots.length);
      slots.push({ type: 'named', name });
    }
    return named.get(name) + 1;
  }

  function addPositional() {
    positional += 1;
    slots.push({ type: 'positional' });
    return slots.length;
  }

  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];

    // Single-quoted string literal. SQLite escapes a quote by doubling it.
    if (ch === "'") {
      text += ch;
      i += 1;
      while (i < sql.length) {
        if (sql[i] === "'" && sql[i + 1] === "'") {
          text += "''";
          i += 2;
        } else if (sql[i] === "'") {
          text += "'";
          i += 1;
          break;
        } else {
          text += sql[i];
          i += 1;
        }
      }
      continue;
    }

    // Double-quoted identifier.
    if (ch === '"') {
      text += ch;
      i += 1;
      while (i < sql.length) {
        if (sql[i] === '"' && sql[i + 1] === '"') {
          text += '""';
          i += 2;
        } else if (sql[i] === '"') {
          text += '"';
          i += 1;
          break;
        } else {
          text += sql[i];
          i += 1;
        }
      }
      continue;
    }

    // Line comment.
    if (ch === '-' && next === '-') {
      while (i < sql.length && sql[i] !== '\n') {
        text += sql[i];
        i += 1;
      }
      continue;
    }

    // Block comment.
    if (ch === '/' && next === '*') {
      text += '/*';
      i += 2;
      while (i < sql.length && !(sql[i] === '*' && sql[i + 1] === '/')) {
        text += sql[i];
        i += 1;
      }
      if (i < sql.length) {
        text += '*/';
        i += 2;
      }
      continue;
    }

    // Dollar-quoted string (used by PostgreSQL functions, if ever needed).
    if (ch === '$') {
      const match = dollarPattern.exec(sql.slice(i));
      if (match) {
        const tag = match[0];
        text += tag;
        i += tag.length;
        const end = sql.indexOf(tag, i);
        if (end === -1) {
          text += sql.slice(i);
          i = sql.length;
        } else {
          text += sql.slice(i, end + tag.length);
          i = end + tag.length;
        }
        continue;
      }
    }

    // Positional placeholder.
    if (ch === '?') {
      text += `$${addPositional()}`;
      i += 1;
      continue;
    }

    // PostgreSQL cast: consume both colons so the type name is not mistaken
    // for a named :parameter.
    if (ch === ':' && next === ':') {
      text += '::';
      i += 2;
      continue;
    }

    // Named placeholder: @name or :name.
    if (ch === '@' || ch === ':') {
      const match = namedPattern.exec(sql.slice(i + 1));
      if (match) {
        text += `$${addNamed(match[0])}`;
        i += 1 + match[0].length;
        continue;
      }
    }

    text += ch;
    i += 1;
  }

  return { text, slots };
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && !Buffer.isBuffer(value);
}

function buildValues(slots, args) {
  if (slots.length === 0) return [];
  const hasNamed = slots.some((slot) => slot.type === 'named');
  let namedValues = null;
  let positionalValues = args;

  if (args.length === 1 && Array.isArray(args[0])) {
    positionalValues = args[0];
  } else if (args.length === 1 && isPlainObject(args[0])) {
    if (hasNamed) namedValues = args[0];
    else positionalValues = Object.values(args[0]);
  }

  let positionalIndex = 0;
  return slots.map((slot) => {
    if (slot.type === 'named') {
      if (!namedValues || !Object.prototype.hasOwnProperty.call(namedValues, slot.name)) {
        throw new Error(`Missing named SQL parameter @${slot.name}.`);
      }
      return namedValues[slot.name];
    }
    const value = positionalValues[positionalIndex];
    positionalIndex += 1;
    return value;
  });
}

const statementCache = new Map();

function compiled(sql) {
  let entry = statementCache.get(sql);
  if (!entry) {
    entry = compileSql(sql);
    // Keep the cache bounded for long-running processes.
    if (statementCache.size > 500) statementCache.clear();
    statementCache.set(sql, entry);
  }
  return entry;
}

module.exports = { compileSql, buildValues, compiled, isWordChar };
