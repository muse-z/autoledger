import { writeFile } from "fs/promises";
import { Clipboard, Picker, Share, signal, Text, View } from "nsh";
import process from "process";
import { type AppCtx } from "../context";
import { type CsvImport, fromCsv, newId, todayString, toCsv } from "../ledger";
import { Button, Card } from "../ui";

/** 把文本写到应用数据目录并弹出系统分享；没有文件系统时复制到剪贴板。 */
async function exportText(fileName: string, text: string, title: string): Promise<string> {
  const dir = process.dataDir;
  if (dir) {
    try {
      const path = `${dir}/${fileName}`;
      await writeFile(path, text);
      const r = await Share.show({ title, files: [path] });
      return r.action === "shared" ? `已导出 ${fileName}` : `已保存到 ${path}`;
    } catch {
      // 落到剪贴板
    }
  }
  await Clipboard.writeText(text);
  return "已复制到剪贴板";
}

async function pickText(ext: string): Promise<string | null> {
  const files = await Picker.pickFiles({ filters: [{ name: ext.toUpperCase(), extensions: [ext] }], maxSize: 20 * 1024 * 1024 });
  const f = files[0];
  if (!f || !f.file) return null;
  return await f.file.text();
}

export function DataPage(props: { app: AppCtx }) {
  const { store } = props.app;
  const status = signal("");
  const error = signal("");
  const preview = signal<CsvImport | null>(null);
  const confirmRestore = signal<string | null>(null);

  const run = async (fn: () => Promise<void>) => {
    status.set("");
    error.set("");
    try {
      await fn();
    } catch (e) {
      error.set(String((e as Error)?.message ?? e));
    }
  };

  return (
    <View class="gap-5">
      <Card title="导出">
        <Button variant="outline"
          testID="export-csv"
          icon="file-down"
          class="self-start"
          label="导出 CSV（Excel / Numbers 可打开）"
          onPress={() => run(async () => status.set(await exportText(`记账本-${todayString()}.csv`, "﻿" + toCsv(store.entries(), store.accounts()), "记账本 CSV")))}
        />
        <Button variant="outline"
          testID="backup"
          icon="hard-drive-download"
          class="self-start"
          label="完整备份（含账户、分类、预算、周期账单）"
          onPress={() => run(async () => status.set(await exportText(`记账本备份-${todayString()}.json`, store.backupJson(), "记账本备份")))}
        />
      </Card>
      <Card title="导入">
        <Button variant="outline"
          testID="import-csv"
          icon="file-up"
          class="self-start"
          label="从 CSV 导入"
          onPress={() =>
            run(async () => {
              const text = await pickText("csv");
              if (text === null) return;
              preview.set(fromCsv(text, store.book(), newId, Date.now()));
            })
          }
        />
        {() => {
          const p = preview();
          if (!p) return null;
          return (
            <View class="gap-3 rounded-(--radius-inner) bg-muted p-4">
              <Text testID="import-preview" class="text-sm text-foreground">
                {`将导入 ${p.entries.length} 笔记录${p.newAccounts.length ? `，新建账户 ${p.newAccounts.map((a) => a.name).join("、")}` : ""}${p.newCategories.length ? `，新建分类 ${p.newCategories.map((c) => c.name).join("、")}` : ""}${p.skipped ? `；${p.skipped} 行无法识别，已跳过` : ""}`}
              </Text>
              <View class="flex-row gap-2">
                <Button variant="outline"
                  testID="confirm-import"
                  label="确认导入"
                  disabled={!p.entries.length}
                  onPress={() => {
                    store.applyImport(p);
                    preview.set(null);
                    status.set(`已导入 ${p.entries.length} 笔`);
                  }}
                />
                <Button variant="outline" label="取消" onPress={() => preview.set(null)} />
              </View>
            </View>
          );
        }}
        <Text class="text-xs text-muted-foreground">CSV 列：日期,类型,金额,分类,账户,转入账户,备注,标签（与导出格式相同）。缺少的账户和分类会自动新建。</Text>
        <Button variant="outline"
          testID="restore"
          icon="archive"
          class="self-start"
          label="从备份恢复"
          onPress={() =>
            run(async () => {
              const text = await pickText("json");
              if (text !== null) confirmRestore.set(text);
            })
          }
        />
        {() =>
          confirmRestore() !== null ? (
            <View class="gap-3 rounded-(--radius-inner) bg-muted p-4">
              <Text class="text-sm text-foreground">恢复会用备份替换当前全部数据，当前数据不会保留。确定吗？</Text>
              <View class="flex-row gap-2">
                <Button variant="danger"
                  testID="confirm-restore"
                  label="替换并恢复"
                  onPress={() => {
                    const err = store.restoreJson(confirmRestore()!);
                    confirmRestore.set(null);
                    if (err) error.set(err);
                    else status.set(`已恢复，共 ${store.entries().length} 笔记录`);
                  }}
                />
                <Button variant="outline" label="取消" onPress={() => confirmRestore.set(null)} />
              </View>
            </View>
          ) : null
        }
      </Card>
      {() => (status() ? <Text testID="data-status" class="text-sm text-muted-foreground">{status()}</Text> : null)}
      {() => (error() ? <Text testID="data-error" class="text-sm text-destructive">{error()}</Text> : null)}
    </View>
  );
}
