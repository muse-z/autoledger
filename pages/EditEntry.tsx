import { requestCategory } from "../proposals";
import { signal, Text, View } from "nsh";
import { type AppCtx } from "../context";
import { type Entry, formatCents, monthOf, newId, type TxKind } from "../ledger";
import { LabelOrder } from "./LabelOrder";
import { Button, Card } from "../ui";
import { EntryForm, type FormValues } from "./EntryForm";

/** 记一笔 / 编辑一笔。 */
export function EditEntryPage(props: { app: AppCtx; id?: string; kind?: TxKind; accountId?: string; draft?: Partial<Entry>; mailKey?: string }) {
  const { store, nav, month, mail } = props.app;
  const existing = props.id ? store.entries().find((e) => e.id === props.id) : undefined;
  const demo = store.demo();
  if(!demo && props.app.cloud.drive.phone) return <LabelOrder app={props.app} entry={existing}/>;
  const confirming = signal(false);
  const initial: Partial<Entry> = existing ?? { ...props.draft, kind: props.draft?.kind ?? props.kind, accountId: props.draft?.accountId ?? props.accountId };

  const toEntry = (v: FormValues): Entry => ({
    ...(existing ?? {}),
    id: existing?.id ?? newId(),
    createdAt: existing?.createdAt ?? Date.now(),
    source: existing?.source ?? props.mailKey,
    recurringId: existing?.recurringId,
    ...v,
  });
  const save = (v: FormValues, close: boolean) => {
    if (store.demo() !== demo || (props.mailKey && demo)) return "账本已切换，请返回重试";
    const e = toEntry(v);
    const key = props.mailKey;
    if (key && (mail.busy() || store.entries().some(x => x.source === key))) return "正在处理或已入账，请返回明细核对";
    const saved = store.upsertEntry(existing && !demo ? requestCategory(existing,e) : e);
    if (key) void saved.then(() => mail.resolve(key), () => { /* store 显示写入错误，保留待确认记录 */ });
    if (!existing) month.set(monthOf(e.date));
    if (close) nav.pop();
    return null;
  };

  return (
    <View class="gap-4">
      {existing === undefined && props.id ? <Text class="text-sm text-muted-foreground">这笔记录已不存在</Text> : null}
      <EntryForm
        app={props.app}
        initial={initial}
        onSubmit={(v) => save(v, true)}
        onSubmitAgain={existing || props.mailKey ? undefined : (v) => save(v, false)}
      />
      {existing ? (
        <Card>
          {existing.source ? <Text class="text-xs text-muted-foreground">这笔记录来自邮件导入</Text> : null}
          {existing.recurringId ? <Text class="text-xs text-muted-foreground">这笔记录由周期账单生成</Text> : null}
          {() =>
            confirming() ? (
              <View class="gap-2">
                <Text class="text-sm text-foreground">{`确定删除这笔 ${formatCents(existing.cents)} 的记录？删除后不能恢复。`}</Text>
                <View class="flex-row gap-2">
                  <View class="flex-1">
                    <Button variant="outline" label="取消" onPress={() => confirming.set(false)} />
                  </View>
                  <View class="flex-1">
                    <Button variant="danger"
                      testID="confirm-delete"
                      label="删除"
                      onPress={() => {
                        store.deleteEntry(existing.id);
                        nav.pop();
                      }}
                    />
                  </View>
                </View>
              </View>
            ) : (
              <Button variant="danger" testID="delete-entry" icon="trash-2" label="删除这笔记录" onPress={() => confirming.set(true)} />
            )
          }
        </Card>
      ) : null}
    </View>
  );
}
