import { type JSX, platform, Text, View } from "nsh";
import { Button as BaseButton, Input, type InputProps, Switch as BaseSwitch, Toggle, ToggleGroup } from "nsh/base";
import { Icon, type IconName, type IconTone } from "./Icon";
import { PRESS, PRESS_ICON, SELECT } from "./motion";

// ---------- Button ----------

export type ButtonVariant = "primary" | "secondary" | "outline" | "ghost" | "danger" | "link";
export type ButtonSize = "sm" | "md" | "lg";

const BUTTON_VARIANT: Record<ButtonVariant, string> = {
  primary: "bg-primary hover:bg-primary/90 active:bg-primary/80",
  secondary: "bg-secondary hover:bg-accent active:bg-accent",
  outline: "border border-border bg-card hover:bg-muted active:bg-accent",
  ghost: "hover:bg-muted active:bg-accent",
  danger: "border border-border bg-card hover:bg-destructive-soft active:bg-destructive-soft",
  link: "hover:bg-accent active:bg-accent",
};
const BUTTON_TEXT: Record<ButtonVariant, string> = {
  primary: "text-primary-foreground",
  secondary: "text-secondary-foreground",
  outline: "text-foreground",
  ghost: "text-foreground",
  danger: "text-destructive",
  link: "text-primary",
};
const BUTTON_TONE: Record<ButtonVariant, IconTone> = {
  primary: "primary-foreground",
  secondary: "foreground",
  outline: "foreground",
  ghost: "foreground",
  danger: "destructive",
  link: "primary",
};
const BUTTON_SIZE: Record<ButtonSize, string> = {
  sm: "h-8 gap-1.5 px-3 rounded-(--radius-inner)",
  md: "h-10 gap-2 px-4 rounded-(--radius-inner)",
  lg: "h-12 gap-2 px-5 rounded-(--radius)",
};
const BUTTON_TEXT_SIZE: Record<ButtonSize, string> = { sm: "text-sm", md: "text-sm", lg: "text-base" };

export interface ButtonProps {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: IconName;
  disabled?: boolean;
  busy?: boolean;
  testID?: string;
  accessibilityLabel?: string;
  /** 只放布局类（flex-1、w-full、self-start），不放颜色、圆角、字号。 */
  class?: string;
}

export function Button(props: ButtonProps) {
  const v = () => props.variant ?? "secondary";
  const s = () => props.size ?? "md";
  return (
    <BaseButton
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      onPress={props.onPress}
      disabled={props.disabled}
      busy={props.busy}
      class={`flex-row items-center justify-center ${BUTTON_SIZE[s()]} ${BUTTON_VARIANT[v()]} ${PRESS} focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 ${props.class ?? ""}`}
    >
      {props.icon ? <Icon name={props.icon} size={s() === "lg" ? "md" : "sm"} tone={BUTTON_TONE[v()]} /> : null}
      <Text class={`${BUTTON_TEXT_SIZE[s()]} font-medium ${BUTTON_TEXT[v()]}`}>{props.label}</Text>
    </BaseButton>
  );
}

/** 只有图标的方形按钮，必须给 accessibilityLabel。 */
export function IconButton(props: {
  icon: IconName;
  accessibilityLabel: string;
  onPress: () => void;
  variant?: "ghost" | "outline" | "primary";
  /** xl 用于悬浮的主操作按钮。 */
  size?: ButtonSize | "xl";
  /** 圆形（悬浮按钮）。 */
  round?: boolean;
  testID?: string;
  class?: string;
}) {
  const v = () => props.variant ?? "ghost";
  const box = () => (props.size === "sm" ? "size-8" : props.size === "lg" ? "size-12" : props.size === "xl" ? "size-14" : "size-10");
  return (
    <BaseButton
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      onPress={props.onPress}
      class={`${box()} items-center justify-center ${props.round ? "rounded-full" : "rounded-(--radius-inner)"} ${BUTTON_VARIANT[v()]} ${PRESS_ICON} focus-visible:ring-2 focus-visible:ring-ring ${props.class ?? ""}`}
    >
      <Icon name={props.icon} size={props.size === "lg" || props.size === "xl" ? "lg" : props.size === "sm" ? "sm" : "md"} tone={BUTTON_TONE[v()]} />
    </BaseButton>
  );
}

/** 一般的可点区域（卡片、行），由调用方排版内容；只提供按压反馈。 */
export function Pressable(props: {
  onPress: () => void;
  children?: JSX.Element;
  testID?: string;
  accessibilityLabel?: string;
  class?: string;
  selected?: boolean;
  /** wash：选中时铺底色（列表、侧栏）；none：选中只靠内容变色（底部标签栏）。 */
  selectedLook?: "wash" | "none";
}) {
  const sel = () => (props.selectedLook === "none" ? "" : "selected:bg-accent");
  return (
    <BaseButton
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      selected={props.selected}
      onPress={props.onPress}
      class={`group transition-colors duration-100 ease-out hover:bg-muted/60 active:bg-accent ${sel()} focus-visible:ring-2 focus-visible:ring-ring ${props.class ?? ""}`}
    >
      {props.children}
    </BaseButton>
  );
}

// ---------- Switch ----------

