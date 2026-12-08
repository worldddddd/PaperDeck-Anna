import './polyfills';
import { render } from 'preact';
import { connectHost, getHost, preferModel } from './host/anna';
import { getState, init } from './store/app';
import { App } from './ui/App';
import './ui/styles.css';

async function boot() {
  const host = await connectHost();
  document.documentElement.dataset.mode = host.mode;
  await init().catch((e) => console.warn('[paperdeck] init', e));
  render(<App />, document.getElementById('app')!);
  // Debug/test hook (read-only snapshot of app state).
  (window as unknown as { __paperdeck: unknown }).__paperdeck = { getState, host: getHost, preferModel };
}

boot();
