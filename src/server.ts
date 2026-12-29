import "dotenv/config";
import argon2 from "argon2";
import connectPgSimple from "connect-pg-simple";
import { randomBytes, randomUUID, createHash, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express, { type NextFunction, type Request, type Response } from "express";
import { createServer, type Server as HttpServer } from "node:http";
import rateLimit from "express-rate-limit";
import session from "express-session";
import helmet from "helmet";
import pg from "pg";
import { Server as SocketServer } from "socket.io";
import { z } from "zod";

const { Pool } = pg;
const appName = "Vavax Relay";
const port = Number(process.env.PORT ?? 3000);
const databaseUrl = process.env.DATABASE_URL;
const sessionSecret = process.env.SESSION_SECRET;
const bootstrapToken = process.env.BOOTSTRAP_TOKEN ?? "";
const appBaseUrl = (process.env.APP_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const emailDomain = "@vavax.fr";

if (!databaseUrl || !sessionSecret || sessionSecret.length < 32) {
  throw new Error("Set DATABASE_URL and a SESSION_SECRET of at least 32 characters.");
}

const pool = new Pool({ connectionString: databaseUrl, max: 10 });
const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(helmet({ crossOriginEmbedderPolicy: false }));
app.use(express.json({ limit: "32kb" }));

const PgStore = connectPgSimple(session);
const sessionMiddleware = session({
  name: "vavax.relay.sid",
  secret: sessionSecret,
  store: new PgStore({ pool, tableName: "web_sessions", createTableIfMissing: true }),
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 1000 * 60 * 60 * 24 * 14,
  },
});
app.use(sessionMiddleware);

const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 8, standardHeaders: "draft-8", legacyHeaders: false });
const inviteLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 20, standardHeaders: "draft-8", legacyHeaders: false });

type CurrentUser = { id: string; email: string; displayName: string; role: "admin" | "member" };
type AuthedRequest = Request & { user: CurrentUser };
const emailSchema = z.string().email().max(254).transform((value) => value.trim().toLowerCase());
const passwordSchema = z.string().min(12).max(128);

function publicUser(row: { id: string; email: string; display_name: string; role: "admin" | "member" }): CurrentUser {
  return { id: row.id, email: row.email, displayName: row.display_name, role: row.role };
}

function asyncRoute(handler: (req: Request, res: Response, next: NextFunction) => Promise<unknown>) {
  return (req: Request, res: Response, next: NextFunction) => {
    void handler(req, res, next).catch(next);
  };
}

function hasCompanyEmail(email: string): boolean {
  return email.toLowerCase().endsWith(emailDomain);
}

function tokenDigest(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!req.session.userId) {
    res.status(401).json({ error: "Sign in required." });
    return;
  }
  void pool.query("SELECT id, email, display_name, role FROM users WHERE id = $1", [req.session.userId])
    .then(({ rows }) => {
      if (!rows[0]) {
        req.session.destroy(() => undefined);
        res.status(401).json({ error: "Sign in required." });
        return;
      }
      (req as AuthedRequest).user = publicUser(rows[0]);
      next();
    })
    .catch(next);
}

function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if ((req as AuthedRequest).user?.role !== "admin") {
    res.status(403).json({ error: "Administrator access required." });
    return;
  }
  next();
}

async function regenerateSession(req: Request, userId: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    req.session.regenerate((error) => (error ? reject(error) : resolve()));
  });
  req.session.userId = userId;
  await new Promise<void>((resolve, reject) => {
    req.session.save((error) => (error ? reject(error) : resolve()));
  });
}

