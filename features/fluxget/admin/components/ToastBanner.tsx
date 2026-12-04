import { Check } from 'lucide-react';

export function ToastBanner({ message }: { message: string | null }) {
  return (
    <div
      className="pointer-events-none fixed inset-x-3 bottom-5 z-50 flex justify-center"
      role="status"
      aria-live="polite"
    >
      {message && (
        <div
          className="fx-rise flex items-center gap-2.5 rounded-full py-2.5 pl-2.5 pr-4 text-[13.5px] font-semibold"
          style={{
            background: 'var(--pill)',
            color: 'var(--onpill)',
            fontFamily: 'Urbanist, sans-serif',
          }}
        >
          <span
            className="grid h-[22px] w-[22px] place-items-center rounded-full"
            style={{ background: 'var(--onpill)', color: 'var(--pill)' }}
          >
            <Check size={13} aria-hidden="true" />
          </span>
          {message}
        </div>
      )}
    </div>
  );
}
