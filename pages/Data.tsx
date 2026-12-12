import { legacyPreview, type ImportPreview } from "../legacy";
import { writeFile } from "fs/promises";
import { Clipboard, Picker, signal, Text, View } from "nsh";
import process from "process";
import { type AppCtx } from "../context";
import { formatCents, fromCsv, newId, todayString, toCsv } from "../ledger";
import { Card, SecondaryButton } from "../ui";

/** 把文本写到应用数据目录；没有文件系统时复制到剪贴板。 */
async function exportText(fileName: string, text: string): Promise<string> {
  const dir = process.dataDir;
  if (dir) {
    try {
      const path = `${dir}/${fileName}`;
      await writeFile(path, text);
      return `已保存到 ${path}`;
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
  const preview = signal<ImportPreview | null>(null);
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
    <View class="gap-4">
      <Card title="导出">
        <SecondaryButton
          testID="export-csv"
          label="导出 CSV（Excel / Numbers 可打开）"
          onPress={() => run(async () => status.set(await exportText(`记账本-${todayString()}.csv`, "﻿" + toCsv(store.entries(), store.accounts()))))}
        />
        <SecondaryButton
          testID="backup"
          label="完整备份（含账户、分类、预算、周期账单）"
          onPress={() => run(async () => status.set(await exportText(`记账本备份-${todayString()}.json`, store.backupJson())))}
        />
      </Card>
      <Card title="导入">
        <SecondaryButton label="导入旧版账本.json" onPress={() => run(async () => {
          preview.set(null);
          const text = await pickText("json");
          if (text !== null) preview.set(legacyPreview(text, store.book()));
        })} />
        <Text class="text-xs text-muted-foreground">旧账归入独立历史账户，不计入净资产。退款按收入分类并加标签。已导入或缺金额的记录会跳过。</Text>
        <SecondaryButton
          testID="import-csv"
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
          const totals = p?.legacy;
          if (!p) return null;
          return (
            <View class="gap-2 rounded-lg bg-muted/40 p-3">
              <Text testID="import-preview" class="text-sm text-foreground">
                {`将导入 ${p.entries.length} 笔记录${p.newAccounts.length ? `，新建账户 ${p.newAccounts.map((a) => a.name).join("、")}` : ""}${p.newCategories.length ? `，新建分类 ${p.newCategories.map((c) => c.name).join("、")}` : ""}${!totals && p.skipped ? `；${p.skipped} 行无法识别，已跳过` : ""}`}
              </Text>
              {totals ? <View class="gap-1">
                <Text class="text-sm text-foreground">{`消费 ${formatCents(totals.expense)} · 退款 ${formatCents(totals.refund)} · 收入 ${formatCents(totals.income)}`}</Text>
                <Text class="text-sm text-foreground">{`净支出 ${formatCents(totals.expense - totals.refund)}`}</Text>
                <Text class="text-xs text-muted-foreground">{`已跳过重复记录 ${totals.duplicate} 笔、金额缺失或无效 ${totals.unpriced} 笔`}</Text>
              </View> : null}
              <View class="flex-row gap-2">
                <SecondaryButton
                  testID="confirm-import"
                  label="确认导入"
                  disabled={!p.entries.length}
                  onPress={() => run(async () => {
                    preview.set(null);
                    await store.applyImport(p);
                    status.set(`已导入 ${p.entries.length} 笔`);
                  })}
                />
                <SecondaryButton label="取消" onPress={() => preview.set(null)} />
              </View>
            </View>
          );
        }}
        <Text class="text-xs text-muted-foreground">CSV 列：日期,类型,金额,分类,账户,转入账户,备注,标签（与导出格式相同）。缺少的账户和分类会自动新建。</Text>
        <SecondaryButton
          testID="restore"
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
            <View class="gap-2 rounded-lg bg-muted/40 p-3">
              <Text class="text-sm text-foreground">恢复会用备份替换当前全部数据，当前数据不会保留。确定吗？</Text>
              <View class="flex-row gap-2">
                <SecondaryButton
                  testID="confirm-restore"
                  danger
                  label="替换并恢复"
                  onPress={() => {
                    const err = store.restoreJson(confirmRestore()!);
                    confirmRestore.set(null);
                    if (err) error.set(err);
                    else status.set(`已恢复，共 ${store.entries().length} 笔记录`);
                  }}
                />
                <SecondaryButton label="取消" onPress={() => confirmRestore.set(null)} />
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
