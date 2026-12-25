import { useEffect, useState } from "react";
import { WifiOff } from "lucide-react";

export function OfflineIndicator() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== "undefined" ? navigator.onLine : true
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  if (isOnline) return null;

  return (
    <div className="bg-[#FEF3C7] dark:bg-[#2E2209] border-b border-[#FCD34D] dark:border-[#78520F] text-[#92400E] dark:text-[#FCD34D] px-3 py-1.5 text-xs font-semibold flex items-center justify-center gap-1.5">
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span>Нет сети — учёт работает локально (ИИ недоступен)</span>
    </div>
  );
}
