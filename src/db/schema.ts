import {
  bigint,
  index,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

// 書籤:每個瀏覽器用戶端 (client_id) 各自獨立
export const bookmarks = pgTable(
  "bookmarks",
  {
    id: serial("id").primaryKey(),
    clientId: text("client_id").notNull(),
    title: text("title").notNull(),
    url: text("url").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index("bookmarks_client_idx").on(t.clientId),
    uniqueIndex("bookmarks_client_url_uq").on(t.clientId, t.url),
  ],
);

// 瀏覽紀錄
export const history = pgTable(
  "history",
  {
    id: serial("id").primaryKey(),
    clientId: text("client_id").notNull(),
    url: text("url").notNull(),
    title: text("title").notNull().default(""),
    visitedAt: timestamp("visited_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("history_client_time_idx").on(t.clientId, t.visitedAt)],
);

// 下載項目 (實際檔案存放在伺服器上,可再傳回使用者裝置)
export const downloads = pgTable(
  "downloads",
  {
    id: text("id").primaryKey(),
    clientId: text("client_id").notNull(),
    filename: text("filename").notNull(),
    url: text("url").notNull(),
    totalBytes: bigint("total_bytes", { mode: "number" }).notNull().default(0),
    receivedBytes: bigint("received_bytes", { mode: "number" })
      .notNull()
      .default(0),
    state: text("state").notNull().default("inProgress"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index("downloads_client_idx").on(t.clientId)],
);