async function createUser(
  client: pg.PoolClient,
  email: string,
  displayName: string,
  password: string,
  role: "admin" | "member",
): Promise<CurrentUser> {
  const passwordHash = await argon2.hash(password, { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
  const { rows } = await client.query(
    "INSERT INTO users (id, email, display_name, password_hash, role) VALUES ($1, $2, $3, $4, $5) RETURNING id, email, display_name, role",
    [randomUUID(), email, displayName.trim(), passwordHash, role],
  );
  return publicUser(rows[0]);
}

app.get("/api/health", asyncRoute(async (_req, res) => {
  await pool.query("SELECT 1");
  res.json({ ok: true, service: appName });
}));

app.get("/api/status", asyncRoute(async (_req, res) => {
  const { rows } = await pool.query("SELECT count(*)::int AS count FROM users");
  const noUsers = rows[0].count === 0;
  res.json({
    needsSetup: noUsers && Boolean(bootstrapToken),
    setupAvailable: noUsers && Boolean(bootstrapToken),
    emailDomain,
    appName,
  });
}));

app.post("/api/setup", loginLimiter, asyncRoute(async (req, res) => {
  const parsed = z.object({
    token: z.string().min(32),
    email: emailSchema,
    displayName: z.string().trim().min(2).max(80),
    password: passwordSchema,
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Enter a valid company email, name, and password (12–128 characters)." });
  const { token, email, displayName, password } = parsed.data;
  if (!bootstrapToken || !safeEqual(token, bootstrapToken)) return res.status(403).json({ error: "Setup is unavailable." });
  if (!hasCompanyEmail(email)) return res.status(400).json({ error: `Use a ${emailDomain} address.` });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(79041327)");
    const { rows: existing } = await client.query("SELECT id FROM users LIMIT 1");
    if (existing.length) {
      await client.query("ROLLBACK");
      return res.status(409).json({ error: "Initial setup has already been completed." });
    }
    const user = await createUser(client, email, displayName, password, "admin");
    await client.query("INSERT INTO channels (id, slug, name, description, created_by) VALUES ($1, 'general', 'General', 'Company-wide discussion', $2)", [randomUUID(), user.id]);
    await client.query("COMMIT");
    await regenerateSession(req, user.id);
    return res.status(201).json({ user });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}));

app.post("/api/auth/login", loginLimiter, asyncRoute(async (req, res) => {
  const parsed = z.object({ email: emailSchema, password: z.string().min(1).max(128) }).safeParse(req.body);
  if (!parsed.success || !hasCompanyEmail(parsed.data.email)) return res.status(401).json({ error: "Email or password is incorrect." });
  const { rows } = await pool.query("SELECT id, email, display_name, role, password_hash FROM users WHERE email = $1", [parsed.data.email]);
  const row = rows[0];
  if (!row || !(await argon2.verify(row.password_hash, parsed.data.password))) {
    return res.status(401).json({ error: "Email or password is incorrect." });
  }
  await regenerateSession(req, row.id);
  return res.json({ user: publicUser(row) });
}));

app.post("/api/auth/logout", asyncRoute(async (req, res) => {
  await new Promise<void>((resolve, reject) => {
    req.session.destroy((error) => (error ? reject(error) : resolve()));
  });
  res.clearCookie("vavax.relay.sid", { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" });
  res.status(204).end();
}));

app.get("/api/me", requireAuth, (req, res) => res.json({ user: (req as AuthedRequest).user }));
app.get("/api/users", requireAuth, asyncRoute(async (_req, res) => {
  const { rows } = await pool.query("SELECT id, email, display_name, role FROM users ORDER BY display_name");
  return res.json({ users: rows.map(publicUser) });
}));

app.post("/api/auth/change-password", requireAuth, loginLimiter, asyncRoute(async (req, res) => {
  const parsed = z.object({ currentPassword: z.string().min(1).max(128), newPassword: passwordSchema }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "New password must be between 12 and 128 characters." });
  const user = (req as AuthedRequest).user;
  const { rows } = await pool.query("SELECT password_hash FROM users WHERE id = $1", [user.id]);
  if (!rows[0] || !(await argon2.verify(rows[0].password_hash, parsed.data.currentPassword))) {
    return res.status(400).json({ error: "Current password is incorrect." });
  }
  const hash = await argon2.hash(parsed.data.newPassword, { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
  await pool.query("UPDATE users SET password_hash = $1 WHERE id = $2", [hash, user.id]);
  return res.json({ ok: true });
}));

app.post("/api/invitations", requireAuth, requireAdmin, inviteLimiter, asyncRoute(async (req, res) => {
  const parsed = z.object({ email: emailSchema }).safeParse(req.body);
  if (!parsed.success || !hasCompanyEmail(parsed.data.email)) return res.status(400).json({ error: `Enter an email ending in ${emailDomain}.` });
  const email = parsed.data.email;
  const existing = await pool.query("SELECT id FROM users WHERE email = $1", [email]);
  if (existing.rows.length) return res.status(409).json({ error: "That person already has an account." });
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 3);
  await pool.query(
    "INSERT INTO invitations (id, email, token_hash, invited_by, expires_at) VALUES ($1, $2, $3, $4, $5)",
    [randomUUID(), email, tokenDigest(token), (req as AuthedRequest).user.id, expiresAt],
  );
  return res.status(201).json({ email, expiresAt, inviteUrl: `${appBaseUrl}/invite/${token}` });
}));

app.get("/api/invitations/:token", asyncRoute(async (req, res) => {
  const { rows } = await pool.query(
    "SELECT email, expires_at FROM invitations WHERE token_hash = $1 AND accepted_at IS NULL AND expires_at > now()",
    [tokenDigest(req.params.token)],
  );
  if (!rows[0]) return res.status(404).json({ error: "This invite is invalid or has expired." });
  return res.json({ email: rows[0].email, expiresAt: rows[0].expires_at });
}));

app.post("/api/invitations/:token/accept", loginLimiter, asyncRoute(async (req, res) => {
  const parsed = z.object({ displayName: z.string().trim().min(2).max(80), password: passwordSchema }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Enter a name and a password of at least 12 characters." });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query(
      "SELECT id, email FROM invitations WHERE token_hash = $1 AND accepted_at IS NULL AND expires_at > now() FOR UPDATE",
      [tokenDigest(req.params.token)],
    );
    if (!rows[0]) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "This invite is invalid or has expired." });
    }
    if (!hasCompanyEmail(rows[0].email)) {
      await client.query("ROLLBACK");
      return res.status(403).json({ error: `Invites must use a ${emailDomain} address.` });
    }
    const user = await createUser(client, rows[0].email, parsed.data.displayName, parsed.data.password, "member");
    await client.query("UPDATE invitations SET accepted_at = now() WHERE id = $1", [rows[0].id]);
    await client.query("COMMIT");
    await regenerateSession(req, user.id);
    return res.status(201).json({ user });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}));

app.get("/api/channels", requireAuth, asyncRoute(async (_req, res) => {
  const { rows } = await pool.query(
    "SELECT c.id, c.slug, c.name, c.description, c.created_at, count(m.id)::int AS message_count FROM channels c LEFT JOIN messages m ON m.channel_id = c.id GROUP BY c.id ORDER BY c.name",
  );
  return res.json({ channels: rows });
}));

app.post("/api/channels", requireAuth, requireAdmin, asyncRoute(async (req, res) => {
  const parsed = z.object({ name: z.string().trim().min(2).max(50), description: z.string().trim().max(240).default("") }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Enter a channel name (2–50 characters)." });
  const slug = parsed.data.name.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  if (!slug) return res.status(400).json({ error: "Choose a name with letters or numbers." });
  try {
    const { rows } = await pool.query(
      "INSERT INTO channels (id, slug, name, description, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING id, slug, name, description, created_at",
      [randomUUID(), slug, parsed.data.name, parsed.data.description, (req as AuthedRequest).user.id],
    );
    return res.status(201).json({ channel: rows[0] });
  } catch (error) {
    if ((error as { code?: string }).code === "23505") return res.status(409).json({ error: "A channel with that name already exists." });
    throw error;
  }
}));

app.get("/api/channels/:channelId/messages", requireAuth, asyncRoute(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT m.id, m.channel_id, m.sender_id, m.parent_id, m.body, m.created_at, m.edited_at,
            u.display_name AS sender_name, u.email AS sender_email,
            COALESCE((SELECT json_agg(json_build_object('emoji', r.emoji, 'count', r.total, 'mine', r.mine))
              FROM (SELECT emoji, count(*)::int AS total, bool_or(user_id = $2) AS mine
                FROM reactions WHERE message_id = m.id GROUP BY emoji) r), '[]'::json) AS reactions
       FROM (SELECT * FROM messages WHERE channel_id = $1 ORDER BY created_at DESC LIMIT 100) m
       JOIN users u ON u.id = m.sender_id ORDER BY m.created_at ASC`,
    [req.params.channelId, (req as AuthedRequest).user.id],
  );
  return res.json({ messages: rows });
}));

async function messagePayload(messageId: string, userId: string) {
  const { rows } = await pool.query(
    `SELECT m.id, m.channel_id, m.sender_id, m.parent_id, m.body, m.created_at, m.edited_at,
            u.display_name AS sender_name, u.email AS sender_email,
            COALESCE((SELECT json_agg(json_build_object('emoji', r.emoji, 'count', r.total, 'mine', r.mine))
              FROM (SELECT emoji, count(*)::int AS total, bool_or(user_id = $2) AS mine
                FROM reactions WHERE message_id = m.id GROUP BY emoji) r), '[]'::json) AS reactions
       FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.id = $1`,
    [messageId, userId],
  );
  return rows[0];
}

let io: SocketServer;
app.post("/api/channels/:channelId/messages", requireAuth, asyncRoute(async (req, res) => {
  const parsed = z.object({ body: z.string().trim().min(1).max(4000), parentId: z.string().uuid().optional() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Messages must contain 1–4000 characters." });
  const user = (req as AuthedRequest).user;
  const channelId = req.params.channelId;
  const channel = await pool.query("SELECT id FROM channels WHERE id = $1", [channelId]);
  if (!channel.rows[0]) return res.status(404).json({ error: "Channel not found." });
  if (parsed.data.parentId) {
    const parent = await pool.query("SELECT id FROM messages WHERE id = $1 AND channel_id = $2", [parsed.data.parentId, channelId]);
    if (!parent.rows[0]) return res.status(400).json({ error: "Reply target is not in this channel." });
  }
  const { rows } = await pool.query(
    "INSERT INTO messages (id, channel_id, sender_id, parent_id, body) VALUES ($1, $2, $3, $4, $5) RETURNING id",
    [randomUUID(), channelId, user.id, parsed.data.parentId ?? null, parsed.data.body],
  );
  const message = await messagePayload(rows[0].id, user.id);
  io.to(channelId).emit("message:new", message);
  return res.status(201).json({ message });
}));

app.put("/api/messages/:messageId/reactions", requireAuth, asyncRoute(async (req, res) => {
  const parsed = z.object({ emoji: z.string().trim().min(1).max(16) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Choose a valid reaction." });
  const user = (req as AuthedRequest).user;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query("SELECT id, channel_id FROM messages WHERE id = $1 FOR UPDATE", [req.params.messageId]);
    if (!rows[0]) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "Message not found." });
    }
    const existing = await client.query("SELECT 1 FROM reactions WHERE message_id = $1 AND user_id = $2 AND emoji = $3", [rows[0].id, user.id, parsed.data.emoji]);
    if (existing.rows.length) await client.query("DELETE FROM reactions WHERE message_id = $1 AND user_id = $2 AND emoji = $3", [rows[0].id, user.id, parsed.data.emoji]);
    else await client.query("INSERT INTO reactions (message_id, user_id, emoji) VALUES ($1, $2, $3)", [rows[0].id, user.id, parsed.data.emoji]);
    await client.query("COMMIT");
    const message = await messagePayload(rows[0].id, user.id);
    io.to(rows[0].channel_id).emit("message:reaction", { messageId: message.id, reactions: message.reactions });
    return res.json({ reactions: message.reactions });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}));

app.use("/api", (_req, res) => res.status(404).json({ error: "API route not found." }));
app.use(express.static(path.resolve("web-dist"), { index: false, maxAge: process.env.NODE_ENV === "production" ? "1h" : 0 }));
app.get("*", (_req, res) => res.sendFile(path.resolve("web-dist/index.html")));

app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  console.error("Request failed:", error);
  if (res.headersSent) return;
  res.status(500).json({ error: "Internal server error." });
});

let httpServer: HttpServer | undefined;

async function main(): Promise<void> {
  const migration = await readFile(path.resolve("migrations/001_init.sql"), "utf8");
  await pool.query(migration);
  console.log("Database schema is ready.");
  httpServer = createServer(app);
  io = new SocketServer(httpServer, { serveClient: true, cors: { origin: false } });
  io.engine.use(sessionMiddleware);
  io.use((socket, next) => {
    const request = socket.request as Request;
    if (!request.session?.userId) return next(new Error("Authentication required."));
    next();
  });
  io.on("connection", (socket) => {
    socket.on("channel:join", async (channelId: string) => {
      if (typeof channelId !== "string" || channelId.length > 64) return;
      const { rows } = await pool.query("SELECT id FROM channels WHERE id = $1", [channelId]).catch(() => ({ rows: [] }));
      if (!rows[0]) return;
      for (const room of socket.rooms) if (room !== socket.id) await socket.leave(room);
      await socket.join(channelId);
    });
  });
  httpServer.listen(port, "0.0.0.0", () => console.log(`${appName} listening on port ${port}.`));
}

void main().catch((error: unknown) => {
  console.error("Startup failed:", error);
  process.exitCode = 1;
  httpServer?.close();
  void pool.end();
});

const shutdown = () => {
  if (httpServer) {
    io.close();
    httpServer.close(() => void pool.end());
  } else {
    void pool.end();
  }
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
