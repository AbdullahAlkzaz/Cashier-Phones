import { useRef, useState } from "react";
import type { TextInputInstance } from "react-native";
import { useAuth } from "../state/AuthProvider";
import { useFeedback } from "../ui/FeedbackProvider";
import { useConnection } from "../state/ConnectionProvider";
import { getLoginCopy } from "../lib/loginCopy";
import { formatDiagnosticLine } from "../lib/remoteDiagnostic";
import { colors, spacing, typeScale } from "../theme";
import { AppText, Button, Card, ErrorBanner, Field, Screen, ScreenHeader, Subtitle } from "../components/ui";

export function LoginScreen() {
  const auth = useAuth();
  const { confirm: confirmDialog } = useFeedback();
  const { mode, refresh } = useConnection();
  const copy = getLoginCopy(mode);
  const [secret, setSecret] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [searching, setSearching] = useState(false);
  const secretRef = useRef<TextInputInstance>(null);

  const banner = error ?? auth.startupError;
  // Dev builds only: stage · code · status. No token, URL or message content.
  const diagnosticLine = formatDiagnosticLine(auth.diagnostic);

  const submit = async () => {
    setError(null);
    setFieldError(null);
    if (!secret.trim()) {
      setFieldError(copy.emptyMessage);
      setError(copy.emptyMessage);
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
      // REMOTE_ACTION_BLOCKED is shown only after an actual owner session (not on login screen).
      if ((apiError as { code?: string })?.code === "REMOTE_ACTION_BLOCKED") return;
      setError(view.message);
      secretRef.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  const searchAgain = async () => {
    setSearching(true);
    try {
      await refresh();
    } finally {
      setSearching(false);
    }
  };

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
      <ScreenHeader icon="lock" title="تسجيل الدخول" subtitle="ادخل إلى حسابك للمتابعة" />
      <Card>
        <Subtitle>{copy.subtitle}</Subtitle>
        <ErrorBanner
          message={banner ?? ""}
          onPress={() => secretRef.current?.focus()}
        />
        {diagnosticLine ? (
          <AppText style={{ color: colors.muted, fontSize: typeScale.caption.fontSize, marginTop: spacing.xs }}>
            {diagnosticLine}
          </AppText>
        ) : null}
        <Field
          label={copy.label}
          value={secret}
          onChangeText={(value) => {
            setSecret(value);
            if (fieldError) setFieldError(null);
          }}
          placeholder={copy.placeholder}
          secureTextEntry
          error={fieldError}
          inputRef={secretRef}
        />
        <Button label="دخول" onPress={submit} loading={busy} tone="confirm" />
        {mode === "none" ? (
          <Button
            label="إعادة البحث عن جهاز الكاشير"
            onPress={() => void searchAgain()}
            loading={searching}
            tone="secondary"
          />
        ) : null}
        <Button
          label="نسيان هذا الجهاز وإعادة الربط"
          onPress={forgetDevice}
          tone="secondary"
        />
      </Card>
    </Screen>
  );
}
