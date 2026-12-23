import type { WorkerPayoutRecord } from '../types';

export function getWorkerPayoutBaseAmount(payout: WorkerPayoutRecord): number {
  return (
    payout.base_amount_cop ??
    Math.max(0, payout.amount_cop - (payout.tip_amount_cop ?? 0))
  );
}

export function countRegisteredWorkers(
  payouts: readonly WorkerPayoutRecord[]
): number {
  const registeredNames = new Set<string>();
  for (const payout of payouts) {
    const name = payout.worker_name.trim();
    if (name.length >= 2 && getWorkerPayoutBaseAmount(payout) > 0) {
      registeredNames.add(name.toLocaleLowerCase());
    }
  }
  return registeredNames.size;
}
