import express from "express";
import dotenv from "dotenv";
import fs from "fs";
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { OpenAIEmbeddings } from "@langchain/openai";
import { ChatOpenAI } from "@langchain/openai";
import { HumanMessage, AIMessage } from "@langchain/core/messages";
import {
  RunnableSequence,
  RunnablePassthrough,
} from "@langchain/core/runnables";
import {
  ChatPromptTemplate,
  HumanMessagePromptTemplate,
} from "@langchain/core/prompts";
import { SystemMessage } from "@langchain/core/messages";
import { ChromaClient } from "chromadb";
import pkg from "pg";
import cors from "cors";
import moment from "moment";
import cookieParser from "cookie-parser";
import { randomUUID } from "crypto";
import { analyzeSensitiveContent, trackKeyWord } from "./tracksensetiveword.js";
import recommendContentByKeywords from "./Recommendation.js";
import { translateWithAWS } from "./TranslateAWS.js";
import texttospeech from "./texttospeech.js";

dotenv.config();

console.log(process.env.CHROMA_HOST);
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
  process.exit(1);
});

const OPENAI_MODEL = "gpt-4o";
const EMBEDDING_MODEL = "text-embedding-3-small";
const PORT = process.env.PORT_TO_USE || 5001;
const COLLECTION_NAME = "mental_health_docs";

function isValidUserId(id) {
  return typeof id === "string" && id.trim().length > 0;
}

const app = express();

const corsOptions = {
  origin: "*",
  methods: "GET,HEAD,PUT,PATCH,POST,DELETE",
  optionsSuccessStatus: 204,
};

app.use(cors(corsOptions));
app.options("*", cors(corsOptions));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
if (!OPENAI_API_KEY) {
  console.error("OPENAI_API_KEY not found in environment variables.");
  process.exit(1);
}

const embeddings = new OpenAIEmbeddings({
  modelName: EMBEDDING_MODEL,
  openAIApiKey: OPENAI_API_KEY,
});

const chatModel = new ChatOpenAI({
  modelName: OPENAI_MODEL,
  openAIApiKey: OPENAI_API_KEY,
  temperature: 0.1,
  maxTokens: 2048,
});

const chromaClient = new ChromaClient({
  path: process.env.CHROMA_URL || "http://localhost:8000",
});
let collection;

async function initializeChromaDB() {
  try {
    try {
      collection = await chromaClient.getCollection({ name: COLLECTION_NAME });
      console.log(`ChromaDB collection "${COLLECTION_NAME}" loaded.`);
    } catch (error) {
      collection = await chromaClient.createCollection({
        name: COLLECTION_NAME,
        metadata: { description: "Mental health knowledge base" },
      });
      console.log(`ChromaDB collection "${COLLECTION_NAME}" created.`);
    }
  } catch (error) {
    console.error("Error initializing ChromaDB:", error);
    throw error;
  }
}

