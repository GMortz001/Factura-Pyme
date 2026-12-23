import { useEffect, useState } from 'react';
import type { AlertBannerMessage } from '../types';
import {
  clearAllAlertBanners,
  dismissAlertBanner,
  subscribeAlertBanners,
} from '../utils/alerts';
import { IconAlert, IconBell, IconX } from './Icons';

export function AlertBannerStack() {
  const [banners, setBanners] = useState<readonly AlertBannerMessage[]>([]);

  useEffect(() => {
    return subscribeAlertBanners(setBanners);
  }, []);

  if (banners.length === 0) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="assertive"
      className="mx-auto max-w-7xl space-y-2 px-3 pt-3 sm:px-5"
    >
      {banners.map((banner) => (
        <div
          key={banner.id}
          className="pos-card animate-sheet overflow-hidden rounded-xl border-l-4 border-l-[#C83E2B]"
        >
          <div className="flex items-start justify-between gap-3 p-3.5 sm:p-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 rounded-lg bg-[#FDF2F0] px-2.5 py-0.5 text-xs font-bold text-[#C83E2B]">
                  <IconBell width={13} height={13} />
                  <span>Nueva comanda</span>
                </span>
                <p className="text-base font-bold text-[#111827]">
                  {banner.title}
                </p>
              </div>
              <p className="text-sm font-medium text-[#6B7280]">
                {banner.subtitle}
              </p>
              {banner.crossStationWarning && (
                <p className="inline-flex items-center gap-1.5 rounded-lg bg-[#B91C1C] px-2.5 py-1 text-xs font-bold uppercase text-white">
                  <IconAlert width={14} height={14} />
                  <span>{banner.crossStationWarning.replace(/^⚠️\s*/, '')}</span>
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={() => dismissAlertBanner(banner.id)}
              className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] text-[#6B7280] hover:bg-[#E5E7EB] hover:text-[#111827]"
              aria-label="Cerrar alerta"
            >
              <IconX width={18} height={18} />
            </button>
          </div>
        </div>
      ))}

      {banners.length > 1 && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={clearAllAlertBanners}
            className="text-xs font-semibold text-[#C83E2B] underline"
          >
            Cerrar todas ({banners.length})
          </button>
        </div>
      )}
    </div>
  );
}
