import { type JSX, Text, View } from "nsh";
import { Button } from "nsh/base";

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

export function Card(props: { title?: string; children?: JSX.Element }) {
  return (
    <View class="gap-3 rounded-(--radius) border border-border bg-card p-4">
      {props.title ? <Text class="text-base font-semibold text-card-foreground">{props.title}</Text> : null}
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

export function SecondaryButton(props: { label: string; onPress: () => void; testID?: string; disabled?: boolean; danger?: boolean }) {
  return (
    <Button
      testID={props.testID}
      onPress={props.onPress}
      disabled={props.disabled}
      class="items-center rounded-(--radius) border border-border px-3 py-2 active:bg-accent disabled:opacity-50"
    >
      <Text class={props.danger ? "text-sm text-destructive" : "text-sm text-foreground"}>{props.label}</Text>
    </Button>
  );
}

export const inputClass = "rounded-md border border-input bg-background px-3 py-2 text-foreground";
