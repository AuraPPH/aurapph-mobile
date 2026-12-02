import { Component, type ReactNode } from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
}

/**
 * Last-resort guard for field use: if anything throws, show a clear restart
 * screen instead of a blank page. The numeric ledger in local storage is
 * not touched by this boundary.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(): void {
    // No network reporting by design (offline app, no INTERNET permission).
  }

  render(): ReactNode {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="min-h-screen bg-[#F4F2EC] text-[#141716] flex items-center justify-center px-5">
        <div className="max-w-[420px] border border-[#141716] bg-[#F4F2EC] p-6">
          <p className="font-mono text-[11px] tracking-[0.14em] uppercase text-[#B81D24]">
            AuraPPH · Error
          </p>
          <h1 className="font-serif text-3xl leading-tight mt-2">
            Something went wrong. Use clinical judgement and weigh pads.
          </h1>
          <p className="text-sm text-[#525855] leading-relaxed mt-3">
            कुछ गड़बड़ हुई। क्लिनिकल निर्णय का उपयोग करें और पैड तौलें। Restart the app to
            continue; your numeric ledger entries stay on this phone.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-5 w-full min-h-[52px] border border-[#141716] bg-[#141716] text-[#F4F2EC] font-mono text-xs font-semibold uppercase"
          >
            Restart app · ऐप फिर शुरू करें
          </button>
        </div>
      </div>
    );
  }
}
