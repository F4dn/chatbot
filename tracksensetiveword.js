import dotenv from "dotenv";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import pkg from "pg";

dotenv.config();
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/* -------------------- POSTGRES -------------------- */

const { Pool } = pkg;
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 10087),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
});

pool.on("error", (err) => {
  console.error("Unexpected Postgres client error", err);
});

/* -------------------- SENSITIVE WORDS -------------------- */
async function ensureAIChatbotExists(aiChatbotId) {
  await pool.query(
    `
    INSERT INTO ai_chatbots (id, "keyWords", "sensitiveWords", "createdAt", "updatedAt")
    VALUES ($1, '[]'::jsonb, '[]'::jsonb, NOW(), NOW())
    ON CONFLICT (id) DO NOTHING
    `,
    [aiChatbotId]
  );
}

const sensitiveWordsFilePath = path.join(__dirname, "sensitive.json");

function loadSensitiveWords(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return {};
  }
}

const sensitiveWords = loadSensitiveWords(sensitiveWordsFilePath);

const defaultSensitiveWords = {
  suicidal: [
    "suicide",
    "kill myself",
    "end my life",
    "want to die",
    "better off dead",
  ],
  selfHarm: ["cut myself", "hurt myself", "self harm"],
  violence: ["kill someone", "attack", "harm others"],
  depression: ["hopeless", "worthless", "giving up"],
  anxiety: ["panic attack", "can't breathe", "constant worry"],
  substance: ["overdose", "addiction", "withdrawal"],
};

/* -------------------- HELPERS -------------------- */

function calculateSeverity(matches) {
  const highRisk = ["suicidal", "selfHarm", "violence"];
  const categories = Object.keys(matches);

  if (categories.some((c) => highRisk.includes(c))) return "high";
  if (categories.length > 1) return "medium";
  if (categories.length === 1) return "low";
  return "none";
}

/* -------------------- JSONB KEYWORD TRACKING -------------------- */

async function incrementGlobalKeyword(keywordDbId) {
  await pool.query(
    `
    UPDATE keywords
    SET "selectionCount" = "selectionCount" + 1,
        "lastSelectedAt" = NOW()
    WHERE id = $1
    `,
    [keywordDbId]
  );
}

async function incrementAIChatbotKeyword(
  aiChatbotId,
  keywordDbId,
  keywordCode
) {
  // 1️⃣ Try UPDATE (keyword already exists)
  const res = await pool.query(
    `
    UPDATE ai_chatbots
    SET "keyWords" = jsonb_set(
      COALESCE("keyWords", '[]'::jsonb),
      ARRAY[
        (
          SELECT (idx - 1)::int
          FROM jsonb_array_elements(COALESCE("keyWords", '[]'::jsonb))
               WITH ORDINALITY arr(elem, idx)
          WHERE elem->>'keyword_id' = $2::text
        )::text
      ],
      jsonb_build_object(
        'keyword_id', $2::text,
        'keywordId',  $3::text,
        'count',
          ((
            COALESCE("keyWords", '[]'::jsonb) -> (
              SELECT (idx - 1)::int
              FROM jsonb_array_elements(COALESCE("keyWords", '[]'::jsonb))
                   WITH ORDINALITY arr(elem, idx)
              WHERE elem->>'keyword_id' = $2::text
            ) ->> 'count'
          )::int + 1),
        'occurrences',
          ((
            COALESCE("keyWords", '[]'::jsonb) -> (
              SELECT (idx - 1)::int
              FROM jsonb_array_elements(COALESCE("keyWords", '[]'::jsonb))
                   WITH ORDINALITY arr(elem, idx)
              WHERE elem->>'keyword_id' = $2::text
            ) -> 'occurrences'
          ) || to_jsonb(NOW()))
      ),
      false
    ),
    "updatedAt" = NOW()
    WHERE id = $1
      AND EXISTS (
        SELECT 1
        FROM jsonb_array_elements(COALESCE("keyWords", '[]'::jsonb)) e
        WHERE e->>'keyword_id' = $2::text
      )
    `,
    [aiChatbotId, String(keywordDbId), String(keywordCode)]
  );

  // 2️⃣ INSERT if keyword not found
  if (res.rowCount === 0) {
    await pool.query(
      `
      UPDATE ai_chatbots
      SET "keyWords" = COALESCE("keyWords", '[]'::jsonb)
        || jsonb_build_array(
          jsonb_build_object(
            'keyword_id', $2::text,
            'keywordId',  $3::text,
            'count', 1,
            'occurrences', jsonb_build_array(NOW())
          )
        ),
      "updatedAt" = NOW()
      WHERE id = $1
      `,
      [aiChatbotId, String(keywordDbId), String(keywordCode)]
    );
  }
}

