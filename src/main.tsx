import { Component, StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import '@fontsource/instrument-sans/latin-400.css';
import '@fontsource/instrument-sans/latin-500.css';
import '@fontsource/instrument-sans/latin-600.css';
import '@fontsource/geist-mono/latin-400.css';
import '@fontsource/geist-mono/latin-500.css';
import './styles.css';

/** If anything crashes while drawing, show what happened and a way out (public/boot-check.js) instead of a blank page. */
class Crash extends Component<{ children: ReactNode }, { error: string | null }> {
  state = { error: null as string | null };
  static getDerivedStateFromError(e: unknown) {
    return { error: String((e as Error)?.message || e) };
  }
  componentDidUpdate() {
    if (this.state.error) (window as unknown as { __showBootProblem?: (m: string) => void }).__showBootProblem?.(this.state.error);
  }
  componentDidMount() {
    this.componentDidUpdate();
  }
  render() {
    return this.state.error ? null : this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Crash><App /></Crash>
  </StrictMode>,
);

// Offline support for the real deployment (not the single-file demo build).
if (import.meta.env.PROD && import.meta.env.MODE !== 'demo' && 'serviceWorker' in navigator && location.protocol === 'https:') {
  window.addEventListener('load', () => void navigator.serviceWorker.register('/sw.js'));
}
