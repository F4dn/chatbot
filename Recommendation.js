// Recommendation.js (Postgres version)

import dotenv from "dotenv";
import pkg from "pg";

dotenv.config();

const { Pool } = pkg;

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  host: process.env.DB_HOST,
  // FIX: don't assign to process.env here
  port: Number(process.env.DB_PORT) || 10087 || 5432,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
});

function normalizeKeywordIds(keywordIds = []) {
  const result = [];

  for (const raw of keywordIds) {
    let v = raw;

    if (v && typeof v === "object") {
      if (typeof v.id !== "undefined") {
        v = v.id;
      } else if (typeof v.keywordId !== "undefined") {
        v = v.keywordId;
      }
    }

    if (v == null) continue;

    const str = String(v).trim();
    if (str.length > 0) {
      result.push(str);
    }
  }

  return result;
}

/**
 * Recommend content based on matching keyword IDs using Postgres.
 * @param {Array<any>} keywordIds - Array of keyword ids (strings, numbers, or objects with id/keywordId).
 * @param {Number} limit - Number of recommendations to return.
 * @returns {Promise<Array>} - Array of recommended content rows.
 */
export default async function recommendContentByKeywords(
  keywordIds,
  limit = 3
) {
  try {
    const normalizedIds = normalizeKeywordIds(keywordIds);

    if (!Array.isArray(normalizedIds) || normalizedIds.length === 0) {
      return [];
    }

    const { rows } = await pool.query(
      `
      SELECT DISTINCT
        c.id,
        c.title,
        c.content_type,
        c.link_url,
        c.file_url,
        c.thumbnail_url,
        c.intro
      FROM contents c
      JOIN content_keywords ck
        ON ck.content_id = c.id
      WHERE ck.keywordId = ANY($1::text[])
      ORDER BY c.id DESC
      LIMIT $2;
      `,
      [normalizedIds, limit]
    );

    return rows;
  } catch (err) {
    console.error("Error in recommendContentByKeywords:", err);
    return [];
  }
}
