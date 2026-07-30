const fs = require("node:fs");
const path = require("node:path");
const { preferIpv4ForSupabasePooler } = require("./supabase-dns");

preferIpv4ForSupabasePooler();

const { Pool } = require("pg");
require("dotenv").config({ path: path.join(__dirname, ".env") });

const retryableCodes = new Set([
  "ENOTFOUND",
  "EAI_AGAIN",
  "ETIMEDOUT",
  "ECONNRESET",
  "ECONNREFUSED"
]);

const wait = (milliseconds) =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

function isRetryableConnectionError(error) {
  return (
    retryableCodes.has(error.code) ||
    /timeout|connection terminated|network/i.test(error.message || "")
  );
}

async function migrate() {
  if (!process.env.DATABASE_URL) {
    throw new Error("Thiếu DATABASE_URL trong codebase/.env");
  }
  const sql = fs.readFileSync(path.join(__dirname, "db", "schema.sql"), "utf8");
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    const pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.DB_SSL === "false" ? false : { rejectUnauthorized: false },
      connectionTimeoutMillis: 15_000
    });
    try {
      await pool.query(sql);
      console.log("Database migration completed.");
      return;
    } catch (error) {
      if (!isRetryableConnectionError(error) || attempt === 4) throw error;
      console.warn(
        `Kết nối Supabase thất bại (${error.code || error.message}), thử lại ${attempt}/4...`
      );
      await wait(attempt * 1_000);
    } finally {
      await pool.end();
    }
  }
}

migrate().catch((error) => {
  console.error("Database migration failed:", error.message);
  if (
    error.code === "ENOTFOUND" ||
    /timeout|connection terminated/i.test(error.message || "")
  ) {
    console.error(
      [
        "Không thể kết nối DNS/TCP tới Supabase Pooler.",
        "Hãy chạy ipconfig /flushdns, đổi DNS mạng sang 1.1.1.1 hoặc 8.8.8.8,",
        "tắt VPN/proxy nếu có, rồi chạy lại npm run db:migrate."
      ].join("\n")
    );
  }
  process.exit(1);
});
