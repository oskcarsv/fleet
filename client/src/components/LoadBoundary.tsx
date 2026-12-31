import { Component, Suspense, type ReactNode } from "react";
import { Loading } from "./Loading";

/**
 * For parts that load on first use. After an update their old files may be
 * gone, and without this React would take down the whole page, with the
 * screen or shell that is open in it.
 */
export class LoadBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return <Suspense fallback={<Loading />}>{this.props.children}</Suspense>;
    return (
      <section className="panel" role="alert">
        <p>This part did not load. Fleet may have been updated. Reloading ends an open screen or shell.</p>
        <button className="secondary" onClick={() => location.reload()}>
          Reload Fleet
        </button>
      </section>
    );
  }
}
