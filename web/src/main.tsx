import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { PipOverlayApp } from './components/PipOverlayApp';
import './styles.css';
import './styles/design-system.css';

const mode = new URLSearchParams(window.location.search).get('mode');

createRoot(document.getElementById('root')!).render(
  <StrictMode>{mode === 'pip' ? <PipOverlayApp /> : <App />}</StrictMode>,
);
