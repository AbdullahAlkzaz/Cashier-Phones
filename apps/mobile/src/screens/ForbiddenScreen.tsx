import { FORBIDDEN_SCREEN_MESSAGE } from "../lib/errors";
import { Card, Screen, ScreenHeader, Subtitle } from "../components/ui";

export function ForbiddenScreen() {
  return (
    <Screen>
      <ScreenHeader icon="ban" title="غير مسموح" subtitle="لا تملك صلاحية الوصول" />
      <Card>
        <Subtitle>{FORBIDDEN_SCREEN_MESSAGE}</Subtitle>
      </Card>
    </Screen>
  );
}
