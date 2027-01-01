import React from 'react';
import ReactDOM from 'react-dom/client';
import { MobileApp } from './MobileApp';
import './mobile.css';

if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker?.register('./sw.js').catch(() => {});
  });
}

ReactDOM.createRoot(document.getElementById('mobile-root')!).render(
  <React.StrictMode>
    <MobileApp />
  </React.StrictMode>
);
