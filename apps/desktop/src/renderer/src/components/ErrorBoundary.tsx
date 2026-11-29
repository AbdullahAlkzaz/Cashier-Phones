import { Component, type ErrorInfo, type ReactNode } from "react";

type State = { failed: boolean };

type Props = {
  children: ReactNode;
  /** Used at the app root: a full reload clears a broken render tree. */
  retryLabel?: string;
  onRetry?: () => void;
};

/** Keeps an unexpected render error inside the page area instead of a blank app. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[Cashier UI] page render failed", error, info.componentStack);
  }

  private retry = () => {
    if (this.props.onRetry) {
      this.props.onRetry();
      return;
    }
    this.setState({ failed: false });
  };

  render() {
    if (this.state.failed) {
      return (
        <div
          role="alert"
          className="mx-auto flex min-h-screen max-w-lg flex-col items-center justify-center rounded-2xl border border-red-200 bg-red-50 p-6 text-center text-red-800"
        >
          <p className="text-lg font-bold">حدث خطأ في عرض الصفحة</p>
          <p className="mt-2 text-sm">لم يتم تحميل الصفحة بشكل كامل. حاول مرة أخرى.</p>
          <button
            type="button"
            onClick={this.retry}
            className="mt-4 rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white"
          >
            {this.props.retryLabel ?? "إعادة المحاولة"}
          </button>
        </div>
      );
    }
    // No wrapper element: the normal tree keeps its original height chain.
    return this.props.children;
  }
}
