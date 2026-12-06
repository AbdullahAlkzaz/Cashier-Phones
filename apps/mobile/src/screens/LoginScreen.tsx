import { useRef, useState } from "react";
import { Alert, type TextInputInstance } from "react-native";
import { useAuth } from "../state/AuthProvider";
import { useConnection } from "../state/ConnectionProvider";
import { Button, Card, ErrorBanner, Field, Screen, ScreenHeader, Subtitle } from "../components/ui";

export function LoginScreen() {
  const auth = useAuth();
  const { mode } = useConnection();
  const tailscaleOnly = mode === "tailscale";
  const [secret, setSecret] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const secretRef = useRef<TextInputInstance>(null);

  const banner = error ?? auth.startupError;

  const submit = async () => {
    setError(null);
    setFieldError(null);
    if (!secret.trim()) {
      const msg = tailscaleOnly ? "أدخل كلمة سر المالك" : "أدخل رمز الدخول";
      setFieldError(msg);
      setError(msg);
      secretRef.current?.focus();
      return;
    }
    setBusy(true);
    try {
      await auth.login(secret);
    } catch (apiError) {
      const view = await auth.handleError(apiError);
      if (
        view.action === "pairing" ||
        view.action === "reenterKey" ||
        view.action === "clearSession"
      ) {
        return;
      }
      setError(view.message);
      secretRef.current?.focus();
    } finally {
      setBusy(false);
    }
  };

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
      <ScreenHeader icon="lock" title="تسجيل الدخول" subtitle="ادخل إلى حسابك للمتابعة" />
      <Card>
        <Subtitle>
          {tailscaleOnly
            ? "الاتصال عبر Tailscale مخصص للمالك فقط. أدخل كلمة سر المالك للمتابعة."
            : "استخدم رمز دخول الكاشير أو كلمة سر المالك. يتم تسجيل الخروج تلقائيًا بعد مدة عدم الاستخدام."}
        </Subtitle>
        <ErrorBanner
          message={banner ?? ""}
          onPress={() => secretRef.current?.focus()}
        />
        <Field
          label={tailscaleOnly ? "كلمة سر المالك" : "رمز الدخول"}
          value={secret}
          onChangeText={(value) => {
            setSecret(value);
            if (fieldError) setFieldError(null);
          }}
          placeholder={tailscaleOnly ? "كلمة سر المالك" : "رمز الدخول أو كلمة السر"}
          secureTextEntry
          error={fieldError}
          inputRef={secretRef}
        />
        <Button label="دخول" onPress={submit} loading={busy} tone="confirm" />
        <Button
          label="نسيان هذا الجهاز وإعادة الربط"
          onPress={forgetDevice}
          tone="secondary"
        />
      </Card>
    </Screen>
  );
}
