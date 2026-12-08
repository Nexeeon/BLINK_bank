export const APP_TIMEZONE = 'Asia/Jakarta';

export const ALLOWED_DUE_DAYS = [1, 5, 10, 15, 20, 25] as const;
export type AllowedDueDay = (typeof ALLOWED_DUE_DAYS)[number];

export type CreditAccountStatus = 'ACTIVE' | 'BLOCKED';
export type CreditBillStatus = 'OPEN' | 'PAID' | 'MISSED';
export type BlockEligibilityStatus = 'CURRENT' | 'OVERDUE' | 'ELIGIBLE_FOR_BLOCK' | 'BLOCKED';

export interface CreditAccountEntity {
  id: string;
  application_id: string | null;
  user_id: string | null;
  borrower_name: string;
  loan_amount: number;
  tenor_months: number;
  monthly_installment: number;
  due_day: AllowedDueDay;
  due_day_locked: boolean;
  is_monitored: boolean;
  account_status: CreditAccountStatus;
  blocked_at: string | null;
  blocked_by: string | null;
  block_reason: string | null;
  created_at: string;
}

export interface CreditBillEntity {
  id: string;
  credit_account_id: string;
  billing_month: string; // YYYY-MM
  due_date: string; // YYYY-MM-DD
  amount: number;
  status: CreditBillStatus;
  paid_at: string | null;
  created_at: string;
}

export interface AuditLogEntity {
  id: string;
  action: 'TOGGLE_MONITORING' | 'BLOCK_ACCOUNT' | 'PAY_BILL' | 'CREATE_CREDIT_ACCOUNT';
  actor_id: string;
  target_id: string;
  reason: string;
  created_at: string;
}

export interface BillingSummary {
  oldestUnpaidBill: CreditBillEntity | null;
  currentMonthBill: CreditBillEntity | null;
  blockThresholdDate: string | null; // D_0 + 3 calendar months
  overdueDays: number;
  eligibility: BlockEligibilityStatus;
}

export interface ActionResult<T = unknown> {
  status: 200 | 403 | 422;
  ok: boolean;
  message: string;
  data?: T;
}

export function isValidDueDay(day: number): day is AllowedDueDay {
  return (ALLOWED_DUE_DAYS as readonly number[]).includes(day);
}

/**
 * Format Date UTC/instant into YYYY-MM-DD in Asia/Jakarta timezone.
 */
