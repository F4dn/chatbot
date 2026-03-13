import { DataTypes } from "sequelize";
import { sequelize } from "../database.js";

const UserSession = sequelize.define(
  "UserSession",
  {
    id: {
      type: DataTypes.STRING,
      primaryKey: true,
    },
    sessionId: {
      type: DataTypes.STRING,
      allowNull: false,
      unique: true,
    },

    userId: {
      type: DataTypes.STRING,
      allowNull: true,
    },

    isTimedOut: {
      type: DataTypes.BOOLEAN,
      defaultValue: false,
    },

    flowStep: {
      type: DataTypes.INTEGER,
      defaultValue: 1,
    },

    featuresUsed: {
      type: DataTypes.JSONB,
      allowNull: true,
    },

    categorySelected: {
      type: DataTypes.JSONB,
      allowNull: true,
    },

    concernsSelected: {
      type: DataTypes.JSONB,
      allowNull: true,
    },

    subConcernsSelected: {
      type: DataTypes.JSONB,
      allowNull: true,
    },

    feedbackReceived: {
      type: DataTypes.STRING,
      allowNull: true,
      references: {
        model: "feedbacks",
        key: "id",
      },
    },

    lastMessageAt: {
      type: DataTypes.DATE,
      defaultValue: () => new Date(),
    },

    prevMessageAt: {
      type: DataTypes.DATE,
      allowNull: true,
    },

    completed: {
      type: DataTypes.BOOLEAN,
      defaultValue: false,
    },

    duration: {
      type: DataTypes.FLOAT,
      allowNull: true,
    },
  },
  {
    tableName: "user_sessions",
    timestamps: true,
  }
);

export default UserSession;
