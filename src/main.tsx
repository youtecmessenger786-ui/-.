import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

const root = createRoot(document.getElementById("root")!);
if (navigator.locks) {
  void navigator.locks.request("dnevnik-writer", {ifAvailable:true}, async lock => {
    if (!lock) {
      root.render(<main className="p-6">Лавка уже открыта. Закройте другую вкладку и обновите страницу.</main>);
      return;
    }
    root.render(<App />);
    await new Promise<void>(resolve => window.addEventListener("pagehide",()=>resolve(),{once:true}));
  });
  window.addEventListener("pageshow", e=>{ if(e.persisted) location.reload(); });
} else root.render(<App />);
