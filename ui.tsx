import { type JSX, Text, View } from "nsh";
import { Button } from "nsh/base";
import { formatCents, type TxKind } from "./ledger";

export const inputClass = "rounded-md border border-input bg-background px-3 py-2 text-foreground";

/** 收入绿色、支出默认色、转账灰色。 */
export function amountClass(kind: TxKind, size = "text-base"): string {
  const color = kind === "income" ? "text-emerald-600" : kind === "transfer" ? "text-muted-foreground" : "text-foreground";
  return `${size} font-semibold ${color}`;
}

export function signedAmount(kind: TxKind, cents: number): string {
  return `${kind === "income" ? "+" : kind === "expense" ? "-" : ""}${formatCents(cents)}`;
}

export function Chip(props: { label: string; selected: boolean; onPress: () => void; testID?: string }) {
  return (
    <Button
      testID={props.testID}
      selected={props.selected}
      onPress={props.onPress}
      class="group rounded-full bg-secondary px-3 py-1.5 active:bg-secondary/70 selected:bg-primary"
    >
      <Text class="text-sm text-secondary-foreground group-selected:text-primary-foreground">{props.label}</Text>
    </Button>
  );
}

/** 分段选择（支出/收入/转账 这类）。 */
export function Segmented<T extends string>(props: { options: { value: T; label: string }[]; value: T; onChange: (v: T) => void; testIDPrefix?: string }) {
  return (
    <View class="flex-row rounded-(--radius) bg-secondary p-1">
      {props.options.map((o) => (
        <Button
          testID={props.testIDPrefix ? `${props.testIDPrefix}-${o.value}` : undefined}
          selected={props.value === o.value}
          onPress={() => props.onChange(o.value)}
          class="group flex-1 items-center rounded-md py-1.5 selected:bg-background"
        >
          <Text class="text-sm text-muted-foreground group-selected:font-semibold group-selected:text-foreground">{o.label}</Text>
        </Button>
      ))}
    </View>
  );
}

export function Card(props: { title?: string; right?: JSX.Element; children?: JSX.Element; class?: string }) {
  return (
    <View class={`gap-3 rounded-(--radius) border border-border bg-card p-4 ${props.class ?? ""}`}>
      {props.title ? (
        <View class="flex-row items-center justify-between">
          <Text class="text-base font-semibold text-card-foreground">{props.title}</Text>
          {props.right}
        </View>
      ) : null}
      {props.children}
    </View>
  );
}

export function PrimaryButton(props: { label: string; onPress: () => void; testID?: string; disabled?: boolean; busy?: boolean }) {
  return (
    <Button
      testID={props.testID}
      onPress={props.onPress}
      disabled={props.disabled}
      busy={props.busy}
      class="items-center rounded-(--radius) bg-primary px-4 py-3 active:bg-primary/90 disabled:opacity-50"
    >
      <Text class="text-base font-medium text-primary-foreground">{props.label}</Text>
    </Button>
  );
}

export function SecondaryButton(props: { label: string; onPress: () => void; testID?: string; disabled?: boolean; danger?: boolean; class?: string }) {
  return (
    <Button
      testID={props.testID}
      onPress={props.onPress}
      disabled={props.disabled}
      class={`items-center rounded-(--radius) border border-border px-3 py-2 active:bg-accent disabled:opacity-50 ${props.class ?? ""}`}
    >
      <Text class={props.danger ? "text-sm text-destructive" : "text-sm text-foreground"}>{props.label}</Text>
    </Button>
  );
}

export function LinkButton(props: { label: string; onPress: () => void; testID?: string; accessibilityLabel?: string }) {
  return (
    <Button testID={props.testID} accessibilityLabel={props.accessibilityLabel} onPress={props.onPress} class="rounded-md px-2 py-1 active:bg-accent">
      <Text class="text-sm text-primary">{props.label}</Text>
    </Button>
  );
}

export function Field(props: { label: string; children?: JSX.Element }) {
  return (
    <View class="gap-1">
      <Text class="text-xs text-muted-foreground">{props.label}</Text>
      {props.children}
    </View>
  );
}

/** 设置页那种一行：图标 + 标题 + 右侧文字 + ›。 */
export function ListRow(props: { icon?: string; title: string; subtitle?: string; right?: JSX.Element | string; onPress?: () => void; testID?: string }) {
  return (
    <Button testID={props.testID} onPress={props.onPress ?? (() => {})} class="flex-row items-center gap-3 py-2.5 active:bg-accent">
      {props.icon ? <Text class="w-7 text-center text-xl">{props.icon}</Text> : null}
      <View class="flex-1 gap-0.5">
        <Text class="text-base text-foreground">{props.title}</Text>
        {props.subtitle ? <Text class="text-xs text-muted-foreground line-clamp-1">{props.subtitle}</Text> : null}
      </View>
      {typeof props.right === "string" ? <Text class="text-sm text-muted-foreground">{props.right}</Text> : props.right}
      {props.onPress ? <Text class="text-muted-foreground">›</Text> : null}
    </Button>
  );
}

/** 进度条，超过 100% 变红。 */
export function ProgressBar(props: { ratio: number; class?: string }) {
  const pct = Math.max(0, Math.min(1, props.ratio)) * 100;
  return (
    <View class={`h-2 overflow-hidden rounded-full bg-muted ${props.class ?? ""}`}>
      <View class={props.ratio > 1 ? "h-2 rounded-full bg-destructive" : props.ratio > 0.8 ? "h-2 rounded-full bg-amber-500" : "h-2 rounded-full bg-emerald-500"} style={{ width: `${Math.max(pct, 1)}%` }} />
    </View>
  );
}

/** 子页面顶栏（桌面端；手机端用系统导航栏）。 */
export function PageHeader(props: { title: string; onBack: () => void; right?: JSX.Element }) {
  return (
    <View class="flex-row items-center gap-2 border-b border-border bg-background px-2 py-2">
      <Button testID="back" accessibilityLabel="返回" onPress={props.onBack} class="rounded-md px-3 py-1 active:bg-accent">
        <Text class="text-lg text-foreground">‹ 返回</Text>
      </Button>
      <Text class="flex-1 text-center text-lg font-semibold text-foreground">{props.title}</Text>
      <View class="min-w-20 items-end pr-2">{props.right}</View>
    </View>
  );
}

export const CHART_COLORS = ["#2563eb", "#16a34a", "#f59e0b", "#dc2626", "#9333ea", "#0891b2", "#db2777", "#65a30d", "#ea580c", "#4f46e5", "#0d9488", "#a16207"];
