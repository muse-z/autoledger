// Run the TSX suite without a Rust registry. All native replacements live in
// a disposable copy. nsh/test only mocks registered exports, so map the three
// mail calls to unused native members there, retaining each test's own handlers.
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../", import.meta.url));
const cwd = mkdtempSync(join(tmpdir(),"ledger-ui-"));
try {
  for (const file of readdirSync(root)) {
    // The CloudKit integration suite needs the registered native module (nsh test .).
    if (file === "sync.test.tsx") continue;
    if (["pages","ui","theme.json"].includes(file) || /\.tsx?$/.test(file))
      cpSync(join(root,file), join(cwd,file), {recursive:true});
  }
  writeFileSync(join(cwd,"nsh.json"), JSON.stringify({name:"Ledger tests",id:"com.example.ledger.tests",theme:"theme.json"}));
  for (const name of ["cloud.ts","drive.ts"]) {
    const cloud = join(cwd,name);
    writeFileSync(cloud,readFileSync(cloud,"utf8").replace('from "cloudkit-native"', 'from "./offline"'));
  }
  for (const name of ["cloud.ts","drive.ts","MailPage.tsx","store.ts","mail.test.tsx"]) {
    const file = join(cwd,name);
    const source = readFileSync(file,"utf8").replaceAll('from "mail-native"', 'from "./offline"')
      .replaceAll('"mail-native":','"nsh":')
      .replaceAll('"Mail.fetch"', '"Picker.pickFiles"')
      .replaceAll('"Mail.analyze"', '"Picker.pickImages"')
      .replaceAll('"Mail.test"', '"Clipboard.readText"');
    writeFileSync(file,source);
  }
  writeFileSync(join(cwd,"offline.ts"),`
    import { Picker, Clipboard } from "nsh";
    export const CloudKit = {start: async()=>({available:false,reason:"offline"})};
    export const Mail = {
      fetch: Picker.pickFiles, analyze: Picker.pickImages, test: Clipboard.readText,
      book: () => Promise.reject("SQLite unavailable in headless fixture")
    };
  `);
  for (const action of ["build","test"]) execFileSync("nsh",[action,"."],{cwd,stdio:"inherit"});
} finally {
  rmSync(cwd,{recursive:true,force:true});
}
