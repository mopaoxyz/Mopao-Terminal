import { Component, type ReactNode } from "react";

/** Without this, one error while drawing leaves the whole screen blank. */
export class CrashGuard extends Component<{ children: ReactNode; fallback?: ReactNode; resetKey?: string }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidUpdate(previous: { resetKey?: string }) {
    if (this.state.failed && previous.resetKey !== this.props.resetKey) this.setState({ failed: false });
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return this.props.fallback ?? (
      <div style={{ minHeight: "60vh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 14, padding: 24, textAlign: "center" }}>
        <p>This page did not load. Check your connection and try again.</p>
        <button type="button" onClick={() => window.location.reload()} style={{ border: 0, borderRadius: 99, padding: "10px 22px", background: "#f07a2a", color: "#fff", fontWeight: 600 }}>Reload</button>
      </div>
    );
  }
}
