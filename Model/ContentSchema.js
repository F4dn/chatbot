import { DataTypes } from "sequelize";
import { sequelize } from "../database.js";
import crypto from "crypto";

const Content = sequelize.define(
  "Content",
  {
    id: {
      type: DataTypes.STRING,
      primaryKey: true,
      defaultValue: () => crypto.randomBytes(12).toString("hex"),
    },

    contentId: {
      type: DataTypes.STRING,
      allowNull: false,
      unique: true,
    },

    language: {
      type: DataTypes.ENUM("en", "hi", "kn"),
      allowNull: false,
    },

    contentTypeId: {
      type: DataTypes.STRING,
      allowNull: true,
      references: {
        model: "content_types",
        key: "id",
      },
      onDelete: "SET NULL",
      onUpdate: "CASCADE",
    },

    linkURL: {
      type: DataTypes.STRING,
      allowNull: true,
    },

    fileUrl: {
      type: DataTypes.STRING,
      allowNull: true,
    },

    thumbnailUrl: {
      type: DataTypes.STRING,
      allowNull: true,
    },

    title: {
      type: DataTypes.STRING,
      allowNull: false,
    },

    intro: {
      type: DataTypes.STRING,
      allowNull: true,
    },

    keywords: {
      type: DataTypes.JSONB,
      allowNull: true,
    },

    trackId: {
      type: DataTypes.STRING,
      references: {
        model: "tracks",
        key: "id",
      },
      onDelete: "SET NULL",
      onUpdate: "CASCADE",
    },

    ageGroup: {
      type: DataTypes.JSONB,
      allowNull: true,
    },

    concerns: {
      type: DataTypes.JSONB,
      allowNull: true,
    },

    subConcerns: {
      type: DataTypes.JSONB,
      allowNull: true,
    },

    categoriesId: {
      type: DataTypes.STRING,
      references: {
        model: "categories",
        key: "id",
      },
      onDelete: "SET NULL",
      onUpdate: "CASCADE",
    },

    status: {
      type: DataTypes.ENUM("active", "pending", "rejected"),
      defaultValue: "active",
    },

    recommendedCount: {
      type: DataTypes.INTEGER,
      defaultValue: 0,
    },

    viewCount: {
      type: DataTypes.INTEGER,
      defaultValue: 0,
    },

    totalViewingTime: {
      type: DataTypes.INTEGER,
      defaultValue: 0,
    },

    viewSessionCount: {
      type: DataTypes.INTEGER,
      defaultValue: 0,
    },
  },
  {
    tableName: "contents",
    timestamps: true,

    getterMethods: {
      averageViewingTime() {
        return this.viewSessionCount > 0
          ? this.totalViewingTime / this.viewSessionCount
          : 0;
      },
    },
  }
);

Content.associate = (models) => {
  Content.belongsTo(models.ContentType, {
    foreignKey: "contentTypeId",
    as: "contentType",
  });

  Content.belongsTo(models.Track, {
    foreignKey: "trackId",
    as: "track",
  });

  Content.belongsTo(models.Category, {
    foreignKey: "categoriesId",
    as: "category",
  });
};

export default Content;
