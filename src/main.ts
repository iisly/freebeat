import './styles.css';
import { AudioEngine } from './audio/engine';
import { Store } from './state/store';
import { FreebeatApp } from './ui/app';

const mountEl = document.getElementById('app');
if (mountEl) {
  const store = new Store();
  const engine = new AudioEngine(() => store.getState());
  new FreebeatApp(mountEl, store, engine);
}
