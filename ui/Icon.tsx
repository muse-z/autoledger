import { Image, token, View } from "nsh";
import { ICONS, type IconName } from "./icon-registry";

export { ICONS, type IconName } from "./icon-registry";

/** 图标可用的语义颜色（主题令牌）。 */
export type IconTone =
  | "foreground"
  | "muted-foreground"
  | "primary"
  | "primary-foreground"
  | "primary-soft-foreground"
  | "accent-foreground"
  | "income"
  | "destructive"
  | "warning"
  | "sidebar-foreground"
  | "sidebar-primary-foreground";

const SIZES = { xs: 14, sm: 16, md: 20, lg: 24 } as const;
export type IconSize = keyof typeof SIZES;

/** 唯一的图标入口：Lucide 线性图标，颜色取自主题令牌。 */
export function Icon(props: { name: IconName; size?: IconSize; tone?: IconTone }) {
  return (
    <Image
      src={ICONS[props.name]}
      accessibilityElementsHidden
      style={{ width: SIZES[props.size ?? "md"], height: SIZES[props.size ?? "md"], tintColor: token(props.tone ?? "foreground") }}
    />
  );
}

// ---------- 分类 / 账户图标 ----------

/** 旧数据里的 emoji → 图标名。新数据直接存图标名。 */
const LEGACY: Record<string, IconName> = {
  "🍜": "utensils",
  "🚇": "train-front",
  "🛍️": "shopping-bag",
  "🏠": "house",
  "🧴": "shopping-basket",
  "🎮": "gamepad-2",
  "📱": "smartphone",
  "💊": "pill",
  "📚": "book-open",
  "🎁": "gift",
  "✈️": "plane",
  "📦": "package",
  "💼": "briefcase",
  "🏆": "trophy",
  "📈": "trending-up",
  "🧑‍💻": "laptop",
  "🧧": "hand-coins",
  "↩️": "undo-2",
  "💰": "coins",
  "🔁": "arrow-left-right",
  "💵": "banknote",
  "💳": "credit-card",
  "🧾": "receipt",
  "🅰️": "qr-code",
  "💬": "message-circle",
  "👛": "wallet",
};

/** 分类可选的图标。 */
export const CATEGORY_ICON_CHOICES: IconName[] = [
  "utensils", "coffee", "shopping-bag", "shopping-basket", "house", "train-front", "bus", "car", "fuel", "plane",
  "smartphone", "wifi", "zap", "droplets", "gamepad-2", "film", "music", "book-open", "graduation-cap", "pill",
  "heart-pulse", "dumbbell", "shirt", "baby", "dog", "gift", "hand-coins", "sparkles", "package", "briefcase",
  "trophy", "trending-up", "laptop", "piggy-bank", "landmark", "coins", "undo-2", "tag",
];

/** 把数据里存的图标（图标名或旧 emoji）解析成图标名。 */
export function resolveIcon(stored: string | undefined): IconName {
  if (stored && stored in ICONS) return stored as IconName;
  return (stored && LEGACY[stored]) || "package";
}

export type BadgeTone = "primary" | "income" | "neutral";

/** 圆形底色上的分类/账户图标。 */
export function IconBadge(props: { icon: string; tone?: BadgeTone; size?: "sm" | "md" }) {
  const tone = () => props.tone ?? "primary";
  const box = () => (props.size === "sm" ? "size-7" : "size-9");
  const bg = () => (tone() === "income" ? "bg-income-soft" : tone() === "neutral" ? "bg-muted" : "bg-primary-soft");
  return (
    <View class={`${box()} ${bg()} items-center justify-center rounded-full`}>
      <Icon
        name={resolveIcon(props.icon)}
        size={props.size === "sm" ? "xs" : "sm"}
        tone={tone() === "income" ? "income" : tone() === "neutral" ? "muted-foreground" : "primary-soft-foreground"}
      />
    </View>
  );
}
