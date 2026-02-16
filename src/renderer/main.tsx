import React from 'react';
import ReactDOM from 'react-dom/client';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ChatView } from './views/ChatView';
import { SettingsView } from './views/SettingsView';
import './styles.css';

function applyTheme(theme: 'dark' | 'light') {
  document.documentElement.setAttribute('data-theme', theme);
}

function AppRouter() {
  React.useEffect(() => {
    let cancelled = false;

    const syncTheme = async () => {
      try {
        const settings = await window.api.getSettings();
        if (!cancelled) {
          applyTheme(settings.theme);
        }
      } catch {
        if (!cancelled) {
          applyTheme('dark');
        }
      }
    };

    void syncTheme();

    const onFocus = () => {
      void syncTheme();
    };
    window.addEventListener('focus', onFocus);

    return () => {
      cancelled = true;
      window.removeEventListener('focus', onFocus);
    };
  }, []);

  return (
    <HashRouter>
      <Routes>
        <Route path="/chat" element={<ChatView />} />
        <Route path="/settings" element={<SettingsView />} />
        <Route path="*" element={<Navigate to="/chat" replace />} />
      </Routes>
    </HashRouter>
  );
}

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <AppRouter />
  </React.StrictMode>
);