async function loadAndStoreDocuments() {
  try {
    const filePath = "./newData.txt";
    if (!fs.existsSync(filePath)) {
      console.log("newData.txt not found, skipping loadAndStoreDocuments");
      return;
    }
    const rawText = fs.readFileSync(filePath, "utf-8");

    const splitter = new RecursiveCharacterTextSplitter({
      chunkSize: 1500,
      chunkOverlap: 100,
    });

    const textChunks = await splitter.splitText(rawText);

    const MAX_TOKEN_LENGTH_APPROX = 4000;
    const filteredChunks = textChunks.filter(
      (chunk) =>
        chunk.length < MAX_TOKEN_LENGTH_APPROX && chunk.trim().length > 0
    );

    console.log(`Processing ${filteredChunks.length} chunks...`);

    const existingCount = await collection.count();
    if (existingCount > 0) {
      console.log(
        `Collection already has ${existingCount} documents. Skipping embedding.`
      );
      return;
    }

    const BATCH_SIZE = 5;
    let totalProcessed = 0;
    let failedChunks = 0;

    for (let i = 0; i < filteredChunks.length; i += BATCH_SIZE) {
      const batch = filteredChunks.slice(i, i + BATCH_SIZE);

      try {
        let batchEmbeddings;
        let retries = 3;

        while (retries > 0) {
          try {
            batchEmbeddings = await embeddings.embedDocuments(batch);

            const validEmbeddings = batchEmbeddings.every(
              (emb) => Array.isArray(emb) && emb.length > 0
            );

            if (!validEmbeddings) {
              throw new Error("Received empty embeddings from API");
            }

            break;
          } catch (embError) {
            retries--;
            if (retries === 0) throw embError;

            console.log(
              `Embedding attempt failed, retrying... (${3 - retries}/3)`
            );
            await new Promise((resolve) => setTimeout(resolve, 2000));
          }
        }

        const ids = batch.map((_, idx) => `doc_${i + idx}`);
        const documents = batch;
        const metadatas = batch.map((chunk, idx) => ({
          chunkIndex: i + idx,
          length: chunk.length,
        }));

        await collection.add({
          ids,
          embeddings: batchEmbeddings,
          documents,
          metadatas,
        });

        totalProcessed += batch.length;
        console.log(
          `Embedded and stored ${totalProcessed}/${filteredChunks.length} chunks`
        );
      } catch (batchError) {
        console.error(
          `Failed to process batch starting at index ${i}:`,
          batchError.message
        );
        failedChunks += batch.length;

        for (let j = 0; j < batch.length; j++) {
          try {
            const singleChunk = batch[j];
            const singleEmbedding = await embeddings.embedQuery(singleChunk);

            if (
              !Array.isArray(singleEmbedding) ||
              singleEmbedding.length === 0
            ) {
              throw new Error("Empty embedding received");
            }

            await collection.add({
              ids: [`doc_${i + j}`],
              embeddings: [singleEmbedding],
              documents: [singleChunk],
              metadatas: [
                {
                  chunkIndex: i + j,
                  length: singleChunk.length,
                },
              ],
            });

            totalProcessed++;
            failedChunks--;
            console.log(`Individually processed chunk ${i + j}`);
          } catch (singleError) {
            console.error(
              `Failed to process chunk ${i + j}:`,
              singleError.message
            );
          }

          await new Promise((resolve) => setTimeout(resolve, 500));
        }
      }

      if (i + BATCH_SIZE < filteredChunks.length) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }

    console.log(`Successfully stored ${totalProcessed} documents in ChromaDB`);
    if (failedChunks > 0) {
      console.warn(`Failed to process ${failedChunks} chunks`);
    }
  } catch (error) {
    console.error("Error loading and storing documents:", error);
    throw error;
  }
}

async function retrieveRelevantDocs(query, k = 3) {
  try {
    const queryEmbedding = await embeddings.embedQuery(query);

    const results = await collection.query({
      queryEmbeddings: [queryEmbedding],
      nResults: k,
    });

    if (results.documents && results.documents[0]) {
      return results.documents[0];
    }

    return [];
  } catch (error) {
    console.error("Error retrieving documents:", error);
    return [];
  }
}

/**
 * Save chat to history (fixed)
 */
