const path = require("node:path");
const { createClient } = require("@supabase/supabase-js");
const { Pool } = require("pg");
const { preferIpv4ForSupabasePooler } = require("./supabase-dns");

preferIpv4ForSupabasePooler();
require("dotenv").config({ path: path.join(__dirname, ".env") });

function inferSupabaseUrl(connectionString) {
  try {
    const parsed = new URL(connectionString);
    const directHostMatch = parsed.hostname.match(
      /^db\.([a-z0-9]+)\.supabase\.co$/i
    );
    const poolerUserMatch = decodeURIComponent(parsed.username).match(
      /^postgres\.([a-z0-9]+)$/i
    );
    const projectRef = directHostMatch?.[1] || poolerUserMatch?.[1];
    return projectRef ? `https://${projectRef}.supabase.co` : null;
  } catch {
    return null;
  }
}

function normalizeFileName(value) {
  return path.posix
    .basename(String(value || "").replaceAll("\\", "/"))
    .normalize("NFC")
    .toLocaleLowerCase("vi");
}

async function listStorageFiles(storage, bucket, prefix = "", depth = 0) {
  if (depth > 8) {
    throw new Error("Cấu trúc thư mục Storage sâu quá 8 cấp.");
  }

  const files = [];
  const pageSize = 1000;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await storage
      .from(bucket)
      .list(prefix, {
        limit: pageSize,
        offset,
        sortBy: { column: "name", order: "asc" }
      });
    if (error) throw error;

    for (const item of data || []) {
      const itemPath = prefix ? `${prefix}/${item.name}` : item.name;
      if (item.id || item.metadata) {
        if (/\.pdf$/i.test(item.name)) files.push(itemPath);
      } else {
        files.push(
          ...(await listStorageFiles(storage, bucket, itemPath, depth + 1))
        );
      }
    }

    if (!data || data.length < pageSize) break;
  }
  return files;
}

async function syncStorage() {
  const databaseUrl = process.env.DATABASE_URL;
  const supabaseUrl =
    String(process.env.SUPABASE_URL || "").replace(/\/+$/, "") ||
    inferSupabaseUrl(databaseUrl);
  const secretKey =
    process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  const bucket = process.env.SUPABASE_STORAGE_BUCKET || "lecture-pdfs";

  if (!databaseUrl || !supabaseUrl || !secretKey) {
    throw new Error(
      "Thiếu DATABASE_URL, SUPABASE_URL hoặc SUPABASE_SECRET_KEY trong .env."
    );
  }

  const storage = createClient(supabaseUrl, secretKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false
    }
  }).storage;
  const pool = new Pool({
    connectionString: databaseUrl,
    ssl: process.env.DB_SSL === "false" ? false : { rejectUnauthorized: false },
    max: 1,
    connectionTimeoutMillis: 15_000
  });

  try {
    const [storagePaths, documentResult] = await Promise.all([
      listStorageFiles(storage, bucket),
      pool.query(
        `select id, file_name, storage_path, original_file_available
         from public.documents
         where status = 'published'
         order by file_name`
      )
    ]);

    const pathsByName = new Map();
    for (const storagePath of storagePaths) {
      const normalizedName = normalizeFileName(storagePath);
      const matches = pathsByName.get(normalizedName) || [];
      matches.push(storagePath);
      pathsByName.set(normalizedName, matches);
    }

    let linked = 0;
    let unchanged = 0;
    const skipped = [];
    for (const document of documentResult.rows) {
      const matches = pathsByName.get(normalizeFileName(document.file_name)) || [];
      if (matches.length !== 1) {
        skipped.push({
          fileName: document.file_name,
          reason: matches.length
            ? `có ${matches.length} file cùng tên trong bucket`
            : "không tìm thấy file cùng tên"
        });
        continue;
      }

      const storagePath = matches[0];
      if (
        document.original_file_available &&
        document.storage_path === storagePath
      ) {
        unchanged += 1;
        continue;
      }

      await pool.query(
        `update public.documents
         set storage_bucket = $2,
             storage_path = $3,
             original_file_available = true
         where id = $1`,
        [document.id, bucket, storagePath]
      );
      linked += 1;
      console.log(`Linked: ${document.file_name} -> ${storagePath}`);
    }

    console.log(
      `Storage sync completed. Linked: ${linked}, unchanged: ${unchanged}, ` +
      `skipped: ${skipped.length}.`
    );
    for (const item of skipped) {
      console.warn(`Skipped: ${item.fileName} (${item.reason})`);
    }
  } finally {
    await pool.end();
  }
}

syncStorage().catch((error) => {
  console.error("Storage sync failed:", error.message);
  process.exit(1);
});
