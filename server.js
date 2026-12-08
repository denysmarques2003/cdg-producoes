const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { Pool } = require("pg");
const { S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand, PutBucketCorsCommand } = require("@aws-sdk/client-s3");
const sharp = require("sharp");
const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");

const root = __dirname;
const port = process.env.PORT || 3000;
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DATABASE_URL?.includes("railway") ? { rejectUnauthorized: false } : undefined, max: 8 });
const s3 = new S3Client({
  endpoint: process.env.S3_ENDPOINT,
  region: process.env.S3_REGION || "auto",
  forcePathStyle: true,
  credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY }
});
const bucket = process.env.S3_BUCKET;
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || "").toLowerCase();
const ADMIN_HASH = process.env.ADMIN_PASSWORD_HASH || "";
const types = { ".html":"text/html; charset=utf-8", ".css":"text/css; charset=utf-8", ".js":"text/javascript; charset=utf-8", ".json":"application/json; charset=utf-8", ".svg":"image/svg+xml", ".ico":"image/x-icon" };
const loginAttempts = new Map();

function hashPassword(password, salt = crypto.randomBytes(16).toString("base64url"), iterations = 310000) {
  const derived = crypto.pbkdf2Sync(password, Buffer.from(salt, "base64url"), iterations, 32, "sha256").toString("base64url");
  return "pbkdf2$" + iterations + "$" + salt + "$" + derived;
}
function verifyPassword(password, stored) {
  try {
    const [kind, rounds, salt, expected] = stored.split("$");
    if (kind !== "pbkdf2" || !rounds || !salt || !expected) return false;
    const actual = Buffer.from(hashPassword(password, salt, Number(rounds)).split("$")[3], "base64url");
    const target = Buffer.from(expected, "base64url");
    return actual.length === target.length && crypto.timingSafeEqual(actual, target);
  } catch { return false; }
}
function tokenHash(token) { return crypto.createHash("sha256").update(token).digest("hex"); }
function cookie(res, token, maxAge) {
  res.setHeader("Set-Cookie", "cdg_session=" + token + "; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=" + maxAge);
}
function clearCookie(res) { res.setHeader("Set-Cookie", "cdg_session=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0"); }
function send(res, status, data, headers = {}) {
  res.writeHead(status, { "Content-Type":"application/json; charset=utf-8", "Cache-Control":"no-store", "X-Content-Type-Options":"nosniff", ...headers });
  res.end(JSON.stringify(data));
}
function fail(res, status, message) { send(res, status, { error: message }); }
function readBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", chunk => { data += chunk; if (data.length > limit) { reject(new Error("Corpo muito grande")); req.destroy(); } });
    req.on("end", () => { try { resolve(data ? JSON.parse(data) : {}); } catch { reject(new Error("JSON inválido")); } });
    req.on("error", reject);
  });
}
function slugify(s) {
  return String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48);
}
async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS cdg_galleries (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(), slug TEXT UNIQUE NOT NULL, title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '', password_hash TEXT NOT NULL, active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS cdg_photos (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(), gallery_id UUID NOT NULL REFERENCES cdg_galleries(id) ON DELETE CASCADE,
      object_key TEXT NOT NULL UNIQUE, preview_key TEXT, filename TEXT NOT NULL, content_type TEXT NOT NULL, size_bytes BIGINT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS cdg_selections (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(), gallery_id UUID NOT NULL REFERENCES cdg_galleries(id) ON DELETE CASCADE,
      customer_name TEXT NOT NULL, whatsapp TEXT NOT NULL, photo_ids UUID[] NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS cdg_sessions (
      token_hash TEXT PRIMARY KEY, role TEXT NOT NULL CHECK (role IN ('admin','client')),
      gallery_id UUID REFERENCES cdg_galleries(id) ON DELETE CASCADE, expires_at TIMESTAMPTZ NOT NULL
    );
    CREATE INDEX IF NOT EXISTS cdg_photos_gallery_idx ON cdg_photos(gallery_id);
    CREATE INDEX IF NOT EXISTS cdg_selections_gallery_idx ON cdg_selections(gallery_id);
  `);
  await pool.query("ALTER TABLE cdg_photos ADD COLUMN IF NOT EXISTS preview_key TEXT");
  await pool.query("DELETE FROM cdg_sessions WHERE expires_at < NOW()");
  await s3.send(new PutBucketCorsCommand({Bucket:bucket,CORSConfiguration:{CORSRules:[{AllowedOrigins:[process.env.PUBLIC_URL || "https://cdg-site-production.up.railway.app"],AllowedMethods:["GET","PUT","HEAD"],AllowedHeaders:["*"],ExposeHeaders:["ETag"],MaxAgeSeconds:3600}]}}));
}
async function createSession(role, galleryId = null) {
  const token = crypto.randomBytes(32).toString("base64url");
  await pool.query("INSERT INTO cdg_sessions(token_hash, role, gallery_id, expires_at) VALUES($1,$2,$3,NOW()+INTERVAL '12 hours')", [tokenHash(token), role, galleryId]);
  return token;
}
async function getSession(req) {
  const match = (req.headers.cookie || "").match(/(?:^|;\s*)cdg_session=([A-Za-z0-9_-]+)/);
  if (!match) return null;
  const { rows } = await pool.query("SELECT role, gallery_id FROM cdg_sessions WHERE token_hash=$1 AND expires_at>NOW()", [tokenHash(match[1])]);
  return rows[0] || null;
}
async function requireRole(req, res, role) {
  const session = await getSession(req);
  if (!session || session.role !== role) { fail(res, 401, "Sessão expirada. Entre novamente."); return null; }
  return session;
}
async function api(req, res, url) {
  const p = url.pathname;
  if (req.method === "POST" && p === "/api/admin/login") {
    const ip = req.headers["x-forwarded-for"]?.split(",")[0] || req.socket.remoteAddress || "unknown";
    const attempt = loginAttempts.get(ip) || { count:0, until:0 };
    if (attempt.until > Date.now() && attempt.count >= 8) return fail(res, 429, "Muitas tentativas. Aguarde 15 minutos.");
    const body = await readBody(req);
    const ok = ADMIN_EMAIL && ADMIN_HASH && String(body.email || "").toLowerCase() === ADMIN_EMAIL && verifyPassword(String(body.password || ""), ADMIN_HASH);
    if (!ok) {
      attempt.count++; if (attempt.count >= 8) attempt.until = Date.now() + 15 * 60 * 1000;
      loginAttempts.set(ip, attempt);
      return fail(res, 401, "E-mail ou senha incorretos.");
    }
    loginAttempts.delete(ip);
    const token = await createSession("admin"); cookie(res, token, 43200);
    return send(res, 200, { ok:true });
  }
  if (req.method === "POST" && p === "/api/gallery/login") {
    const body = await readBody(req);
    const { rows } = await pool.query("SELECT id,password_hash FROM cdg_galleries WHERE slug=$1 AND active=TRUE", [String(body.slug || "")]);
    if (!rows[0] || !verifyPassword(String(body.password || ""), rows[0].password_hash)) return fail(res, 401, "Senha incorreta ou galeria indisponível.");
    const token = await createSession("client", rows[0].id); cookie(res, token, 43200);
    return send(res, 200, { ok:true });
  }
  if (req.method === "POST" && p === "/api/logout") {
    const match = (req.headers.cookie || "").match(/(?:^|;\s*)cdg_session=([A-Za-z0-9_-]+)/);
    if (match) await pool.query("DELETE FROM cdg_sessions WHERE token_hash=$1", [tokenHash(match[1])]);
    clearCookie(res); return send(res, 200, { ok:true });
  }
  if (req.method === "GET" && p === "/api/admin/me") {
    const session = await requireRole(req,res,"admin"); if (!session) return;
    return send(res,200,{email:ADMIN_EMAIL});
  }
  if (req.method === "GET" && p === "/api/admin/galleries") {
    if (!await requireRole(req,res,"admin")) return;
    const { rows } = await pool.query(`SELECT g.id,g.slug,g.title,g.description,g.active,g.created_at,
      (SELECT COUNT(*) FROM cdg_photos p WHERE p.gallery_id=g.id)::int AS photo_count,
      (SELECT COUNT(*) FROM cdg_selections s WHERE s.gallery_id=g.id)::int AS selection_count
      FROM cdg_galleries g ORDER BY g.created_at DESC`);
    return send(res,200,{galleries:rows});
  }
  if (req.method === "POST" && p === "/api/admin/galleries") {
    if (!await requireRole(req,res,"admin")) return;
    const body = await readBody(req);
    const title = String(body.title || "").trim().slice(0,100);
    const password = String(body.password || "");
    if (title.length < 3 || password.length < 10) return fail(res,400,"Informe um nome de evento e uma senha com pelo menos 10 caracteres.");
    const base = slugify(title) || "galeria";
    const slug = base + "-" + crypto.randomBytes(3).toString("hex");
    const { rows } = await pool.query("INSERT INTO cdg_galleries(slug,title,description,password_hash) VALUES($1,$2,$3,$4) RETURNING id,slug,title,description,active,created_at", [slug,title,String(body.description||"").trim().slice(0,400),hashPassword(password)]);
    return send(res,201,{gallery:rows[0]});
  }
  const photoUpload = p.match(/^\/api\/admin\/galleries\/([0-9a-f-]+)\/upload-url$/);
  if (req.method === "POST" && photoUpload) {
    if (!await requireRole(req,res,"admin")) return;
    const body = await readBody(req);
    const contentType = String(body.contentType || "");
    const allowed = ["image/jpeg","image/png","image/webp"];
    const size = Number(body.size || 0);
    if (!allowed.includes(contentType) || !Number.isFinite(size) || size < 1 || size > 25*1024*1024) return fail(res,400,"Envie JPG, PNG ou WEBP de até 25 MB.");
    const { rows } = await pool.query("SELECT id,slug FROM cdg_galleries WHERE id=$1 AND active=TRUE",[photoUpload[1]]);
    if (!rows[0]) return fail(res,404,"Evento não encontrado.");
    const ext = contentType === "image/jpeg" ? "jpg" : contentType.split("/")[1];
    const key = "galleries/" + rows[0].slug + "/" + crypto.randomUUID() + "." + ext;
    const command = new PutObjectCommand({Bucket:bucket,Key:key,ContentType:contentType});
    const uploadUrl = await getSignedUrl(s3,command,{expiresIn:600});
    return send(res,200,{uploadUrl,key});
  }
  const photoSave = p.match(/^\/api\/admin\/galleries\/([0-9a-f-]+)\/photos$/);
  if (req.method === "POST" && photoSave) {
    if (!await requireRole(req,res,"admin")) return;
    const body = await readBody(req);
    const key = String(body.key || "");
    if (!key.startsWith("galleries/") || key.includes("..")) return fail(res,400,"Arquivo inválido.");
    const { rows } = await pool.query("SELECT id,slug FROM cdg_galleries WHERE id=$1",[photoSave[1]]);
    if (!rows[0] || !key.startsWith("galleries/"+rows[0].slug+"/")) return fail(res,404,"Evento não encontrado.");
    await s3.send(new HeadObjectCommand({Bucket:bucket,Key:key}));
    const original = await s3.send(new GetObjectCommand({Bucket:bucket,Key:key}));
    const input = Buffer.from(await original.Body.transformToByteArray());
    const resizedBuffer = await sharp(input).rotate().resize({width:1600,withoutEnlargement:true}).jpeg({quality:84}).toBuffer();
    const previewMeta = await sharp(resizedBuffer).metadata();
    const width = previewMeta.width || 1600;
    const height = previewMeta.height || 1200;
    const watermark = Buffer.from('<svg width="'+width+'" height="'+height+'" xmlns="http://www.w3.org/2000/svg"><g transform="translate('+width/2+' '+height/2+') rotate(-24)"><text text-anchor="middle" font-family="Arial,sans-serif" font-size="'+Math.max(24,Math.round(width/22))+'" font-weight="700" letter-spacing="5" fill="#ffffff" fill-opacity=".28" stroke="#111111" stroke-opacity=".12" stroke-width="1">CDG PRODUÇÕES</text></g></svg>');
    const previewBuffer = await sharp(resizedBuffer).composite([{input:watermark,blend:"over"}]).jpeg({quality:82,mozjpeg:true}).toBuffer();
    const previewKey = "previews/" + key.replace(/^galleries\//,"").replace(/\.[^.]+$/,"") + ".jpg";
    await s3.send(new PutObjectCommand({Bucket:bucket,Key:previewKey,Body:previewBuffer,ContentType:"image/jpeg"}));
    const saved = await pool.query("INSERT INTO cdg_photos(gallery_id,object_key,preview_key,filename,content_type,size_bytes) VALUES($1,$2,$3,$4,$5,$6) RETURNING id", [photoSave[1],key,previewKey,String(body.filename||"foto").slice(0,200),String(body.contentType||"image/jpeg"),Number(body.size||0)]);
    return send(res,201,{photoId:saved.rows[0].id});
  }
  const selections = p.match(/^\/api\/admin\/galleries\/([0-9a-f-]+)\/selections$/);
  if (req.method === "GET" && selections) {
    if (!await requireRole(req,res,"admin")) return;
    const { rows } = await pool.query(`SELECT s.id,s.customer_name,s.whatsapp,s.photo_ids,s.created_at,
      COALESCE(json_agg(json_build_object('id',p.id,'filename',p.filename)) FILTER (WHERE p.id IS NOT NULL),'[]') AS photos
      FROM cdg_selections s LEFT JOIN LATERAL unnest(s.photo_ids) chosen(photo_id) ON TRUE
      LEFT JOIN cdg_photos p ON p.id=chosen.photo_id
      WHERE s.gallery_id=$1 GROUP BY s.id ORDER BY s.created_at DESC`,[selections[1]]);
    return send(res,200,{selections:rows});
  }
  if (req.method === "GET" && p.startsWith("/api/gallery/")) {
    const slug = p.split("/")[3];
    const session = await requireRole(req,res,"client"); if (!session) return;
    const { rows } = await pool.query("SELECT id,title,description FROM cdg_galleries WHERE slug=$1 AND id=$2 AND active=TRUE",[slug,session.gallery_id]);
    if (!rows[0]) return fail(res,403,"Acesso não autorizado.");
    const photos = await pool.query("SELECT id,filename,COALESCE(preview_key,object_key) AS display_key FROM cdg_photos WHERE gallery_id=$1 ORDER BY created_at",[session.gallery_id]);
    const items = await Promise.all(photos.rows.map(async photo => ({
      id:photo.id, filename:photo.filename,
      url:await getSignedUrl(s3,new GetObjectCommand({Bucket:bucket,Key:photo.display_key}),{expiresIn:1800})
    })));
    return send(res,200,{gallery:rows[0],photos:items});
  }
  if (req.method === "POST" && p.startsWith("/api/gallery/") && p.endsWith("/selection")) {
    const slug = p.split("/")[3];
    const session = await requireRole(req,res,"client"); if (!session) return;
    const body = await readBody(req);
    const name = String(body.name||"").trim().slice(0,100), whatsapp = String(body.whatsapp||"").trim().slice(0,30);
    const ids = Array.isArray(body.photoIds) ? [...new Set(body.photoIds)].slice(0,500) : [];
    if (name.length < 2 || whatsapp.length < 8 || ids.length < 1) return fail(res,400,"Informe seu nome, WhatsApp e selecione pelo menos uma foto.");
    const gallery = await pool.query("SELECT id FROM cdg_galleries WHERE slug=$1 AND id=$2 AND active=TRUE",[slug,session.gallery_id]);
    if (!gallery.rows[0]) return fail(res,403,"Acesso não autorizado.");
    const valid = await pool.query("SELECT id FROM cdg_photos WHERE gallery_id=$1 AND id=ANY($2::uuid[])",[session.gallery_id,ids]);
    if (valid.rowCount !== ids.length) return fail(res,400,"Uma ou mais fotos não pertencem a esta galeria.");
    const saved = await pool.query("INSERT INTO cdg_selections(gallery_id,customer_name,whatsapp,photo_ids) VALUES($1,$2,$3,$4) RETURNING id",[session.gallery_id,name,whatsapp,ids]);
    return send(res,201,{ok:true,selectionId:saved.rows[0].id});
  }
  return fail(res,404,"Rota não encontrada.");
}
function staticFile(req,res,url) {
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); } catch { res.writeHead(400); return res.end("Requisição inválida"); }
  if (pathname === "/admin") pathname = "/admin.html";
  if (pathname.startsWith("/galeria/")) pathname = "/gallery.html";
  const requested = pathname === "/" ? "/index.html" : pathname;
  const filePath = path.resolve(root, "." + requested);
  if (!filePath.startsWith(root + path.sep)) { res.writeHead(403); return res.end("Forbidden"); }
  fs.readFile(filePath,(error,data)=>{
    if(error){res.writeHead(404,{"Content-Type":"text/plain; charset=utf-8"});return res.end("Página não encontrada");}
    res.writeHead(200,{"Content-Type":types[path.extname(filePath)]||"application/octet-stream","Cache-Control":path.extname(filePath)===".html"?"no-store":"public, max-age=300","X-Content-Type-Options":"nosniff"});
    res.end(data);
  });
}
const server = http.createServer(async (req,res)=>{
  const url = new URL(req.url,"http://localhost");
  if (url.pathname.startsWith("/api/")) {
    try { await api(req,res,url); } catch(error) { console.error("API error:",error.message); if(!res.headersSent) fail(res,500,"Não foi possível concluir a operação."); }
    return;
  }
  staticFile(req,res,url);
});
initDb().then(()=>server.listen(port,"0.0.0.0",()=>console.log("CDG Produções pronta na porta "+port))).catch(error=>{console.error("Falha ao preparar banco:",error);process.exit(1);});