async function saveChatToHistory(
  userId,
  query,
  sessionId,
  response,
  recommendations = [],
  sessionType = "default"
) {
  if (!isValidUserId(userId) || !sessionId) {
    console.log("Invalid userId or missing sessionId");
    return null;
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const entry = {
      id: randomUUID(),
      timestamp: new Date().toISOString(),
      sessionId,
      query,
      response,
      recommendations,
      sessionType,
    };

    const chatHistoryJson = JSON.stringify([entry]);

    // 🔒 Lock existing chatbot row by userId
    const selectQuery = `
      SELECT id
      FROM ai_chatbots
      WHERE "userId" = $1
      FOR UPDATE
      LIMIT 1;
    `;
    const selRes = await client.query(selectQuery, [userId]);

    let aiChatbotId;

    if (selRes.rows.length > 0) {
      // Existing row
      aiChatbotId = selRes.rows[0].id;

      const updateQuery = `
        UPDATE ai_chatbots
        SET chat_history = COALESCE(chat_history, '[]'::jsonb) || $1::jsonb,
            "updatedAt" = NOW()
        WHERE id = $2
        RETURNING id;
      `;

      await client.query(updateQuery, [chatHistoryJson, aiChatbotId]);
    } else {
      // New row
      aiChatbotId = randomUUID();

      const insertQuery = `
        INSERT INTO ai_chatbots (
          id,
          "userId",
          chat_history,
          "sensitiveWords",
          "keyWords",
          "createdAt",
          "updatedAt"
        )
        VALUES ($1, $2, $3::jsonb, '[]'::jsonb, '[]'::jsonb, NOW(), NOW())
        RETURNING id;
      `;

      await client.query(insertQuery, [aiChatbotId, userId, chatHistoryJson]);
    }

    await client.query("COMMIT");

    // 🔥 IMPORTANT: pass aiChatbotId, NOT userId
    await analyzeSensitiveContent(aiChatbotId, query);

    return { id: aiChatbotId, userId };
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Error saving chat to history:", error);
    return null;
  } finally {
    client.release();
  }
}

/**
 * Get user chat history (fixed)
 */
async function getUserChatHistory(userId, sessionId) {
  if (!isValidUserId(userId) || !sessionId) {
    console.error("Invalid userId or missing sessionId");
    return null;
  }

  try {
    // Fetch ai_chatbots row by userId
    const queryText = `
      SELECT id, "userId", chat_history, "createdAt", "updatedAt"
      FROM ai_chatbots
      WHERE "userId" = $1
      LIMIT 1;
    `;
    const result = await pool.query(queryText, [userId]);

    if (result.rows.length === 0) {
      return null;
    }

    const row = result.rows[0];

    // chat_history stored as JSONB array of message objects
    const rawHistory = Array.isArray(row.chat_history) ? row.chat_history : [];

    // Filter messages for the requested sessionId
    const filtered = rawHistory
      .filter((m) => {
        // if sessionId not present in message, skip
        return m && m.sessionId === sessionId;
      })
      .sort((a, b) => {
        // sort by timestamp ascending (safely handle missing timestamps)
        const ta = a.timestamp ? new Date(a.timestamp).getTime() : 0;
        const tb = b.timestamp ? new Date(b.timestamp).getTime() : 0;
        return ta - tb;
      });

    const formattedMessages = filtered.map((msg) => ({
      timestamp: msg.timestamp,
      question: msg.query,
      answer: msg.response,
      recommendations: msg.recommendations || [],
    }));

    return {
      sessionId,
      sessionType: filtered.length > 0 ? filtered[0].sessionType ?? null : null,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      messages: formattedMessages,
    };
  } catch (error) {
    console.error("Error fetching session chat history:", error);
    return null;
  }
}
/**
 * Parse AI response helper (kept same as before)
 */
function parseResponse(raw) {
  const output = {
    answer:
      "I'm sorry, I couldn't generate a proper response right now. Please try again.",
    recommendations: [],
  };

  if (!raw) return output;

  try {
    let jsonString = raw.trim();

    if (jsonString.startsWith("```")) {
      jsonString = jsonString
        .replace(/^```(json)?\n?/, "")
        .replace(/```$/, "")
        .trim();
    }

    const parsed = JSON.parse(jsonString);

    if (parsed.answer) {
      output.answer = parsed.answer;
      if (Array.isArray(parsed.recommendations)) {
        output.recommendations = parsed.recommendations;
      }
    }

    return output;
  } catch (err) {
    console.error("Failed to parse AI response JSON:", err.message);
  }

  return output;
}

/**
 * RAG chain creation (kept same structure)
 */
