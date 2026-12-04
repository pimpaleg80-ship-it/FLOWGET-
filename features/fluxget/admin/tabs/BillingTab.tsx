import type { AdminSnapshot, PlanName } from '../../shared/types/admin.ts';
import { inr, sizeOf } from '../../shared/utils/format.ts';
import { AdminPane } from '../components/AdminPane.tsx';
import { PLANS_ORDER } from '../data/seedData.ts';

interface BillingTabProps {
  snapshot: AdminSnapshot;
  onChangePlanConfig: (plan: PlanName, field: 'price' | 'cap', value: number) => void;
  onRequestRefund: (txnId: string, userName: string, amount: number) => void;
}

const TH =
  'whitespace-nowrap border-b border-[var(--line)] px-3.5 py-2.5 text-left text-xs font-semibold fx-m';
const TD = 'whitespace-nowrap px-3.5 py-2.5';

export function BillingTab({ snapshot, onChangePlanConfig, onRequestRefund }: BillingTabProps) {
  const { users, plans, txns } = snapshot;
  const collected = txns.filter((t) => !t.refunded).reduce((sum, t) => sum + t.amount, 0);
  const refundedCount = txns.filter((t) => t.refunded).length;

  return (
    <div className="grid gap-4">
      <div className="grid gap-4 md:grid-cols-3">
        {PLANS_ORDER.map((planName) => {
          const userCount = users.filter((u) => u.plan === planName).length;
          return (
            <AdminPane key={planName} title={planName} subtitle={`${userCount} users on this plan`}>
              <div className="grid gap-3">
                <label className="grid gap-1.5">
                  <span className="fx-m text-[12.5px] font-semibold">Price per month (₹)</span>
                  <input
                    className="fx-in"
                    type="number"
                    min={0}
                    disabled={planName === 'Free'}
                    value={plans[planName].price}
                    onChange={(e) => onChangePlanConfig(planName, 'price', Number(e.target.value))}
                  />
                </label>
                <label className="grid gap-1.5">
                  <span className="fx-m text-[12.5px] font-semibold">Storage limit (MB)</span>
                  <input
                    className="fx-in"
                    type="number"
                    min={50}
                    value={plans[planName].cap}
                    onChange={(e) => onChangePlanConfig(planName, 'cap', Number(e.target.value))}
                  />
                </label>
                <p className="fx-f text-xs">
                  Limit is {sizeOf(plans[planName].cap)}. Changes apply to everyone on {planName}{' '}
                  straight away.
                </p>
              </div>
            </AdminPane>
          );
        })}
      </div>

      <AdminPane title="Payments" subtitle={`${inr(collected)} collected, ${refundedCount} refunded`}>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[13.5px]">
            <thead>
              <tr>
                <th className={TH}>User</th>
                <th className={TH}>Plan</th>
                <th className={TH}>Date</th>
                <th className={`${TH} text-right`}>Amount</th>
                <th className={TH}>Status</th>
                <th className={TH}>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {txns.map((t) => (
                <tr key={t.id} className="fx-row border-b border-[var(--line)] last:border-b-0">
                  <td className={`${TD} font-semibold`}>{t.user}</td>
                  <td className={TD}>{t.plan}</td>
                  <td className={`${TD} fx-m`}>{t.date}</td>
                  <td className={`${TD} text-right font-semibold`}>{inr(t.amount)}</td>
                  <td className={TD}>
                    <span
                      className="text-[12.5px] font-semibold"
                      style={{ color: t.refunded ? 'var(--down)' : 'var(--up)' }}
                    >
                      {t.refunded ? 'Refunded' : 'Paid'}
                    </span>
                  </td>
                  <td className={`${TD} text-right`}>
                    <button
                      type="button"
                      className="fx-btn fx-sm"
                      disabled={t.refunded}
                      onClick={() => onRequestRefund(t.id, t.user, t.amount)}
                    >
                      Refund
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </AdminPane>
    </div>
  );
}
