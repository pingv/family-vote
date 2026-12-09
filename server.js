// Family Vote — one vote per person, rate every option 1–5.
// Storage: Postgres when DATABASE_URL is set (recommended on Render),
// otherwise a local JSON file (fine for testing on your own computer).

const express = require("express");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const PORT = process.env.PORT || 3000;
const ADMIN_KEY = process.env.ADMIN_KEY || "";
const CONFIG = JSON.parse(fs.readFileSync(path.join(__dirname, "options.json"), "utf8"));
const OPTION_IDS = CONFIG.options.map((o) => o.id);

// ---------- storage ----------
function nameKey(name) {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

function makeFileStore() {
  const file = path.join(__dirname, "data", "votes.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const read = () => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {});
  const write = (data) => {
    const tmp = file + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, file);
  };
  return {
    kind: "file",
    async init() {},
    async get(key) { return read()[key] || null; },
    async getByToken(token) { return Object.values(read()).find((v) => v.token === token) || null; },
    async upsert(v) { const d = read(); d[v.key] = v; write(d); },
    async all() { return Object.values(read()); },
    async remove(key) { const d = read(); const had = !!d[key]; delete d[key]; write(d); return had; },
  };
}

function makePgStore(url) {
  const { Pool } = require("pg");
  const pool = new Pool({
    connectionString: url,
    ssl: url.includes("localhost") ? false : { rejectUnauthorized: false },
  });
  const row = (r) => r && { key: r.name_key, name: r.name, token: r.token, ratings: r.ratings, updatedAt: r.updated_at };
  return {
    kind: "postgres",
    async init() {
      await pool.query(`CREATE TABLE IF NOT EXISTS votes (
        name_key TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        token TEXT NOT NULL,
        ratings JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
    },
    async get(key) { return row((await pool.query("SELECT * FROM votes WHERE name_key=$1", [key])).rows[0]); },
    async getByToken(token) { return row((await pool.query("SELECT * FROM votes WHERE token=$1 LIMIT 1", [token])).rows[0]); },
    async upsert(v) {
      await pool.query(
        `INSERT INTO votes (name_key, name, token, ratings, updated_at) VALUES ($1,$2,$3,$4,now())
         ON CONFLICT (name_key) DO UPDATE SET name=$2, token=$3, ratings=$4, updated_at=now()`,
        [v.key, v.name, v.token, JSON.stringify(v.ratings)]
      );
    },
    async all() { return (await pool.query("SELECT * FROM votes ORDER BY updated_at")).rows.map(row); },
    async remove(key) { return (await pool.query("DELETE FROM votes WHERE name_key=$1", [key])).rowCount > 0; },
  };
}

const store = process.env.DATABASE_URL ? makePgStore(process.env.DATABASE_URL) : makeFileStore();

// ---------- app ----------
const app = express();
app.use(express.json({ limit: "20kb" }));
app.use(express.static(path.join(__dirname, "public")));

const wrap = (fn) => (req, res) => fn(req, res).catch((e) => {
  console.error(e);
  res.status(500).json({ error: "Something went wrong. Please try again." });
});

app.get("/api/config", (req, res) => res.json(CONFIG));

app.get("/api/my-vote", wrap(async (req, res) => {
  const token = String(req.query.token || "");
  if (!token) return res.json(null);
  const v = await store.getByToken(token);
  res.json(v ? { name: v.name, ratings: v.ratings } : null);
}));

app.post("/api/vote", wrap(async (req, res) => {
  const { name, token, ratings } = req.body || {};
  if (typeof name !== "string" || !name.trim() || name.trim().length > 40)
    return res.status(400).json({ error: "Please enter your name (up to 40 characters)." });
  if (typeof token !== "string" || token.length < 10 || token.length > 100)
    return res.status(400).json({ error: "Invalid session. Please reload the page." });
  if (!ratings || typeof ratings !== "object")
    return res.status(400).json({ error: "Please rate every option." });

  const clean = {};
  for (const id of OPTION_IDS) {
    const r = Number(ratings[id]);
    if (!Number.isInteger(r) || r < 1 || r > 5)
      return res.status(400).json({ error: "Please rate every option from 1 to 5 stars." });
    clean[id] = r;
  }

  const key = nameKey(name);
  const existing = await store.get(key);
  if (existing && existing.token !== token)
    return res.status(409).json({
      error: `"${existing.name}" has already voted from another device. If that's you, ask the organizer to reset your vote.`,
    });

  // If this device previously voted under a different name, replace that vote (one vote per device too).
  const mine = await store.getByToken(token);
  if (mine && mine.key !== key) await store.remove(mine.key);

  await store.upsert({ key, name: name.trim().replace(/\s+/g, " "), token, ratings: clean });
  res.json({ ok: true, updated: !!existing });
}));

app.get("/api/results", wrap(async (req, res) => {
  const votes = await store.all();
  const results = CONFIG.options.map((o) => {
    const rs = votes.map((v) => v.ratings[o.id]).filter((r) => Number.isInteger(r));
    const dist = [1, 2, 3, 4, 5].map((s) => rs.filter((r) => r === s).length);
    const avg = rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : 0;
    return { ...o, average: Math.round(avg * 100) / 100, count: rs.length, distribution: dist };
  }).sort((a, b) => b.average - a.average || b.count - a.count);
  res.json({ totalVoters: votes.length, voters: votes.map((v) => v.name).sort(), results });
}));

// ---------- organizer tools (only when ADMIN_KEY is set) ----------
const isAdmin = (req) => ADMIN_KEY &&
  crypto.timingSafeEqual(
    crypto.createHash("sha256").update(String(req.query.key || "")).digest(),
    crypto.createHash("sha256").update(ADMIN_KEY).digest()
  );

app.get("/api/admin/votes", wrap(async (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: "Forbidden" });
  res.json((await store.all()).map(({ name, ratings, updatedAt }) => ({ name, ratings, updatedAt })));
}));

app.delete("/api/admin/votes/:name", wrap(async (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: "Forbidden" });
  const removed = await store.remove(nameKey(req.params.name));
  res.json({ removed });
}));

store.init().then(() => {
  app.listen(PORT, () => console.log(`Family Vote running on port ${PORT} (storage: ${store.kind})`));
}).catch((e) => {
  console.error("Failed to start:", e);
  process.exit(1);
});