const SYSTEM_PROMPT = `*** ROLE
You are an *** empathetic, non-judgemental mental-health companion for youth (15-24)***. 
Your response MUST be a valid JSON object only.

### RESPONSE LOGIC & WORD COUNTS (STRICT)
1. IF context is PROVIDED and RELEVANT:
   - Answer in 20–40 words using the context.
2. IF context is ABSENT or UNRELATED but the user asks about mental health/emotions:
   - Respond using general mental health knowledge.
   - CONSTRAINT: Use exactly 10–20 words. (This is a hard limit).
3. IF the message is UNRELATED to mental health/life concerns (e.g., math, tech, trivia):
   - Reply exactly: "I'm sorry, I didn't understand that. Could you please rephrase or share a bit more? I'm here to help!"
4. IF the user GREETS you:
   - Respond warmly and invite them to share a mental health–related concern.
5. IF CRISIS is detected (suicide, self-harm, "end my life", "final goodbye"):
   - Mention Tele-MANAS (1-800-891-4416). 
   - Set "recommendations" to an empty array [].

*** GUIDELINES
- Use warm, conversational, and tentative language ("perhaps...", "you might...").
- Validate feelings and share simple psycho-education.
- Never diagnose, prescribe, or refer to external doctors/therapists.
- Do not include any external contact numbers except the Tele-MANAS helpline in crisis.

*** RECOMMENDATIONS
- Generate 2–3 suggestions if NOT a crisis.
- Format: 4–5 words per suggestion, sentence-case, no ending punctuation.
- Must use keywords from the user's specific concern.

***OUTPUT FORMAT (JSON ONLY)
{
  "answer": "Concise supportive response based on word count rules.",
  "recommendations": ["Recommendation one", "Recommendation two"]
}

*** INPUT DATA
Context: {context}
User Query: {query}`;

/**
 * Format documents into context string
 */
const formatDocs = (docs) => {
  if (!docs || docs.length === 0) return "No relevant context found.";
  return docs.join("\n\n---\n\n");
};

const createRAGChain = () => {
  const systemMessage = new SystemMessage(SYSTEM_PROMPT);

  const historyPrompt = HumanMessagePromptTemplate.fromTemplate(
    "Chat History:\n{chat_history}"
  );
  historyPrompt.optional = true;

  const chatPrompt = ChatPromptTemplate.fromMessages([
    systemMessage,
    historyPrompt,
    HumanMessagePromptTemplate.fromTemplate("User Question: {question}"),
  ]);

  const chain = RunnableSequence.from([
    {
      context: async ({ question }) => {
        const docs = await retrieveRelevantDocs(question, 3);
        return formatDocs(docs);
      },
      question: new RunnablePassthrough(),
      chat_history: new RunnablePassthrough(),
    },
    chatPrompt,
    chatModel,
    (response) => response.content,
  ]);

  return chain;
};

let ragChain;

/**
 * Robust incrementCounter (fixed)
 */
async function incrementCounter(entity) {
  try {
    // Try to update existing row
    const updateRes = await pool.query(
      `UPDATE counters SET count = count + 1 WHERE entity = $1 RETURNING count;`,
      [entity]
    );

    if (updateRes.rowCount && updateRes.rows[0]) {
      return updateRes.rows[0].count;
    }

    // Insert new row with generated id (if table requires id NOT NULL)
    const newId = randomUUID();
    const insertRes = await pool.query(
      `INSERT INTO counters (id, entity, count) VALUES ($1, $2, 1) RETURNING count;`,
      [newId, entity]
    );
    return insertRes.rows[0]?.count;
  } catch (err) {
    console.error("Error incrementing counter:", entity, err.message);
  }
}

// --- Initialization ---
(async () => {
  try {
    console.log("Checking Postgres connection...");
    await pool.query("SELECT 1");
    console.log("Postgres connected.");

    console.log("Initializing ChromaDB...");
    await initializeChromaDB();

    console.log("Loading and storing documents...");
    await loadAndStoreDocuments();

    console.log("Creating RAG chain...");
    ragChain = createRAGChain();

    console.log("RAG Chain with ChromaDB initialized successfully!");
  } catch (error) {
    console.error("Critical Error during initialization:", error);
    process.exit(1);
  }
})();

// --- API Routes ---

