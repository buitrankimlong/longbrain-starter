/**
 * Longbrain v8.0 — Database Layer
 * SQLite + FTS5 + sqlite-vec for hybrid search
 * + Usage tracking + Knowledge graph edges
 */
"use strict";
const Database = require("better-sqlite3");
const sqlite_vec = require("sqlite-vec");
const path = require("path");

class LongbrainDB {
  constructor(dbPath) {
    this.db = new Database(dbPath);
    sqlite_vec.load(this.db);

    // Performance: WAL mode + optimize
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("synchronous = NORMAL");
    this.db.pragma("cache_size = -64000"); // 64MB cache

    this.initSchema();
  }

  initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS documents (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        path TEXT UNIQUE NOT NULL,
        title TEXT,
        category TEXT,
        content TEXT,
        content_hash TEXT,
        usage_count INTEGER DEFAULT 0,
        last_used_date TEXT,
        updated_at TEXT DEFAULT (datetime('now'))
      );
    `);

    // v8.0: Add usage columns if missing (migration)
    try {
      this.db.prepare("SELECT usage_count FROM documents LIMIT 1").get();
    } catch {
      this.db.exec("ALTER TABLE documents ADD COLUMN usage_count INTEGER DEFAULT 0");
      this.db.exec("ALTER TABLE documents ADD COLUMN last_used_date TEXT");
    }

    // v8.0: Knowledge graph edges table
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS kg_edges (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        from_id INTEGER REFERENCES documents(id) ON DELETE CASCADE,
        to_id INTEGER REFERENCES documents(id) ON DELETE CASCADE,
        relation TEXT DEFAULT 'relates_to',
        confidence REAL DEFAULT 0.0,
        created_at TEXT DEFAULT (datetime('now')),
        UNIQUE(from_id, to_id, relation)
      );
    `);

    // v8.0: Usage tracking log
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS usage_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        doc_id INTEGER REFERENCES documents(id) ON DELETE CASCADE,
        used_at TEXT DEFAULT (datetime('now')),
        signal_type TEXT DEFAULT 'implicit'
      );
    `);

    // FTS5 + vec0 + triggers (idempotent check needed)
    const hasFts = this.db.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='docs_fts'"
    ).get();

    if (!hasFts) {
      this.db.exec(`
        CREATE VIRTUAL TABLE docs_fts USING fts5(
          title, content,
          content='documents',
          content_rowid='id',
          tokenize='unicode61 remove_diacritics 2'
        );

        CREATE VIRTUAL TABLE docs_vec USING vec0(embedding float[512]);

        CREATE TRIGGER docs_ai AFTER INSERT ON documents BEGIN
          INSERT INTO docs_fts(rowid, title, content) VALUES (new.id, new.title, new.content);
        END;
        CREATE TRIGGER docs_ad AFTER DELETE ON documents BEGIN
          INSERT INTO docs_fts(docs_fts, rowid, title, content)
            VALUES('delete', old.id, old.title, old.content);
        END;
        CREATE TRIGGER docs_au AFTER UPDATE ON documents BEGIN
          INSERT INTO docs_fts(docs_fts, rowid, title, content)
            VALUES('delete', old.id, old.title, old.content);
          INSERT INTO docs_fts(rowid, title, content) VALUES (new.id, new.title, new.content);
        END;
      `);
    }
  }

  // --- CRUD ---

  upsertDocument(filePath, title, category, content, contentHash) {
    const existing = this.db.prepare("SELECT id FROM documents WHERE path = ?").get(filePath);

    if (existing) {
      this.db.prepare(`
        UPDATE documents SET title=?, category=?, content=?, content_hash=?, updated_at=datetime('now')
        WHERE id=?
      `).run(title, category, content, contentHash, existing.id);
      return { id: existing.id, action: "updated" };
    } else {
      const info = this.db.prepare(`
        INSERT INTO documents (path, title, category, content, content_hash) VALUES (?, ?, ?, ?, ?)
      `).run(filePath, title, category, content, contentHash);
      return { id: Number(info.lastInsertRowid), action: "inserted" };
    }
  }

  upsertVector(docId, embedding) {
    // Validate embedding dimensions to prevent SQLite crashes
    if (!(embedding instanceof Float32Array) || embedding.length !== 512) {
      process.stderr.write(`[Longbrain] Invalid embedding: expected Float32Array(512), got ${embedding?.constructor?.name}(${embedding?.length})\n`);
      return;
    }
    // Delete existing vector if any
    this.db.prepare("DELETE FROM docs_vec WHERE rowid = ?").run(BigInt(docId));
    // Insert new — MUST use BigInt for sqlite-vec rowid (BUG-1)
    this.db.prepare("INSERT INTO docs_vec (rowid, embedding) VALUES (?, ?)")
      .run(BigInt(docId), embedding);
  }

  deleteDocument(filePath) {
    const doc = this.db.prepare("SELECT id FROM documents WHERE path = ?").get(filePath);
    if (doc) {
      this.db.prepare("DELETE FROM docs_vec WHERE rowid = ?").run(BigInt(doc.id));
      this.db.prepare("DELETE FROM documents WHERE id = ?").run(doc.id); // triggers handle FTS5
    }
  }

  getDocumentByPath(filePath) {
    return this.db.prepare("SELECT * FROM documents WHERE path = ?").get(filePath);
  }

  getDocumentById(id) {
    return this.db.prepare("SELECT * FROM documents WHERE id = ?").get(id);
  }

  getAllHashes() {
    return new Map(
      this.db.prepare("SELECT path, content_hash FROM documents").all()
        .map(r => [r.path, r.content_hash])
    );
  }

  getDocCount() {
    return this.db.prepare("SELECT COUNT(*) as count FROM documents").get().count;
  }

  getVecCount() {
    return this.db.prepare("SELECT COUNT(*) as count FROM docs_vec").get().count;
  }

  hasEmbedding(docId) {
    return !!this.db.prepare("SELECT rowid FROM docs_vec WHERE rowid = ?").get(BigInt(docId));
  }

  getDocsWithoutEmbeddings() {
    return this.db.prepare(`
      SELECT d.id, d.path, d.title, d.content
      FROM documents d
      LEFT JOIN docs_vec v ON v.rowid = d.id
      WHERE v.rowid IS NULL
    `).all();
  }

  // --- SEARCH ---

  searchFTS(query, limit = 100) {
    try {
      return this.db.prepare(`
        SELECT rowid as id, rank FROM docs_fts
        WHERE docs_fts MATCH ?
        ORDER BY rank
        LIMIT ?
      `).all(query, limit);
    } catch (e) {
      // Invalid FTS query syntax, try escaping
      const escaped = '"' + query.replace(/"/g, '""') + '"';
      try {
        return this.db.prepare(`
          SELECT rowid as id, rank FROM docs_fts
          WHERE docs_fts MATCH ?
          ORDER BY rank
          LIMIT ?
        `).all(escaped, limit);
      } catch {
        return [];
      }
    }
  }

  searchVector(queryEmbedding, limit = 100) {
    return this.db.prepare(`
      SELECT rowid as id, distance FROM docs_vec
      WHERE embedding MATCH ?
      ORDER BY distance
      LIMIT ?
    `).all(queryEmbedding, limit); // queryEmbedding = Float32Array
  }

  // --- v8.0: USAGE TRACKING ---

  trackUsage(docId, signalType = "implicit") {
    this.db.prepare(`
      UPDATE documents SET usage_count = usage_count + 1, last_used_date = datetime('now')
      WHERE id = ?
    `).run(docId);
    this.db.prepare("INSERT INTO usage_log (doc_id, signal_type) VALUES (?, ?)").run(docId, signalType);
  }

  getMaxUsageCount() {
    const row = this.db.prepare("SELECT MAX(usage_count) as max_usage FROM documents").get();
    return row?.max_usage || 1;
  }

  getDocumentWithUsage(id) {
    return this.db.prepare(`
      SELECT *, julianday('now') - julianday(updated_at) as days_old
      FROM documents WHERE id = ?
    `).get(id);
  }

  // --- v8.0: KNOWLEDGE GRAPH ---

  addEdge(fromId, toId, relation = "relates_to", confidence = 0.0) {
    this.db.prepare(`
      INSERT OR REPLACE INTO kg_edges (from_id, to_id, relation, confidence)
      VALUES (?, ?, ?, ?)
    `).run(fromId, toId, relation, confidence);
  }

  getRelatedDocs(docId, limit = 5) {
    return this.db.prepare(`
      SELECT d.id, d.path, d.title, d.category, e.relation, e.confidence
      FROM kg_edges e
      JOIN documents d ON d.id = CASE WHEN e.from_id = ? THEN e.to_id ELSE e.from_id END
      WHERE e.from_id = ? OR e.to_id = ?
      ORDER BY e.confidence DESC
      LIMIT ?
    `).all(docId, docId, docId, limit);
  }

  // Decay unused documents (run periodically)
  decayUsage(decayFactor = 0.95, minDaysInactive = 7) {
    this.db.prepare(`
      UPDATE documents SET usage_count = CAST(usage_count * ? AS INTEGER)
      WHERE last_used_date IS NOT NULL
        AND julianday('now') - julianday(last_used_date) > ?
        AND usage_count > 0
    `).run(decayFactor, minDaysInactive);
  }

  close() {
    this.db.close();
  }
}

module.exports = { LongbrainDB };
