import { useState } from "react";
import { Download, X } from "lucide-react";
import { usePWAInstall } from "../hooks/usePWAInstall";

interface PWAInstallButtonProps {
  disabled?: boolean;
}

export function PWAInstallButton({ disabled = false }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        disabled={disabled}
        onClick={() => void install()}
        className="h-9 px-3 rounded-lg bg-[#0F766E] hover:bg-[#115E59] text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
        title="Установить на ПК или телефон"
      >
        <Download className="w-4 h-4" />
        <span className="hidden sm:inline">Установить</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          disabled={disabled}
          onClick={() => setShowIOSGuide(true)}
          className="h-9 px-3 rounded-lg bg-[#F0FDFA] dark:bg-[#0D2926] hover:bg-[#CCFBF1] dark:hover:bg-[#134E4A] text-[#0F766E] dark:text-[#2DD4BF] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 disabled:cursor-not-allowed"
          title="Добавить на экран iPhone"
        >
          <Download className="w-4 h-4" />
          <span className="hidden sm:inline">На экран</span>
        </button>

        {showIOSGuide && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
            role="dialog"
            aria-modal="true"
          >
            <div className="bg-white dark:bg-[#171A21] dark:border dark:border-[#2A2F3A] w-full max-w-sm rounded-2xl p-5 shadow-xl space-y-4">
              <div className="flex items-start justify-between gap-3">
                <h3 className="text-base font-bold text-[#111827] dark:text-[#F3F4F6]">
                  Установка на iPhone / iPad
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="h-8 w-8 -mr-1 -mt-1 rounded-full hover:bg-[#F3F4F6] dark:hover:bg-[#232731] text-[#6B7280] dark:text-[#8B93A1] inline-flex items-center justify-center"
                  aria-label="Закрыть"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-sm text-[#4B5563] dark:text-[#C4CAD4] leading-relaxed">
                1. Нажмите кнопку <strong>«Поделиться»</strong> внизу экрана Safari.
                <br />
                2. Выберите <strong>«На экран “Домой”»</strong>.
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full h-11 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-sm font-bold"
              >
                Понятно
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}
