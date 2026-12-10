import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || 'An unexpected application error occurred.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[CLARIVO ErrorBoundary]:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#0B0C0E] px-6 text-[#F4F1EA]">
          <div className="w-full max-w-lg rounded-xl border border-[#2A2D36] bg-[#131519] p-6">
            <div className="flex items-center gap-3 text-[#D6B87C]">
              <AlertTriangle className="h-5 w-5 shrink-0" />
              <h1 className="font-display text-lg font-semibold">
                CLARIVO encountered an unexpected state
              </h1>
            </div>
            <p className="mt-3 text-sm leading-relaxed text-[#A3A9B5]">
              Your local workspace data remains safe. Reload the interface to continue.
            </p>
            {this.state.message && (
              <pre className="mt-3 max-h-32 overflow-auto rounded-lg border border-[#23262D] bg-[#0B0C0E] p-3 font-mono text-xs text-[#8C93A0]">
                {this.state.message}
              </pre>
            )}
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 inline-flex items-center gap-2 rounded-lg bg-[#D6B87C] px-4 py-2 text-xs font-semibold text-[#0B0C0E] hover:bg-[#E3C88E]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reload Workspace
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