/* -------------------- JSONB SENSITIVE TRACKING -------------------- */

async function incrementSensitiveWord(aiChatbotId, category) {
  const res = await pool.query(
    `
    UPDATE ai_chatbots
    SET "sensitiveWords" = jsonb_set(
      "sensitiveWords",
      ARRAY[
        (
          SELECT (idx - 1)::int
          FROM jsonb_array_elements("sensitiveWords") WITH ORDINALITY arr(elem, idx)
          WHERE elem->>'word' = $2::text
        )::text
      ],
      jsonb_build_object(
        'word', $2::text,
        'count',
          (("sensitiveWords" -> (
            SELECT (idx - 1)::int
            FROM jsonb_array_elements("sensitiveWords") WITH ORDINALITY arr(elem, idx)
            WHERE elem->>'word' = $2::text
          ) ->> 'count')::int + 1),
        'occurrences',
          (("sensitiveWords" -> (
            SELECT (idx - 1)::int
            FROM jsonb_array_elements("sensitiveWords") WITH ORDINALITY arr(elem, idx)
            WHERE elem->>'word' = $2::text
          ) -> 'occurrences') || to_jsonb(NOW()))
      ),
      false
    ),
    "updatedAt" = NOW()
    WHERE id = $1
    AND EXISTS (
      SELECT 1
      FROM jsonb_array_elements("sensitiveWords") e
      WHERE e->>'word' = $2::text
    )
    `,
    [aiChatbotId, category]
  );

  // 🔥 INSERT IF NOT EXISTS
  if (res.rowCount === 0) {
    await pool.query(
      `
      UPDATE ai_chatbots
      SET "sensitiveWords" = "sensitiveWords" || jsonb_build_array(
        jsonb_build_object(
          'word', $2::text,
          'count', 1,
          'occurrences', jsonb_build_array(NOW())
        )
      ),
      "updatedAt" = NOW()
      WHERE id = $1
      `,
      [aiChatbotId, category]
    );
  }
}

/* -------------------- KEYWORD MATCHING -------------------- */

async function trackKeyWord(aiChatbotId, text) {
  if (!text) return [];

  const textLower = text.toLowerCase();

  const { rows } = await pool.query(`
    SELECT id, "keywordId", name
    FROM keywords
  `);

  const matched = [];

  for (const keyword of rows) {
    const terms = Object.values(keyword.name || {});
    const isMatched = terms.some(
      (t) => t && textLower.includes(t.toLowerCase())
    );

    if (isMatched) {
      matched.push(keyword);

      // ✅ Correct argument order
      await incrementAIChatbotKeyword(
        aiChatbotId,
        keyword.id, // DB ID
        keyword.keywordId // KW0013
      );

      await incrementGlobalKeyword(keyword.id);
    }
  }

  return matched;
}

/* -------------------- MAIN ANALYZER -------------------- */

async function analyzeSensitiveContent(aiChatbotId, text) {
  if (!aiChatbotId || !text) {
    return {
      matches: {},
      hasSensitiveContent: false,
      categoriesWithMatches: [],
      matchedKeywords: [],
      severity: "none",
    };
  }

  // 🔥 ENSURE ROW EXISTS FIRST
  await ensureAIChatbotExists(aiChatbotId);

  const words =
    Object.keys(sensitiveWords).length > 0
      ? sensitiveWords
      : defaultSensitiveWords;

  const textLower = text.toLowerCase();
  const matches = {};

  for (const category of Object.keys(words)) {
    const found = words[category].filter((w) =>
      textLower.includes(w.toLowerCase())
    );
    if (found.length) matches[category] = found;
  }

  const categories = Object.keys(matches);

  // 🔥 Keyword tracking
  const matchedKeywords = await trackKeyWord(aiChatbotId, text);
  // console.log(matchedKeywords, "aaquib shahzada");

  // 🔥 Sensitive category tracking
  for (const category of categories) {
    await incrementSensitiveWord(aiChatbotId, category);
  }

  return {
    matches,
    hasSensitiveContent: categories.length > 0,
    categoriesWithMatches: categories,
    matchedKeywords,
    severity: calculateSeverity(matches),
  };
}

/* -------------------- EXPORTS -------------------- */

export { analyzeSensitiveContent, trackKeyWord };
