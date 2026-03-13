import express from "express";
import dotenv from "dotenv";
dotenv.config();

import {
  TranslateClient,
  TranslateTextCommand,
} from "@aws-sdk/client-translate";

// Configure AWS SDK - SECURITY NOTE: Use environment variables for credentials
const client = new TranslateClient({
  region: "ap-south-1", // or your AWS region
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY, // Move to environment variables
  },
});

export async function translateWithAWS(
  text,
  sourceLang = "auto",
  targetLang = "en"
) {
  try {
    const command = new TranslateTextCommand({
      Text: text,
      SourceLanguageCode: sourceLang,
      TargetLanguageCode: targetLang,
    });

    const response = await client.send(command);
    return response.TranslatedText;
  } catch (err) {
    console.error("AWS Translate Error:", err);
    throw err;
  }
}
