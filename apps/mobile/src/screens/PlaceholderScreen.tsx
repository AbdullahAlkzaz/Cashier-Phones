import { Card, EmptyState, Screen, ScreenHeader } from "../components/ui";

export function PlaceholderScreen({ title }: { title: string }) {
  return (
    <Screen>
      <ScreenHeader icon="sparkles" title={title} subtitle="هذه الشاشة قيد التجهيز" />
      <Card>
        <EmptyState message="قريبًا" />
      </Card>
    </Screen>
  );
}
