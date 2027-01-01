import React from 'react';
import ReactDOM from 'react-dom/client';
import { installWebView2BridgeIfNeeded } from './bridge/webview2Bridge';
import { App } from './App';
import './styles/tokens.css';
import './styles/global.css';

installWebView2BridgeIfNeeded();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