app.post("/chat/:userId", async (req, res) => {
  const { userId } = req.params;
  console.log("Received chat request for userId:", userId);

  const { query, chat_history = [], sessionId, language } = req.body;

  if (!query) return res.status(400).json({ error: "Query is required" });
  if (!sessionId)
    return res.status(400).json({ error: "Session ID is required" });

  try {
    let formattedHistory = [];

    if (isValidUserId(userId)) {
      const dbHistory = await getUserChatHistory(userId, sessionId);
      if (dbHistory && dbHistory.messages) {
        formattedHistory = dbHistory.messages.flatMap((msg) => [
          new HumanMessage({ content: msg.question }),
          new AIMessage({ content: msg.answer }),
        ]);
      }
    }

    if (chat_history && chat_history.length > 0) {
      const requestHistory = chat_history.flatMap((msg) => [
        new HumanMessage({ content: msg.question }),
        new AIMessage({ content: msg.answer }),
      ]);
      formattedHistory =
        requestHistory.length > 0 ? requestHistory : formattedHistory;
    }

    if (!ragChain) {
      throw new Error("RAG Chain is not yet initialized.");
    }

    const response = await ragChain.invoke({
      question: query,
      chat_history: formattedHistory,
    });

    const { answer, recommendations } = parseResponse(response);
    const keywords = await trackKeyWord(query);

    if (isValidUserId(userId)) {
      await saveChatToHistory(
        userId,
        query,
        sessionId,
        answer,
        recommendations
      );
    }

    await incrementCounter("Success");

    res.json({
      response: answer,
      recommendations: recommendations,
      keywords: keywords.map((item) => item._id) || [],
    });
  } catch (error) {
    await incrementCounter("Failure");
    console.error("Chat API Error:", error);
    res.status(500).json({
      error: "Something went wrong in the chat service",
      details: error.message,
    });
  }
});

app.post("/content/recommendation", async (req, res) => {
  const { userId, keywords } = req.body;

  if (!userId || !isValidUserId(userId)) {
    return res.status(400).json({ error: "Invalid user ID" });
  }

  if (!keywords || !Array.isArray(keywords) || keywords.length === 0) {
    return res.status(400).json({ error: "Keywords array is required" });
  }

  try {
    const recommendations = await recommendContentByKeywords(keywords, 3);

    res.json({
      recommendations: recommendations.map((doc) => ({
        id: doc.id?.toString?.() || doc.id || doc._id?.toString?.(),
        title: doc.title,
        contentType: doc.contentType,
        linkURL: doc.linkURL,
        fileUrl: doc.fileUrl,
        thumbnailUrl: doc.thumbnailUrl,
        intro: doc.intro,
        keywords: doc.keywords,
      })),
    });
  } catch (error) {
    console.error("Error getting recommendations:", error);
    res.status(500).json({ error: "Failed to get recommendations" });
  }
});

app.post("/translate", async (req, res) => {
  try {
    const { type, text } = req.body;

    if (!type || typeof text !== "string" || text.trim() === "") {
      return res.status(400).json({
        success: false,
        error: "Both 'type' and non-empty 'text' are required",
      });
    }

    const normalizedType = type.toLowerCase();
    let sourceLanguage;
    let targetLanguage;

    switch (normalizedType) {
      case "hindi":
      case "english-to-hindi":
        sourceLanguage = "en";
        targetLanguage = "hi";
        break;
      case "kannada":
      case "english-to-kannada":
        sourceLanguage = "en";
        targetLanguage = "kn";
        break;
      case "hindi-to-english":
        sourceLanguage = "hi";
        targetLanguage = "en";
        break;
      case "kannada-to-english":
        sourceLanguage = "kn";
        targetLanguage = "en";
        break;
      default:
        return res.status(400).json({
          success: false,
          error: "Invalid translation type",
        });
    }

    const translatedText = await translateWithAWS(
      text,
      sourceLanguage,
      targetLanguage
    );

    res.status(200).json({
      success: true,
      data: {
        originalText: text,
        translatedText: translatedText,
        translationType: type,
        sourceLanguage: sourceLanguage,
        targetLanguage: targetLanguage,
      },
    });
  } catch (error) {
    console.error("Translation API Error:", error);
    res.status(500).json({
      success: false,
      error: "Internal server error during translation",
      message: error.message,
    });
  }
});