/** 开关：手机上加大触控区域，两端共用橙色轨道和白色滑块。立即生效的设置用它。 */
export function Switch(props: { checked: boolean; onChange: (checked: boolean) => void; accessibilityLabel: string; testID?: string; disabled?: boolean }) {
  return platform.desktop ? (
    <BaseSwitch
      testID={props.testID}
      checked={props.checked}
      disabled={props.disabled}
      accessibilityLabel={props.accessibilityLabel}
      onChange={(e) => props.onChange(e.checked)}
      class="rounded-full focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
      trackClass="h-5 w-9 flex-row items-center rounded-full bg-input px-0.5 transition-colors duration-200 ease-in-out checked:bg-primary"
      thumbClass="size-4 rounded-full bg-card shadow-sm transition-transform duration-200 ease-out checked:translate-x-4 active:scale-95"
    />
  ) : (
    <BaseSwitch
      class="rounded-full py-2 disabled:opacity-50"
      trackClass="h-7 w-12 flex-row items-center rounded-full bg-input px-0.5 transition-colors duration-200 checked:bg-primary"
      thumbClass="size-6 rounded-full bg-card shadow-sm transition-transform duration-200 checked:translate-x-5"
      testID={props.testID}
      checked={props.checked}
      disabled={props.disabled}
      accessibilityLabel={props.accessibilityLabel}
      onChange={(e) => props.onChange(e.checked)}
    />
  );
}

// ---------- Input ----------

const INPUT_SIZE = { sm: "h-8 px-2.5 text-sm", md: "h-10 px-3 text-sm", lg: "h-14 px-4 text-3xl font-semibold" } as const;

/** 文本框。只接受布局类。 */
export function TextInput(props: {
  value?: string;
  defaultValue?: string;
  placeholder?: string;
  onChange?: (e: { value: string }) => void;
  onSubmit?: () => void;
  keyboardType?: InputProps["keyboardType"];
  autoCapitalize?: InputProps["autoCapitalize"];
  autoCorrect?: InputProps["autoCorrect"];
  autoComplete?: InputProps["autoComplete"];
  autoFocus?: boolean;
  masked?: boolean;
  maxLength?: number;
  size?: keyof typeof INPUT_SIZE;
  align?: "left" | "right" | "center";
  testID?: string;
  accessibilityLabel?: string;
  class?: string;
}) {
  const align = () => (props.align === "right" ? "text-right" : props.align === "center" ? "text-center" : "");
  return (
    <Input
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      value={props.value}
      defaultValue={props.defaultValue}
      placeholder={props.placeholder}
      onChange={props.onChange}
      onSubmit={props.onSubmit}
      keyboardType={props.keyboardType}
      autoCapitalize={props.autoCapitalize}
      autoCorrect={props.autoCorrect}
      autoComplete={props.autoComplete}
      autoFocus={props.autoFocus}
      masked={props.masked}
      maxLength={props.maxLength}
      class={`rounded-(--radius-inner) border border-input bg-card text-foreground placeholder:text-muted-foreground transition-colors duration-150 hover:border-ring/50 focus:border-ring ${INPUT_SIZE[props.size ?? "md"]} ${align()} ${props.class ?? ""}`}
    />
  );
}

/** 标签 + 控件 + 说明/错误。 */
export function Field(props: { label: string; hint?: string; error?: string; children?: JSX.Element; class?: string }) {
  return (
    <View class={`gap-1.5 ${props.class ?? ""}`}>
      <Text class="text-xs font-medium text-muted-foreground">{props.label}</Text>
      {props.children}
      {props.error ? <Text class="text-xs text-destructive">{props.error}</Text> : props.hint ? <Text class="text-xs text-muted-foreground">{props.hint}</Text> : null}
    </View>
  );
}

// ---------- Chip / Segmented ----------

/** 可选中的胶囊（筛选、账户选择）。 */
export function Chip(props: { label: string; selected: boolean; onPress: () => void; icon?: IconName; testID?: string }) {
  return (
    <BaseButton
      testID={props.testID}
      selected={props.selected}
      onPress={props.onPress}
      class={`group h-8 flex-row items-center gap-1.5 rounded-full border border-border bg-card px-3 ${SELECT} ${PRESS} hover:bg-muted selected:border-primary selected:bg-primary-soft focus-visible:ring-2 focus-visible:ring-ring`}
    >
      {props.icon ? <Icon name={props.icon} size="xs" tone={props.selected ? "primary-soft-foreground" : "muted-foreground"} /> : null}
      <Text class="text-sm text-foreground group-selected:font-medium group-selected:text-primary-soft-foreground">{props.label}</Text>
    </BaseButton>
  );
}

/** 分段控件：一组互斥的 Toggle。 */
export function Segmented<T extends string>(props: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  testIDPrefix?: string;
  size?: "sm" | "md";
  class?: string;
}) {
  const h = () => (props.size === "sm" ? "h-7" : "h-9");
  return (
    <ToggleGroup class={`flex-row rounded-(--radius-inner) bg-muted p-0.5 ${props.class ?? ""}`}>
      {props.options.map((o) => (
        <Toggle
          testID={props.testIDPrefix ? `${props.testIDPrefix}-${o.value}` : undefined}
          pressed={props.value === o.value}
          onChange={() => props.onChange(o.value)}
          class={`group ${h()} flex-1 items-center justify-center rounded-(--radius-sm) px-3 ${SELECT} hover:bg-surface-raised/50 aria-pressed:bg-surface-raised aria-pressed:shadow-sm focus-visible:ring-2 focus-visible:ring-ring`}
        >
          <Text class="text-sm text-muted-foreground group-aria-pressed:font-semibold group-aria-pressed:text-foreground">{o.label}</Text>
        </Toggle>
      ))}
    </ToggleGroup>
  );
}
