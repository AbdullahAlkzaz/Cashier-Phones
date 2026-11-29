import { Component, type ErrorInfo, type ReactNode } from "react";

type State = { failed: boolean; retryKey: number };

/** Keeps an unexpected render error inside the page area instead of a blank app. */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { failed: false, retryKey: 0 };

  static getDerivedStateFromError(): Partial<State> {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[Cashier UI] page render failed", error, info.componentStack);
  }

  private retry = () => {
    this.setState((state) => ({ failed: false, retryKey: state.retryKey + 1 }));
  };

  render() {
    if (this.state.failed) {
      return (
        <div
          role="alert"
          className="mx-auto max-w-lg rounded-2xl border border-red-200 bg-red-50 p-6 text-center text-red-800"
        >
          <p className="text-lg font-bold">حدث خطأ في عرض الصفحة</p>
          <p className="mt-2 text-sm">لم يتم تحميل الصفحة بشكل كامل. حاول مرة أخرى.</p>
          <button
            type="button"
            onClick={this.retry}
            className="mt-4 rounded-xl bg-brand px-4 py-2 text-sm font-semibold text-white"
          >
            إعادة المحاولة
          </button>
        </div>
      );
    }
    return <div key={this.state.retryKey}>{this.props.children}</div>;
  }
}
