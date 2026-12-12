import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button } from './ui';

interface State {
  error: Error | null;
}

export default class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Unhandled UI error:', error, info);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="flex min-h-screen items-center justify-center p-6">
          <div className="max-w-md rounded-xl border border-rose-200 bg-surface p-6 shadow-sm">
            <h1 className="text-lg font-semibold text-rose-700 dark:text-rose-300">Something went wrong</h1>
            <p className="mt-2 text-sm text-slate-600">
              An unexpected error interrupted this page. Your saved progress is preserved.
            </p>
            <pre className="mt-3 max-h-32 overflow-auto rounded bg-slate-900 p-2.5 text-xs text-slate-100">
              {this.state.error.message}
            </pre>
            <div className="mt-4 flex gap-2">
              <Button onClick={() => window.location.reload()}>Reload page</Button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
