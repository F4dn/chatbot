import express from "express";
import { ElevenLabsClient } from "@elevenlabs/elevenlabs-js";
import "dotenv/config"; // To load ELEVENLABS_API_KEY from .env
import { Readable } from "stream";

const elevenlabs = new ElevenLabsClient({
  apiKey: process.env.ELEVENLABS_API_KEY,
});

// The voice ID for your bot (This should be a calm, professional voice)
const BOT_VOICE_ID = "JBFqnCBsd6RMkjVDRZzb"; // Example ID from your snippet

// ----- texttospeech function -----
// Compatible with callback-style (text, lang, cb) AND Promise-style (await texttospeech(text, lang))
// Returns a data URL (data:audio/mp3;base64,....) as audioUrl
const texttospeech = async (text, lang, cb) => {
  // Validation for Promise-style callers
  if (!text || typeof text !== "string" || text.trim() === "") {
    const err = new Error("Text is required.");
    if (typeof cb === "function") return cb(err);
    throw err;
  }

  // helper: convert many possible library responses to Buffer
  async function convertToBuffer(resp) {
    // Quick guard
    if (!resp) {
      throw new Error("Empty response from ElevenLabs");
    }

    // 1) Already a Buffer
    if (Buffer.isBuffer(resp)) {
      return resp;
    }

    // 2) Response-like with arrayBuffer() (fetch Response or some libs)
    if (typeof resp.arrayBuffer === "function") {
      const ab = await resp.arrayBuffer();
      return Buffer.from(ab);
    }

    // 3) Web ReadableStream (has body.getReader)
    // e.g. fetch Response.body is a ReadableStream with getReader (browser/web)
    if (resp.body && typeof resp.body.getReader === "function") {
      const reader = resp.body.getReader();
      const chunks = [];
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        // `value` is a Uint8Array
        chunks.push(Buffer.from(value));
      }
      return Buffer.concat(chunks);
    }

    // 4) Node.js Readable stream (has pipe / on)
    if (
      typeof resp.pipe === "function" ||
      (resp && typeof resp.on === "function")
    ) {
      const chunks = [];
      await new Promise((resolve, reject) => {
        resp.on("data", (c) => {
          chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
        });
        resp.on("end", resolve);
        resp.on("error", reject);
      });
      return Buffer.concat(chunks);
    }

    // 5) Async iterable (for some streaming client implementations)
    if (typeof resp[Symbol.asyncIterator] === "function") {
      const chunks = [];
      for await (const chunk of resp) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      return Buffer.concat(chunks);
    }

    // 6) ArrayBuffer
    if (resp instanceof ArrayBuffer) {
      return Buffer.from(resp);
    }

    // 7) Common envelope objects (resp.data, resp.body as Buffer/string)
    if (resp.data) {
      if (Buffer.isBuffer(resp.data)) return resp.data;
      if (typeof resp.data === "string")
        return Buffer.from(resp.data, "binary");
      if (resp.data instanceof ArrayBuffer) return Buffer.from(resp.data);
      if (Array.isArray(resp.data)) return Buffer.from(resp.data);
    }

    if (resp.body && Buffer.isBuffer(resp.body)) {
      return resp.body;
    }
    if (typeof resp.body === "string") {
      return Buffer.from(resp.body, "binary");
    }

    // Unable to detect shape - throw with helpful debug info
    const shape = Object.prototype.toString.call(resp);
    const keys =
      resp && typeof resp === "object" ? Object.keys(resp).join(",") : "";
    throw new Error(
      `Unsupported ElevenLabs response format (${shape}). Keys: [${keys}]`
    );
  }

  try {
    // Request ElevenLabs TTS using multilingual model for Hindi/Kannada support
    const elevenResp = await elevenlabs.textToSpeech.convert(BOT_VOICE_ID, {
      text,
      modelId: "eleven_multilingual_v2",
      outputFormat: "mp3_44100_128",
      voice_settings: {
        stability: 0.5,
        similarity_boost: 0.8,
      },
    });

    // Convert ElevenLabs response to Buffer (handles many formats)
    let audioBuffer;
    try {
      audioBuffer = await convertToBuffer(elevenResp);
    } catch (convErr) {
      // Log the full object for debugging (avoid huge dumps in production)
      console.error(
        "Failed to convert ElevenLabs response to buffer:",
        convErr.message
      );
      console.error("ElevenLabs response summary:", {
        type: typeof elevenResp,
        keys:
          elevenResp && typeof elevenResp === "object"
            ? Object.keys(elevenResp)
            : null,
      });
      throw convErr;
    }

    // Convert to base64 data URL so the client can directly play it
    const base64 = audioBuffer.toString("base64");
    const audioUrl = `data:audio/mp3;base64,${base64}`;

    if (typeof cb === "function") return cb(null, audioUrl);

    return audioUrl;
  } catch (error) {
    console.error("ElevenLabs TTS Error:", error);
    if (typeof cb === "function") return cb(error);
    throw error;
  }
};

export default texttospeech;
