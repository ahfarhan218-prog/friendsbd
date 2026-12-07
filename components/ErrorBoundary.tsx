import React, { ErrorInfo, ReactNode } from 'react';
// TEMP-DIAG (2026-12-07): display the stored profile field-type map in
// the fallback (see utils/profileDiag.ts). Remove with the diagnostic.
import { readDiag, diagLines } from '../utils/profileDiag';

interface Props {
  children?: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
}

// FIX-02: a render crash used to blank the whole page (white screen, no
// message) on every route without a boundary. The fallback is now a
// user-facing card — a plain message, a Back button and a Try again
// button — never a white page and never a raw stack dump as the UI.
// Technical detail is kept behind a <details> for debugging.
export class ErrorBoundary extends React.Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
    errorInfo: null
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error, errorInfo: null };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Uncaught error:', error, errorInfo);
    (this as any).setState({ error, errorInfo });
  }

  private handleRetry = () => {
    this.setState({ hasError: false, error: null, errorInfo: null });
  };

  private handleBack = () => {
    window.history.back();
  };

  public render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#f0f7ff] flex items-center justify-center p-4 sm:p-6">
          <div className="w-full max-w-md bg-white border border-[#cfe0f5] rounded-[2rem] p-4 sm:p-8 shadow-xl text-center space-y-4">
            <span className="text-5xl block">😕</span>
            <h2 className="text-xl font-black text-slate-900">Something went wrong here</h2>
            <p className="text-sm text-slate-500 leading-relaxed">
              This page ran into a problem and couldn&apos;t load. Your account
              and the rest of the site are fine — try again, or go back.
            </p>
            <div className="flex flex-col sm:flex-row gap-3 pt-2">
              <button
                onClick={this.handleBack}
                className="flex-1 px-5 py-3 bg-white border border-[#cfe0f5] text-slate-700 font-bold rounded-2xl text-sm hover:bg-[#f0f7ff] transition-all"
              >
                ← Back
              </button>
              <button
                onClick={this.handleRetry}
                className="flex-1 px-5 py-3 bg-[#2563eb] hover:bg-[#1d4ed8] text-white font-bold rounded-2xl text-sm shadow-lg transition-all"
              >
                Try again
              </button>
            </div>
            {this.state.error && (
              <details className="text-left pt-2">
                <summary className="text-xs text-slate-400 font-bold cursor-pointer">Technical details</summary>
                <pre className="mt-2 overflow-x-auto bg-[#f0f7ff] p-3 rounded-xl text-xs text-slate-600 whitespace-pre-wrap break-words">
                  {this.state.error.toString()}
                  {this.state.errorInfo?.componentStack || ''}
                </pre>
              </details>
            )}
            {/* TEMP-DIAG: the stored profile field-type map, captured
                before the render that threw (window + localStorage).
                The fallback is outside the crashing tree, so this renders
                even when the profile does. Remove with the diagnostic. */}
            {(() => {
              const lines = diagLines(readDiag());
              if (!lines.length) return null;
              return (
                <details className="text-left pt-2" open>
                  <summary className="text-xs text-slate-400 font-bold cursor-pointer">TEMP-DIAG field types (temporary diagnostic)</summary>
                  <pre className="mt-2 overflow-x-auto bg-[#f0f7ff] p-3 rounded-xl text-xs text-slate-600 whitespace-pre-wrap break-words">
                    {lines.join('\n')}
                  </pre>
                </details>
              );
            })()}
          </div>
        </div>
      );
    }

    return (this as any).props.children;
  }
}
