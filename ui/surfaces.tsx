import { type JSX, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { formatCents, type TxKind } from "../ledger";
import { Switch } from "./controls";
import { Icon, IconBadge, type BadgeTone, type IconName } from "./Icon";
import { PRESS_ROW } from "./motion";

/** 白底分组面板。title 是分区标题，right 放标题右侧的操作。 */
export function Card(props: { title?: string; right?: JSX.Element; children?: JSX.Element; class?: string; flush?: boolean }) {
  return (
    <View class={`rounded-(--radius) border border-border bg-card ${props.flush ? "" : "gap-3 p-4"} ${props.class ?? ""}`}>
      {props.title ? (
        <View class={`flex-row items-center justify-between ${props.flush ? "px-4 pt-3 pb-1" : ""}`}>
          <Text role="header" class="text-sm font-semibold text-card-foreground">{props.title}</Text>
          {props.right}
        </View>
      ) : null}
      {props.children}
    </View>
  );
}

/** 页面里的分区标题（卡片外）。 */
export function SectionTitle(props: { title: string; right?: JSX.Element }) {
  return (
    <View class="flex-row items-center justify-between px-1">
      <Text role="header" class="text-xs font-medium text-muted-foreground">{props.title}</Text>
      {props.right}
    </View>
  );
}

/** 列表行：图标 + 标题/副标题 + 右侧内容 + 箭头。放在 flush Card 里，行间有分隔线。 */
export function ListRow(props: {
  icon?: string;
  iconTone?: BadgeTone;
  title: string;
  subtitle?: string;
  right?: JSX.Element | string;
  onPress?: () => void;
  testID?: string;
  accessibilityLabel?: string;
}) {
  const body = (
    <>
      {props.icon ? <IconBadge icon={props.icon} tone={props.iconTone} /> : null}
      <View class="flex-1 gap-0.5">
        <Text class="text-sm font-medium text-foreground line-clamp-1">{props.title}</Text>
        {props.subtitle ? <Text class="text-xs text-muted-foreground line-clamp-1">{props.subtitle}</Text> : null}
      </View>
      {typeof props.right === "string" ? <Text class="text-sm text-muted-foreground tabular-nums">{props.right}</Text> : props.right}
      {props.onPress ? <Icon name="chevron-right" size="sm" tone="muted-foreground" /> : null}
    </>
  );
  return props.onPress ? (
    <BaseButton
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      onPress={props.onPress}
      class={`flex-row items-center gap-3 border-t border-border px-4 py-3 first:border-t-0 ${PRESS_ROW} hover:bg-muted/60 active:bg-accent focus-visible:bg-accent`}
    >
      {body}
    </BaseButton>
  ) : (
    <View testID={props.testID} class="flex-row items-center gap-3 border-t border-border px-4 py-3 first:border-t-0">
      {body}
    </View>
  );
}

/** 带开关的一行：点整行或开关都能切换。 */
export function SwitchRow(props: { icon?: string; title: string; subtitle?: string; checked: boolean; onChange: (checked: boolean) => void; testID?: string }) {
  return (
    <BaseButton
      testID={props.testID}
      accessibilityLabel={props.title}
      onPress={() => props.onChange(!props.checked)}
      class={`flex-row items-center gap-3 border-t border-border px-4 py-3 first:border-t-0 ${PRESS_ROW} hover:bg-muted/60 active:bg-accent focus-visible:bg-accent`}
    >
      {props.icon ? <IconBadge icon={props.icon} tone={props.checked ? "primary" : "neutral"} /> : null}
      <View class="flex-1 gap-0.5">
        <Text class="text-sm font-medium text-foreground line-clamp-1">{props.title}</Text>
        {props.subtitle ? <Text class="text-xs text-muted-foreground line-clamp-1">{props.subtitle}</Text> : null}
      </View>
      <Switch accessibilityLabel={props.title} checked={props.checked} onChange={props.onChange} />
    </BaseButton>
  );
}

/** 一个数字指标：小标签 + 大数字。 */
export function Stat(props: { label: string; value: string; tone?: "default" | "income" | "destructive" | "primary"; size?: "md" | "lg"; align?: "start" | "center" | "end"; testID?: string }) {
  const color = () =>
    props.tone === "income" ? "text-income" : props.tone === "destructive" ? "text-destructive" : props.tone === "primary" ? "text-primary" : "text-foreground";
  const align = () => (props.align === "end" ? "items-end" : props.align === "center" ? "items-center" : "items-start");
  return (
    <View class={`gap-1 ${align()}`}>
      <Text class="text-xs text-muted-foreground">{props.label}</Text>
      <Text testID={props.testID} class={`${props.size === "lg" ? "text-3xl" : "text-xl"} font-semibold tabular-nums ${color()}`}>
        {props.value}
      </Text>
    </View>
  );
}

/** 空状态。 */
export function Empty(props: { icon?: IconName; title: string; hint?: string; action?: JSX.Element }) {
  return (
    <View class="items-center gap-3 py-12">
      <View class="size-14 items-center justify-center rounded-full bg-primary-soft">
        <Icon name={props.icon ?? "inbox"} size="lg" tone="primary-soft-foreground" />
      </View>
      <View class="items-center gap-1">
        <Text class="text-sm font-medium text-foreground">{props.title}</Text>
        {props.hint ? <Text class="text-xs text-muted-foreground">{props.hint}</Text> : null}
      </View>
      {props.action}
    </View>
  );
}

/** 进度条。budget 为预算用量：80% 以上警告色，超支红色；否则一律主色（占比）。 */
export function ProgressBar(props: { ratio: number; budget?: boolean; class?: string }) {
  const pct = () => Math.max(0, Math.min(1, props.ratio)) * 100;
  const fill = () => (!props.budget ? "bg-primary" : props.ratio > 1 ? "bg-destructive" : props.ratio > 0.8 ? "bg-warning" : "bg-primary");
  return (
    <View class={`h-1.5 overflow-hidden rounded-full bg-muted ${props.class ?? ""}`}>
      <View class={`h-1.5 rounded-full ${fill()}`} style={{ width: `${Math.max(pct(), 1)}%` }} />
    </View>
  );
}

const BADGE_BG = { neutral: "bg-muted", primary: "bg-primary-soft", income: "bg-income-soft", destructive: "bg-destructive-soft" } as const;
const BADGE_TEXT = { neutral: "text-muted-foreground", primary: "text-primary-soft-foreground", income: "text-income", destructive: "text-destructive" } as const;

/** 小标签（状态、计数）。 */
export function Badge(props: { label: string; tone?: "neutral" | "primary" | "income" | "destructive" }) {
  const tone = () => props.tone ?? "neutral";
  return (
    <View class={`rounded-full px-2 py-0.5 ${BADGE_BG[tone()]}`}>
      <Text class={`text-xs font-medium ${BADGE_TEXT[tone()]}`}>{props.label}</Text>
    </View>
  );
}

/** 手机端子页面顶栏。 */
export function PageHeader(props: { title: string; onBack: () => void; right?: JSX.Element }) {
  return (
    <View class="h-12 flex-row items-center border-b border-border bg-background px-2">
      <BaseButton
        testID="back"
        accessibilityLabel="返回"
        onPress={props.onBack}
        class={`h-9 flex-row items-center gap-0.5 rounded-(--radius-inner) pl-1 pr-2 ${PRESS_ROW} hover:bg-muted active:bg-accent`}
      >
        <Icon name="chevron-left" size="md" tone="primary" />
        <Text class="text-sm text-primary">返回</Text>
      </BaseButton>
      <Text role="header" class="flex-1 text-center text-base font-semibold text-foreground">{props.title}</Text>
      <View class="min-w-16 items-end pr-2">{props.right}</View>
    </View>
  );
}

// ---------- 金额 ----------

/** 金额文字的颜色：收入绿色，转账灰色，支出前景色。 */
export function amountClass(kind: TxKind, size = "text-sm"): string {
  const color = kind === "income" ? "text-income" : kind === "transfer" ? "text-muted-foreground" : "text-foreground";
  return `${size} font-semibold tabular-nums ${color}`;
}

export function signedAmount(kind: TxKind, cents: number): string {
  return `${kind === "income" ? "+" : kind === "expense" ? "-" : ""}${formatCents(cents)}`;
}

/** 图表配色：按顺序取主题的 chart-1..8。 */
export const CHART_TOKENS = ["chart-1", "chart-2", "chart-3", "chart-4", "chart-5", "chart-6", "chart-7", "chart-8"] as const;
