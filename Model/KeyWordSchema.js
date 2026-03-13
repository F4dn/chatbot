import { DataTypes } from "sequelize";
import { sequelize } from "../database.js";
import crypto from "crypto";

const Keyword = sequelize.define(
  "Keyword",
  {
    id: {
      type: DataTypes.STRING,
      primaryKey: true,
      defaultValue: () => crypto.randomBytes(12).toString("hex"),
    },

    keywordId: {
      type: DataTypes.STRING,
      allowNull: false,
      unique: true,
    },

    name: {
      type: DataTypes.JSONB,
      allowNull: false,
      // example:
      // { "en": "Anxiety", "hi": "चिंता" }
    },

    selectionCount: {
      type: DataTypes.INTEGER,
      defaultValue: 0,
    },

    lastSelectedAt: {
      type: DataTypes.DATE,
      allowNull: true,
    },
  },
  {
    tableName: "keywords",
    timestamps: true,
  }
);

export default Keyword;
