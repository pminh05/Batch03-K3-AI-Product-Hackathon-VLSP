const path = require("node:path");
const { preferIpv4ForSupabasePooler } = require("./supabase-dns");

preferIpv4ForSupabasePooler();

const { Pool } = require("pg");
require("dotenv").config({ path: path.join(__dirname, ".env") });

async function reindex() {
  if (!process.env.DATABASE_URL) {
    throw new Error("Thiếu DATABASE_URL trong codebase/.env");
  }

  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DB_SSL === "false" ? false : { rejectUnauthorized: false },
    connectionTimeoutMillis: 15_000
  });
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query(
      `with latest_approved as (
         select distinct on (document_id)
           id,
           document_id
         from public.content_drafts
         where status = 'approved'
         order by document_id, reviewed_at desc nulls last, version desc
       )
       delete from public.knowledge_chunks kc
       using latest_approved la
       where kc.document_id = la.document_id
         and exists (
           select 1
           from public.raw_document_chunks rdc
           where rdc.document_id = la.document_id
         )`
    );

    const result = await client.query(
      `with latest_approved as (
         select distinct on (document_id)
           id,
           document_id,
           title,
           confidence,
           reviewed_by
         from public.content_drafts
         where status = 'approved'
         order by document_id, reviewed_at desc nulls last, version desc
       ),
       ordered_chunks as (
         select
           la.*,
           rdc.page_number,
           rdc.chunk_index as original_chunk_index,
           rdc.markdown,
           rdc.parser_name,
           row_number() over (
             partition by la.id
             order by rdc.page_number, rdc.chunk_index
           ) - 1 as knowledge_chunk_index
         from latest_approved la
         join public.raw_document_chunks rdc
           on rdc.document_id = la.document_id
       )
       insert into public.knowledge_chunks
         (document_id, draft_id, chunk_index, title, content, citation, approved_by)
       select
         document_id,
         id,
         knowledge_chunk_index,
         title,
         markdown,
         jsonb_build_object(
           'items', jsonb_build_array(page_number),
           'pageStart', page_number,
           'pageEnd', page_number,
           'originalChunkIndex', original_chunk_index,
           'parser', parser_name,
           'confidence', confidence
         ),
         reviewed_by
       from ordered_chunks
       on conflict (draft_id, chunk_index)
       do update set
         title = excluded.title,
         content = excluded.content,
         citation = excluded.citation,
         approved_by = excluded.approved_by
       returning id`
    );
    await client.query("commit");
    console.log(`Knowledge reindex completed: ${result.rowCount} full-content chunks.`);
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

reindex().catch((error) => {
  console.error("Knowledge reindex failed:", error.message);
  process.exit(1);
});
