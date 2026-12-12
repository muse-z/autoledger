import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const sql = name => readFileSync(new URL("../ext/mail-native/src/"+name+".sql",import.meta.url),"utf8");
const rows = [1,2,3,4].map(n=>JSON.stringify({version:2,entries:[{note:"O'Neill\n.quit",n}],accounts:[]}));
const input = [sql("book"),sql("cache"),
  ...rows.map(x=>sql("save").replace("__BODY__",()=>x.replaceAll("'","''"))),
  "SELECT body FROM books ORDER BY revision;",
  "INSERT INTO ai_cache VALUES ('old','{}',1),('new','{}',strftime('%s','now'));",
  sql("cache"),"SELECT id FROM ai_cache;","PRAGMA integrity_check;"].join("\n");
const result = execFileSync("/usr/bin/sqlite3",["-batch","-bail","-init","/dev/null",":memory:"],{input,encoding:"utf8"});
assert.deepEqual(result.trim().split("\n"),[...rows.slice(1),"new","ok"]);
console.log("SQLite snapshots, retention, cache expiry and integrity passed");
