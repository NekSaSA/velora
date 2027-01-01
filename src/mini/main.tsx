import React from 'react';
import ReactDOM from 'react-dom/client';
import { installMiniWebView2BridgeIfNeeded } from '../bridge/miniWebview2Bridge';
import { MiniApp } from './MiniApp';
import './mini.css';

installMiniWebView2BridgeIfNeeded();

ReactDOM.createRoot(document.getElementById('mini-root')!).render(
  <React.StrictMode>
    <MiniApp />
  </React.StrictMode>
);
