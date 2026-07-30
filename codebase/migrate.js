const fs = require("node:fs");
const path = require("node:path");
const { Pool } = require("pg");
require("dotenv").config({ path: path.join(__dirname, ".env") });

async function migrate() {
  if (!process.env.DATABASE_URL) {
    throw new Error("Thiếu DATABASE_URL trong codebase/.env");
  }
  const sql = fs.readFileSync(path.join(__dirname, "db", "schema.sql"), "utf8");
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DB_SSL === "false" ? false : { rejectUnauthorized: false }
  });
  try {
    await pool.query(sql);
    console.log("Database migration completed.");
  } finally {
    await pool.end();
  }
}

migrate().catch((error) => {
  console.error("Database migration failed:", error.message);
  process.exit(1);
});
