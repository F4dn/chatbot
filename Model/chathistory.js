// models/AIChatbot.js
const { DataTypes } = require("sequelize");
const sequelize = require("../config/db");

const AIChatbot = sequelize.define(
  "AIChatbot",
  {
    id: {
      type: DataTypes.STRING,
      primaryKey: true,
    },

    userId: {
      type: DataTypes.STRING,
      allowNull: true,
      // references: {
      //   model: "users",
      //   key: "id",
      // },
      // onDelete: "CASCADE",
      // onUpdate: "CASCADE",
    },

    chat_history: {
      type: DataTypes.JSONB, // Stores [{timestamp, query, response, recommendations}]
      defaultValue: [],
    },

    sensitiveWords: {
      type: DataTypes.JSONB,
      defaultValue: [],
    },

    keyWords: {
      type: DataTypes.JSONB,
      defaultValue: [],
    },
  },
  {
    tableName: "ai_chatbots",
    timestamps: true, // createdAt, updatedAt
  }
);

module.exports = AIChatbot;