export function formatDateInJakarta(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: APP_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const year = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

export function formatIsoDateId(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return isoDate;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function getDaysInMonth(year: number, month1Based: number): number {
  return new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
}

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function buildDateString(year: number, month1Based: number, day: number): string {
  const maxDay = getDaysInMonth(year, month1Based);
  const clamped = Math.min(Math.max(1, day), maxDay);
  return `${year}-${pad2(month1Based)}-${pad2(clamped)}`;
}

/**
 * Adds N calendar months to a YYYY-MM-DD date with end-of-month clamping.
 */
export function addCalendarMonths(isoDate: string, monthsToAdd: number): string {
  const [year, month, day] = isoDate.split('-').map(Number);
  const totalZeroBasedMonths = year * 12 + (month - 1) + monthsToAdd;
  const targetYear = Math.floor(totalZeroBasedMonths / 12);
  const targetMonth = (totalZeroBasedMonths % 12) + 1;
  return buildDateString(targetYear, targetMonth, day);
}

/**
 * Returns difference in whole calendar days: (laterIso - earlierIso).
 */
export function diffCalendarDays(laterIso: string, earlierIso: string): number {
  const [y1, m1, d1] = laterIso.split('-').map(Number);
  const [y2, m2, d2] = earlierIso.split('-').map(Number);
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((t1 - t2) / (1000 * 60 * 60 * 24));
}

/**
 * Computes the first billing cycle month & due_date given server todayIso and chosen due_day.
 * If today's day-of-month <= due_day, first bill falls in current month; otherwise next month.
 */
export function computeFirstBillingCycle(
  todayIso: string,
  dueDay: AllowedDueDay
): { billing_month: string; due_date: string } {
  const [year, month, day] = todayIso.split('-').map(Number);
  if (day <= dueDay) {
    return {
      billing_month: `${year}-${pad2(month)}`,
      due_date: buildDateString(year, month, dueDay),
    };
  }
  const nextMonthDate = addCalendarMonths(`${year}-${pad2(month)}-01`, 1);
  const [ny, nm] = nextMonthDate.split('-').map(Number);
  return {
    billing_month: `${ny}-${pad2(nm)}`,
    due_date: buildDateString(ny, nm, dueDay),
  };
}

/**
 * Computes the active monthly due date for the current month of `todayIso`.
 */
export function getDueDateForMonth(billingMonth: string, dueDay: number): string {
  const [year, month] = billingMonth.split('-').map(Number);
  return buildDateString(year, month, dueDay);
}

/**
 * Evaluates a single bill's payment eligibility against authoritative server todayIso (YYYY-MM-DD).
 */
export function evaluateBillPaymentWindow(
  account: Pick<CreditAccountEntity, 'account_status' | 'block_reason'>,
  bill: Pick<CreditBillEntity, 'status' | 'due_date' | 'billing_month'>,
  todayIso: string
): { canPay: boolean; httpStatus: 200 | 403 | 422; reason: string } {
  if (account.account_status === 'BLOCKED') {
    return {
      canPay: false,
      httpStatus: 403,
      reason: account.block_reason
        ? `Akun fasilitas kredit sedang diblokir (${account.block_reason}). Hubungi Analis / Admin BLINK untuk penyelesaian.`
        : 'Akun fasilitas kredit sedang diblokir. Hubungi Analis / Admin BLINK untuk penyelesaian.',
    };
  }

  if (bill.status === 'PAID') {
    return {
      canPay: false,
      httpStatus: 422,
      reason: `Tagihan bulan ${bill.billing_month} sudah lunas.`,
    };
  }

  const billMonth = bill.billing_month;
  const currentMonth = todayIso.slice(0, 7);

  if (todayIso > bill.due_date || billMonth < currentMonth || bill.status === 'MISSED') {
    return {
      canPay: false,
      httpStatus: 422,
      reason: `Pembayaran mandiri ditutup karena telah melewati tanggal tenggat (${formatIsoDateId(
        bill.due_date
      )}). Silakan hubungi Admin/Analis Kredit BLINK untuk penyelesaian tunggakan.`,
    };
  }

  return {
    canPay: true,
    httpStatus: 200,
    reason: `Dapat dibayar hingga ${formatIsoDateId(bill.due_date)} pukul 23:59 WIB.`,
  };
}

/**
 * Evaluates overdue duration, D_0 + 3 calendar months threshold, and manual block eligibility.
 * Note: Never auto-blocks. Crossing T_block only marks ELIGIBLE_FOR_BLOCK.
 */
export function evaluateCreditAccountStatus(
  account: CreditAccountEntity,
  bills: CreditBillEntity[],
  todayIso: string
): BillingSummary {
  const accountBills = bills
    .filter((b) => b.credit_account_id === account.id)
    .sort((a, b) => a.due_date.localeCompare(b.due_date));

  const currentMonth = todayIso.slice(0, 7);
  const currentMonthBill =
    accountBills.find((b) => b.billing_month === currentMonth) ?? accountBills[0] ?? null;

  const unpaidBills = accountBills.filter((b) => b.status !== 'PAID');
  const overdueUnpaid = unpaidBills.filter((b) => b.due_date < todayIso);
  const oldestUnpaidBill = overdueUnpaid[0] ?? unpaidBills[0] ?? null;

  if (account.account_status === 'BLOCKED') {
    const refBill = overdueUnpaid[0] ?? null;
    const tBlock = refBill ? addCalendarMonths(refBill.due_date, 3) : null;
    const overdueDays = refBill ? Math.max(0, diffCalendarDays(todayIso, refBill.due_date)) : 0;
    return {
      oldestUnpaidBill: refBill,
      currentMonthBill,
      blockThresholdDate: tBlock,
      overdueDays,
      eligibility: 'BLOCKED',
    };
  }

  if (overdueUnpaid.length === 0) {
    return {
      oldestUnpaidBill,
      currentMonthBill,
      blockThresholdDate: oldestUnpaidBill ? addCalendarMonths(oldestUnpaidBill.due_date, 3) : null,
      overdueDays: 0,
      eligibility: 'CURRENT',
    };
  }

  const d0 = overdueUnpaid[0];
  const tBlock = addCalendarMonths(d0.due_date, 3);
  const overdueDays = Math.max(0, diffCalendarDays(todayIso, d0.due_date));

  // Eligible only strictly after D_0 + 3 calendar months (today > T_block)
  const eligibility: BlockEligibilityStatus = todayIso > tBlock ? 'ELIGIBLE_FOR_BLOCK' : 'OVERDUE';

  return {
    oldestUnpaidBill: d0,
    currentMonthBill,
    blockThresholdDate: tBlock,
    overdueDays,
    eligibility,
  };
}

/**
 * Pure server-equivalent payment transition.
 */
export function applyPayCreditBill(params: {
  account: CreditAccountEntity;
  bill: CreditBillEntity;
  todayIso: string;
  nowIso: string;
}): ActionResult<{ bill: CreditBillEntity; audit: AuditLogEntity }> {
  const check = evaluateBillPaymentWindow(params.account, params.bill, params.todayIso);
  if (!check.canPay) {
    return {
      status: check.httpStatus,
      ok: false,
      message: check.reason,
    };
  }

  const paidBill: CreditBillEntity = {
    ...params.bill,
    status: 'PAID',
    paid_at: params.nowIso,
  };

  const audit: AuditLogEntity = {
    id: `audit-${Date.now()}`,
    action: 'PAY_BILL',
    actor_id: params.account.user_id || params.account.borrower_name,
    target_id: params.bill.id,
    reason: `Pembayaran tagihan ${params.bill.billing_month} (${formatIsoDateId(params.todayIso)})`,
    created_at: params.nowIso,
  };

  return {
    status: 200,
    ok: true,
    message: `Tagihan bulan ${params.bill.billing_month} berhasil dibayar.`,
    data: { bill: paidBill, audit },
  };
}

/**
 * Pure server-equivalent admin monitoring toggle with role check (403 for non-admin).
 */
export function applyToggleMonitoring(params: {
  actorRole: 'nasabah' | 'admin' | null;
  actorId: string;
  account: CreditAccountEntity;
  isMonitored: boolean;
  nowIso: string;
  reason?: string;
}): ActionResult<{ account: CreditAccountEntity; audit: AuditLogEntity }> {
  if (params.actorRole !== 'admin') {
    return {
      status: 403,
      ok: false,
      message: 'Akses ditolak: hanya Admin yang dapat mengubah status pemantauan.',
    };
  }

  const updated: CreditAccountEntity = {
    ...params.account,
    is_monitored: params.isMonitored,
  };

  const audit: AuditLogEntity = {
    id: `audit-mon-${Date.now()}`,
    action: 'TOGGLE_MONITORING',
    actor_id: params.actorId,
    target_id: params.account.id,
    reason:
      params.reason?.trim() ||
      (params.isMonitored ? 'Akun diaktifkan kembali untuk pantauan rutin' : 'Akun dikecualikan dari pantauan rutin'),
    created_at: params.nowIso,
  };

  return {
    status: 200,
    ok: true,
    message: params.isMonitored
      ? `Pemantauan rutin untuk ${params.account.borrower_name} diaktifkan.`
      : `${params.account.borrower_name} dipindahkan ke daftar Tidak Dipantau.`,
    data: { account: updated, audit },
  };
}

/**
 * Pure server-equivalent manual admin block with strict role, reason, and D_0 + 3 month checks.
 */
export function applyManualBlockAccount(params: {
  actorRole: 'nasabah' | 'admin' | null;
  actorId: string;
  account: CreditAccountEntity;
  bills: CreditBillEntity[];
  reason: string;
  todayIso: string;
  nowIso: string;
}): ActionResult<{ account: CreditAccountEntity; audit: AuditLogEntity }> {
  if (params.actorRole !== 'admin') {
    return {
      status: 403,
      ok: false,
      message: 'Akses ditolak: hanya Admin yang berwenang memblokir akun.',
    };
  }

  const cleanReason = params.reason.trim();
  if (!cleanReason) {
    return {
      status: 422,
      ok: false,
      message: 'Alasan pemblokiran wajib diisi.',
    };
  }

  if (params.account.account_status === 'BLOCKED') {
    return {
      status: 422,
      ok: false,
      message: 'Akun kredit sudah berstatus terblokir.',
    };
  }

  const summary = evaluateCreditAccountStatus(params.account, params.bills, params.todayIso);
  if (summary.eligibility !== 'ELIGIBLE_FOR_BLOCK') {
    return {
      status: 422,
      ok: false,
      message: summary.blockThresholdDate
        ? `Belum melewati batas tunggakan 3 bulan (${formatIsoDateId(summary.blockThresholdDate)}).`
        : 'Akun belum memiliki tunggakan yang melewati batas 3 bulan.',
    };
  }

  const blockedAccount: CreditAccountEntity = {
    ...params.account,
    account_status: 'BLOCKED',
    blocked_at: params.nowIso,
    blocked_by: params.actorId,
    block_reason: cleanReason,
  };

  const audit: AuditLogEntity = {
    id: `audit-block-${Date.now()}`,
    action: 'BLOCK_ACCOUNT',
    actor_id: params.actorId,
    target_id: params.account.id,
    reason: cleanReason,
    created_at: params.nowIso,
  };

  return {
    status: 200,
    ok: true,
    message: `Akun kredit ${params.account.borrower_name} berhasil diblokir oleh ${params.actorId}.`,
    data: { account: blockedAccount, audit },
  };
}

