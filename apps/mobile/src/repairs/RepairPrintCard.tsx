import { StyleSheet, View } from "react-native";
import { Icon } from "../components/Icon";
import { AppText, Button, Card, SectionHeader, colors } from "../components/ui";
import { spacing, typeScale } from "../theme";
import { repairPrintButtonLabel, repairPrintStatusLine, type RepairPrintKind } from "./repairPrint";
import type { RepairPrinter } from "./useRepairPrint";

const KINDS: ReadonlyArray<{ kind: RepairPrintKind; icon: string }> = [
  { kind: "receipt", icon: "receipt" },
  { kind: "sticker", icon: "tag" },
];

const TONE: Record<"info" | "ok" | "warn" | "error", { icon: string; color: string }> = {
  info: { icon: "printer", color: colors.brand },
  ok: { icon: "circle-check", color: colors.green },
  warn: { icon: "triangle-alert", color: colors.amber },
  error: { icon: "circle-alert", color: colors.red },
};

/** Receipt and sticker printing for one ticket: the status of each print and a (re)print button. */
export function RepairPrintCard({ printer }: { printer: RepairPrinter }) {
  return (
    <Card>
      <SectionHeader title="الطباعة" />
      {KINDS.map(({ kind }) => {
        const line = repairPrintStatusLine(kind, printer.states[kind]);
        if (!line) return null;
        const tone = TONE[line.tone];
        return (
          <View key={kind} style={styles.line}>
            <Icon name={tone.icon} size={18} color={tone.color} />
            <AppText style={[styles.lineText, { color: tone.color }]}>{line.text}</AppText>
          </View>
        );
      })}
      {KINDS.map(({ kind, icon }) => {
        const status = printer.states[kind].status;
        return (
          <Button
            key={kind}
            label={repairPrintButtonLabel(kind, status)}
            icon={icon}
            tone="secondary"
            loading={status === "printing"}
            disabled={status === "printing"}
            onPress={() => void printer.print(kind)}
          />
        );
      })}
    </Card>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm },
  lineText: { flex: 1, ...typeScale.body },
});
