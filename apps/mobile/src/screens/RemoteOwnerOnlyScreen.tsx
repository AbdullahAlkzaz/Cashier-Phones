import { Button, Card, Screen, ScreenHeader, Subtitle } from "../components/ui";
import { useAuth } from "../state/AuthProvider";

export function RemoteOwnerOnlyScreen() {
  const { remoteOwnerOnlyMessage, clearRemoteOwnerOnly, logout } = useAuth();
  return (
    <Screen>
      <ScreenHeader icon="lock" title="وصول المالك فقط" subtitle="الاتصال البعيد مخصص للمالك" />
      <Card>
        <Subtitle>{remoteOwnerOnlyMessage ?? "هذا الوصول للمالك فقط"}</Subtitle>
        <Button label="حسنًا" onPress={clearRemoteOwnerOnly} tone="confirm" />
        <Button label="تسجيل الخروج" onPress={() => void logout()} tone="secondary" />
      </Card>
    </Screen>
  );
}