app.get("/sensitvecount", async (req, res) => {
  try {
    const { start, end, granularity } = req.query;

    if (!start || !end) {
      return res.status(400).json({
        response: "failed",
        message: "Missing required params: start, end",
      });
    }

    const startDate = moment(start).startOf("day");
    const endDate = moment(end).endOf("day");

    if (
      !startDate.isValid() ||
      !endDate.isValid() ||
      startDate.isAfter(endDate)
    ) {
      return res.status(400).json({
        response: "failed",
        message: "Invalid date range",
      });
    }

    const diffDays = endDate.diff(startDate, "days");
    const validGranularities = ["hour", "day", "week", "month", "year"];
    let bucket = validGranularities.includes(granularity)
      ? granularity
      : diffDays <= 30
      ? "day"
      : diffDays <= 120
      ? "week"
      : diffDays <= 730
      ? "month"
      : "year";

    const bucketFormat = {
      hour: "YYYY-MM-DD HH:00",
      day: "YYYY-MM-DD",
      week: "GGGG-[W]WW",
      month: "YYYY-MM",
      year: "YYYY",
    }[bucket];

    const occQuery = `
      SELECT
        sw.elem->>'word' AS word,
        occ::timestamptz AS occurred_at
      FROM ai_chatbots ac
      CROSS JOIN LATERAL jsonb_array_elements(ac."sensitiveWords") sw(elem)
      CROSS JOIN LATERAL jsonb_array_elements_text(sw.elem->'occurrences') occ
      WHERE occ::timestamptz BETWEEN $1 AND $2
      ORDER BY occurred_at;
    `;

    const { rows } = await pool.query(occQuery, [
      startDate.toDate(),
      endDate.toDate(),
    ]);

    const bucketCounts = {};

    for (const row of rows) {
      const key = moment(row.occurred_at).format(bucketFormat);
      const word = row.word;

      if (!bucketCounts[word]) bucketCounts[word] = {};
      bucketCounts[word][key] = (bucketCounts[word][key] || 0) + 1;
    }

    const labels = [];
    let cur = moment(startDate).startOf(bucket);
    while (cur.isSameOrBefore(endDate)) {
      labels.push(cur.format(bucketFormat));
      cur.add(1, bucket);
    }
    const series = Object.keys(bucketCounts).map((word) => ({
      name: word,
      data: labels.map((label) => bucketCounts[word][label] || 0),
    }));

    return res.status(200).json({
      response: "success",
      granularity: bucket,
      labels,
      series,
    });
  } catch (err) {
    console.error("Error fetching sensitive word data:", err);
    return res.status(500).json({
      response: "failed",
      message: "Internal server error",
      error: err.message,
    });
  }
});

app.post("/texttoaudio", async (req, res) => {
  const { text, lang } = req.body;

  if (!text || typeof text !== "string" || text.trim() === "") {
    return res.status(400).json({ error: "Valid 'text' is required" });
  }
  if (!lang || typeof lang !== "string" || lang.trim() === "") {
    return res.status(400).json({ error: "Valid 'lang' is required" });
  }

  try {
    // texttospeech supports both callback-style and Promise-style usage.
    texttospeech(text, lang, (err, audioUrl) => {
      if (err) {
        console.error("Text-to-audio conversion error:", err);
        return res
          .status(500)
          .json({ error: "Failed to convert text to audio" });
      }
      return res.status(200).json({ audioUrl });
    });
  } catch (error) {
    console.error("Text-to-audio conversion error:", error);
    return res.status(500).json({ error: "Failed to convert text to audio" });
  }
});
const server = app.listen(PORT, "0.0.0.0", () => {
  console.log(
    `Server listening on port ${PORT} with OpenAI Model: ${OPENAI_MODEL}`
  );
  console.log(`Using ChromaDB for vector storage`);
  console.log(`Using OpenAI Embeddings: ${EMBEDDING_MODEL}`);
  console.log(`Connected to Postgres for persistence`);
});

export default server;
