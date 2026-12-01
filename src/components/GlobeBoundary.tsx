import { Component, type ReactNode } from 'react';

// Never let a lazy bundle, WebGL setup or rendering error hide the test result.
export class GlobeBoundary extends Component<{ children: ReactNode }, { unavailable: boolean }> {
  state = { unavailable: false };

  static getDerivedStateFromError() {
    return { unavailable: true };
  }

  render() {
    if (this.state.unavailable) {
      return <p className="test-map-placeholder">The 3D map couldn’t load on this device.</p>;
    }
    return this.props.children;
  }
}
