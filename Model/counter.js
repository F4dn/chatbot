import { DataTypes } from "sequelize";
import { sequelize } from "../database.js";
const Counter = sequelize.define(
  "Counter",
  {
    id: {
      type: DataTypes.STRING,
      primaryKey: true,
    },

    entity: {
      type: DataTypes.STRING,
      allowNull: false,
      unique: true,
    },

    count: {
      type: DataTypes.INTEGER,
      defaultValue: 0,
    },
  },
  {
    tableName: "counters",
    timestamps: true,
  }
);

export default Counter;
