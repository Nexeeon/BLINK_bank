import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  addCalendarMonths,
  applyManualBlockAccount,
  applyPayCreditBill,
  applyToggleMonitoring,
  computeFirstBillingCycle,
  evaluateBillPaymentWindow,
  evaluateCreditAccountStatus,
  isValidDueDay,
  type CreditAccountEntity,
  type CreditBillEntity,
} from './creditBilling.ts';

function makeAccount(overrides: Partial<CreditAccountEntity> = {}): CreditAccountEntity {
  return {
    id: 'acc-1',
    application_id: 'app-1',
    user_id: 'user-1',
    borrower_name: 'Budi Santoso',
    loan_amount: 12_000_000,
    tenor_months: 12,
    monthly_installment: 1_090_000,
    due_day: 10,
    due_day_locked: true,
    is_monitored: true,
    account_status: 'ACTIVE',
    blocked_at: null,
    blocked_by: null,
    block_reason: null,
    created_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeBill(overrides: Partial<CreditBillEntity> = {}): CreditBillEntity {
  return {
    id: 'bill-1',
    credit_account_id: 'acc-1',
    billing_month: '2026-03',
    due_date: '2026-03-10',
    amount: 1_090_000,
    status: 'OPEN',
    paid_at: null,
    created_at: '2026-03-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('Batas tanggal tenggat & pilihan due_day', () => {
  it('hanya mengizinkan pilihan due_day whitelist (1, 5, 10, 15, 20, 25)', () => {
    for (const day of [1, 5, 10, 15, 20, 25]) {
      assert.equal(isValidDueDay(day), true);
    }
    assert.equal(isValidDueDay(28), false);
    assert.equal(isValidDueDay(31), false);
    assert.equal(isValidDueDay(0), false);
  });

  it('mengizinkan pembayaran tepat pada tanggal tenggat (today === due_date)', () => {
    const account = makeAccount({ due_day: 10 });
    const bill = makeBill({ billing_month: '2026-03', due_date: '2026-03-10' });

    const res = applyPayCreditBill({
      account,
      bill,
      todayIso: '2026-03-10',
      nowIso: '2026-03-10T16:59:59.000Z',
    });

    assert.equal(res.status, 200);
    assert.equal(res.ok, true);
    assert.equal(res.data?.bill.status, 'PAID');
  });

  it('menolak pembayaran saat melewati tanggal tenggat (today === due_date + 1 hari)', () => {
    const account = makeAccount({ due_day: 10 });
    const bill = makeBill({ billing_month: '2026-03', due_date: '2026-03-10' });

    const windowCheck = evaluateBillPaymentWindow(account, bill, '2026-03-11');
    assert.equal(windowCheck.canPay, false);
    assert.equal(windowCheck.httpStatus, 422);

    const res = applyPayCreditBill({
      account,
      bill,
      todayIso: '2026-03-11',
      nowIso: '2026-03-11T01:00:00.000Z',
    });
    assert.equal(res.status, 422);
    assert.equal(res.ok, false);
    assert.match(res.message, /melewati tanggal tenggat/i);
  });
});

describe('Transisi lewat bulan & perhitungan kalender', () => {
  it('menentukan siklus pertama di bulan berjalan jika hari <= due_day, dan bulan berikutnya jika > due_day', () => {
    assert.deepEqual(computeFirstBillingCycle('2026-03-10', 10), {
      billing_month: '2026-03',
      due_date: '2026-03-10',
    });
    assert.deepEqual(computeFirstBillingCycle('2026-03-11', 10), {
      billing_month: '2026-04',
      due_date: '2026-04-10',
    });
    // Transisi akhir tahun Desember -> Januari tahun berikutnya
    assert.deepEqual(computeFirstBillingCycle('2026-12-26', 25), {
      billing_month: '2027-01',
      due_date: '2027-01-25',
    });
  });

  it('menutup tagihan bulan sebelumnya saat sudah berganti bulan kalender', () => {
    const account = makeAccount({ due_day: 25 });
    const febBill = makeBill({ billing_month: '2026-02', due_date: '2026-02-25' });

    const check = evaluateBillPaymentWindow(account, febBill, '2026-03-01');
    assert.equal(check.canPay, false);
    assert.equal(check.httpStatus, 422);
  });

  it('menjepit tanggal akhir bulan secara deterministik saat menambah 3 bulan kalender', () => {
    assert.equal(addCalendarMonths('2026-11-30', 3), '2027-02-28');
    assert.equal(addCalendarMonths('2023-11-30', 3), '2024-02-29'); // tahun kabisat
    assert.equal(addCalendarMonths('2026-03-10', 3), '2026-06-10');
  });
});

describe('Ambang 3 bulan & kontrol pemantauan/blokir manual admin', () => {
  it('belum siap diblokir dan tidak auto-block tepat pada D_0 + 3 bulan', () => {
    const account = makeAccount({ due_day: 10 });
    const bill = makeBill({ billing_month: '2026-03', due_date: '2026-03-10' });

    const summary = evaluateCreditAccountStatus(account, [bill], '2026-06-10');
    assert.equal(summary.blockThresholdDate, '2026-06-10');
    assert.equal(summary.eligibility, 'OVERDUE');
    assert.equal(account.account_status, 'ACTIVE');

    const blockAttempt = applyManualBlockAccount({
      actorRole: 'admin',
      actorId: 'analis1',
      account,
      bills: [bill],
      reason: 'Coba blokir sebelum lewat 3 bulan',
      todayIso: '2026-06-10',
      nowIso: '2026-06-10T10:00:00.000Z',
    });
    assert.equal(blockAttempt.status, 422);
    assert.equal(blockAttempt.ok, false);
  });

  it('menandai ELIGIBLE_FOR_BLOCK pada D_0 + 3 bulan + 1 hari tanpa auto-block', () => {
    const account = makeAccount({ due_day: 10 });
    const bill = makeBill({ billing_month: '2026-03', due_date: '2026-03-10' });

    const summary = evaluateCreditAccountStatus(account, [bill], '2026-06-11');
    assert.equal(summary.eligibility, 'ELIGIBLE_FOR_BLOCK');
    assert.equal(account.account_status, 'ACTIVE'); // Tidak boleh auto-block
  });

  it('tetap menghitung keterlambatan meski is_monitored = false dan menolak non-admin dengan 403', () => {
    const account = makeAccount({ due_day: 10, is_monitored: true });
    const bill = makeBill({ billing_month: '2026-03', due_date: '2026-03-10' });

    const nonAdminToggle = applyToggleMonitoring({
      actorRole: 'nasabah',
      actorId: 'user-1',
      account,
      isMonitored: false,
      nowIso: '2026-06-11T10:00:00.000Z',
    });
    assert.equal(nonAdminToggle.status, 403);
    assert.equal(nonAdminToggle.ok, false);

    const adminToggle = applyToggleMonitoring({
      actorRole: 'admin',
      actorId: 'analis2',
      account,
      isMonitored: false,
      nowIso: '2026-06-11T10:00:00.000Z',
    });
    assert.equal(adminToggle.status, 200);
    assert.equal(adminToggle.data?.account.is_monitored, false);

    const summaryAfterUnmonitor = evaluateCreditAccountStatus(
      adminToggle.data!.account,
      [bill],
      '2026-06-11'
    );
    assert.equal(summaryAfterUnmonitor.eligibility, 'ELIGIBLE_FOR_BLOCK');
    assert.equal(summaryAfterUnmonitor.overdueDays, 93);
  });

  it('memblokir akun hanya saat admin konfirmasi + alasan, mencatat audit, dan menolak bayar (403) setelahnya', () => {
    const account = makeAccount({ due_day: 10 });
    const bill = makeBill({ billing_month: '2026-03', due_date: '2026-03-10' });

    // Non-admin ditolak 403
    const nonAdminBlock = applyManualBlockAccount({
      actorRole: 'nasabah',
      actorId: 'user-1',
      account,
      bills: [bill],
      reason: 'Tidak sah',
      todayIso: '2026-06-11',
      nowIso: '2026-06-11T10:00:00.000Z',
    });
    assert.equal(nonAdminBlock.status, 403);

    // Alasan kosong ditolak 422
    const emptyReasonBlock = applyManualBlockAccount({
      actorRole: 'admin',
      actorId: 'analis1',
      account,
      bills: [bill],
      reason: '   ',
      todayIso: '2026-06-11',
      nowIso: '2026-06-11T10:00:00.000Z',
    });
    assert.equal(emptyReasonBlock.status, 422);

    // Blokir sah oleh analis1
    const blockSuccess = applyManualBlockAccount({
      actorRole: 'admin',
      actorId: 'analis1',
      account,
      bills: [bill],
      reason: 'Tunggakan melewati 3 bulan kalender',
      todayIso: '2026-06-11',
      nowIso: '2026-06-11T10:00:00.000Z',
    });
    assert.equal(blockSuccess.status, 200);
    assert.equal(blockSuccess.data?.account.account_status, 'BLOCKED');
    assert.equal(blockSuccess.data?.account.blocked_by, 'analis1');
    assert.equal(blockSuccess.data?.audit.action, 'BLOCK_ACCOUNT');

    // Setelah diblokir, pembayaran ditolak 403
    const payBlocked = applyPayCreditBill({
      account: blockSuccess.data!.account,
      bill,
      todayIso: '2026-06-11',
      nowIso: '2026-06-11T11:00:00.000Z',
    });
    assert.equal(payBlocked.status, 403);
    assert.equal(payBlocked.ok, false);
  });
});

