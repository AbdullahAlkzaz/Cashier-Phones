import { Alert, StyleSheet } from "react-native";
import { useAuth } from "../state/AuthProvider";
import { AppText, Button, Card, Screen, ScreenHeader, Subtitle, Title } from "../components/ui";
import { colors, spacing } from "../theme";

function roleLabel(role: string | undefined): string {
  if (role === "owner") return "مالك";
  if (role === "cashier") return "كاشير";
  if (role === "technician") return "فني صيانة";
  return role || "مستخدم";
}

export function AccountScreen() {
  const auth = useAuth();
  const user = auth.me?.user;

  const forgetDevice = () => {
    Alert.alert(
      "نسيان هذا الجهاز",
      "سيتم مسح بيانات الربط والعودة لشاشة الربط.",
      [
        { text: "إلغاء", style: "cancel" },
        {
          text: "نسيان الجهاز",
          style: "destructive",
          onPress: () => void auth.forgetDevice(),
        },
      ],
    );
  };

  return (
    <Screen>
      <ScreenHeader icon="●" title="حسابي" subtitle="بيانات الحساب والجهاز" />
      <Card>
        <Title>{user?.name ?? "مستخدم"}</Title>
        <Subtitle>الدور: {roleLabel(user?.role)}</Subtitle>
      </Card>
      <Card>
        <AppText style={styles.sectionLabel}>إعدادات الاتصال</AppText>
        <Subtitle>يمكنك نسيان هذا الجهاز والعودة لشاشة الربط عند الحاجة.</Subtitle>
        <Button label="نسيان هذا الجهاز" onPress={forgetDevice} tone="secondary" />
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  sectionLabel: { color: colors.muted, fontSize: 12, fontWeight: "700", textAlign: "right" },
});
