import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { cleanUp } from "../worker/auth";

it("only expires abandoned photos after the offline grace period", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(readFileSync("migrations/0001_init.sql", "utf8"));
    db.exec(readFileSync("test/mobile.sql", "utf8"));
    db.exec(`
      INSERT INTO photos (id, owner_id, mime, data, created_at)
        SELECT id, 3, 'image/jpeg', X'00', CASE WHEN id=6 THEN '2026-01-09' ELSE '2026-01-01' END FROM users;
      INSERT INTO completions (session_id, performer_id, week_start, photo_id) VALUES (3,3,'2026-01-05',1);
      INSERT INTO reactions (completion_id, instructor_id, kind, photo_id) VALUES (1,1,'like',2);
      INSERT INTO messages (from_id, text, photo_id) VALUES (1,'Hei',3);
      INSERT INTO notifications (user_id, kind, title, photo_id) VALUES (3,'message','Hei',4);
    `);
    const DB = {
      prepare: (sql: string) => ({ bind: (...args: string[]) => () => db.prepare(sql).run(...args) }),
      batch: (queries: (() => unknown)[]) => queries.map((run) => run()),
    };
    await cleanUp({ DB } as any, new Date("2026-01-10T12:00:00Z"));
    expect(db.prepare("SELECT id FROM photos ORDER BY id").all().map((r) => r.id)).toEqual([1,2,3,4,6]);
  } finally {
    db.close();
  }
});
