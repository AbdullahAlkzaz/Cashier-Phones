import { StyleSheet } from "react-native";
import { useAuth } from "../state/AuthProvider";
import { AppText, Button, Card, Screen, Subtitle, Title } from "../components/ui";
import { colors, spacing } from "../theme";
import { useFeedback } from "../ui/FeedbackProvider";

function roleLabel(role: string | undefined): string {
  if (role === "owner") return "مالك";
  if (role === "cashier") return "كاشير";
  if (role === "technician") return "فني صيانة";
  return role || "مستخدم";
}

export function AccountScreen() {
  const auth = useAuth();
  const user = auth.me?.user;
  const { confirm: confirmDialog } = useFeedback();

  const forgetDevice = async () => {
    const ok = await confirmDialog({
      title: "نسيان هذا الجهاز",
      message: "سيتم مسح بيانات الربط والعودة لشاشة الربط.",
      confirmLabel: "نسيان الجهاز",
      cancelLabel: "إلغاء",
      tone: "danger",
    });
    if (!ok) return;
    await auth.forgetDevice();
  };

  return (
    <Screen>
      <AppText style={{ color: colors.muted, fontSize: 13, lineHeight: 18, fontWeight: "500" }}>بيانات الحساب والجهاز</AppText>
      <Card>
        <Title>{user?.name ?? "مستخدم"}</Title>
        <Subtitle>الدور: {roleLabel(user?.role)}</Subtitle>
      </Card>
      <Card>
        <AppText style={styles.sectionLabel}>إعدادات الاتصال</AppText>
        <Subtitle>يمكنك نسيان هذا الجهاز والعودة لشاشة الربط عند الحاجة.</Subtitle>
        <Button label="نسيان هذا الجهاز" onPress={() => void forgetDevice()} tone="secondary" />
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  sectionLabel: { color: colors.muted, fontSize: 12, fontWeight: "700" },
});
