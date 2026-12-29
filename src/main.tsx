import {createRoot} from 'react-dom/client';
import {restoreShop} from './utils/lastShop';
import './index.css';

const root = createRoot(document.getElementById("root")!);
async function start() {
  try {
    await restoreShop();
    const {profile,savedOwner} = await import("./utils/shopProfile");
    if (!profile.account) {
      const {DriveSyncModal} = await import("./components/DriveSyncModal");
      root.render(<DriveSyncModal isOpen requiredLogin isSynced={false}
        isInviteFlow={new URLSearchParams(location.search).get("invite")==="1"}
        onClose={()=>{}}
        onConnectionChange={()=>{ if (savedOwner()) location.reload(); }} />);
      return;
    }
    const {default:App} = await import("./App.tsx");
    root.render(<App />);
  } catch {
    root.render(<main className="p-6">Не удалось открыть лавку. Не очищайте данные приложения. <button onClick={()=>location.reload()}>Повторить</button></main>);
  }
}
if (navigator.locks) {
  void navigator.locks.request("dnevnik-writer", {ifAvailable:true}, async lock => {
    if (!lock) {
      root.render(<main className="p-6">Лавка уже открыта. Закройте другую вкладку и обновите страницу.</main>);
      return;
    }
    await start();
    await new Promise<void>(resolve => window.addEventListener("pagehide",()=>resolve(),{once:true}));
  });
  window.addEventListener("pageshow", e=>{ if(e.persisted) location.reload(); });
} else void start();
