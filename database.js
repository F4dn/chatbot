// db.js (PostgreSQL version using Sequelize in ESM style)

import { Sequelize } from "sequelize";
import dotenv from "dotenv";

dotenv.config();

const { DB_NAME, DB_USER, DB_PASSWORD, DB_HOST, DB_PORT } = process.env;

if (!DB_NAME || !DB_USER || !DB_PASSWORD || !DB_HOST || !DB_PORT) {
  console.error(
    "PostgreSQL env vars are missing (DB_NAME/DB_USER/DB_PASSWORD/DB_HOST/DB_PORT)"
  );
  process.exit(1);
}
const sequelize = new Sequelize(DB_NAME, DB_USER, DB_PASSWORD, {
  host: DB_HOST,
  port: DB_PORT,
  dialect: "postgres",
  logging: false,
  // Use snake_case column names in the DB so raw SQL (snake_case) and Sequelize models align
  define: {
    underscored: true,
  },
  dialectOptions: {
    ssl: {
      require: true,
      rejectUnauthorized: false,
    },
  },
});

async function connectToDatabase() {
  try {
    await sequelize.authenticate();
    console.log("Connected to PostgreSQL with Sequelize");
    // You can also sync models here if you want:
    await sequelize.sync();
    return sequelize;
  } catch (error) {
    console.error("PostgreSQL connection error:", error);
    process.exit(1);
  }
}

// Default export: same pattern as your Mongo version
export default connectToDatabase;

// Named export for direct access to the sequelize instance (like userChatCollection/db)
export { sequelize };
