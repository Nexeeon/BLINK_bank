import {
  supabase,
  fetchServerDateJakarta,
  type CreditApplicationRecord,
} from '@/lib/supabase';
import {
  ALLOWED_DUE_DAYS,
  applyManualBlockAccount,
  applyPayCreditBill,
  applyToggleMonitoring,
  computeFirstBillingCycle,
  isValidDueDay,
  type ActionResult,
  type AllowedDueDay,
  type AuditLogEntity,
  type CreditAccountEntity,
  type CreditBillEntity,
} from '@/lib/creditBilling';

function makeId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
}

export async function fetchRemoteCreditMonitoring(): Promise<{
  accounts: CreditAccountEntity[];
  bills: CreditBillEntity[];
  audits: AuditLogEntity[];
  connected: boolean;
}> {
  try {
    const [accRes, billRes, auditRes] = await Promise.all([
      supabase.from('credit_accounts').select('*').order('created_at', { ascending: false }),
      supabase.from('credit_bills').select('*').order('due_date', { ascending: true }),
      supabase.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(50),
    ]);

    if (accRes.error || billRes.error || auditRes.error) {
      throw accRes.error || billRes.error || auditRes.error;
    }

    const accounts = ((accRes.data || []) as CreditAccountEntity[]).map((a) => ({
      ...a,
      loan_amount: Number(a.loan_amount),
      tenor_months: Number(a.tenor_months),
      monthly_installment: Number(a.monthly_installment),
      due_day: (isValidDueDay(Number(a.due_day)) ? Number(a.due_day) : 10) as AllowedDueDay,
    }));

    const bills = ((billRes.data || []) as CreditBillEntity[]).map((b) => ({
      ...b,
      amount: Number(b.amount),
    }));

    const audits = (auditRes.data || []) as AuditLogEntity[];
    return { accounts, bills, audits, connected: true };
  } catch {
    return { accounts: [], bills: [], audits: [], connected: false };
  }
}

export function estimateMonthlyInstallment(loanAmount: number, tenorMonths: number): number {
  const rate = 0.09;
  return Math.round((loanAmount * rate * (tenorMonths / 12)) / tenorMonths + loanAmount / tenorMonths);
}

export async function provisionCreditFacilityAdapter(params: {
  application: CreditApplicationRecord;
  dueDay: number;
  actorId: string;
}): Promise<{ account: CreditAccountEntity; bill: CreditBillEntity; audit: AuditLogEntity; synced: boolean }> {
  const safeDueDay: AllowedDueDay = isValidDueDay(params.dueDay) ? params.dueDay : 10;
  const { todayIso } = await fetchServerDateJakarta();
  const cycle = computeFirstBillingCycle(todayIso, safeDueDay);
  const installment = estimateMonthlyInstallment(
    Number(params.application.loan_amount),
    Number(params.application.tenor_months)
  );
  const nowIso = new Date().toISOString();

  const localAccount: CreditAccountEntity = {
    id: makeId('ca'),
    application_id: params.application.id,
    user_id: params.application.user_id,
    borrower_name: params.application.applicant_name,
    loan_amount: Number(params.application.loan_amount),
    tenor_months: Number(params.application.tenor_months),
    monthly_installment: installment,
    due_day: safeDueDay,
    due_day_locked: true,
    is_monitored: true,
    account_status: 'ACTIVE',
    blocked_at: null,
    blocked_by: null,
    block_reason: null,
    created_at: nowIso,
  };

  const localBill: CreditBillEntity = {
    id: makeId('bill'),
    credit_account_id: localAccount.id,
    billing_month: cycle.billing_month,
    due_date: cycle.due_date,
    amount: installment,
    status: 'OPEN',
    paid_at: null,
    created_at: nowIso,
  };

  const localAudit: AuditLogEntity = {
    id: makeId('audit'),
    action: 'CREATE_CREDIT_ACCOUNT',
    actor_id: params.actorId,
    target_id: localAccount.id,
    reason: `Fasilitas kredit aktif dengan tenggat tanggal ${safeDueDay} setiap bulan (terkunci)`,
    created_at: nowIso,
  };

  try {
    const { data: accData, error: accErr } = await supabase
      .from('credit_accounts')
      .insert({
        application_id: params.application.id,
        user_id: params.application.user_id,
        borrower_name: params.application.applicant_name,
        loan_amount: Number(params.application.loan_amount),
        tenor_months: Number(params.application.tenor_months),
        monthly_installment: installment,
        due_day: safeDueDay,
        due_day_locked: true,
        is_monitored: true,
        account_status: 'ACTIVE',
      })
      .select()
      .single();

    if (accErr) throw accErr;

    const { data: billData, error: billErr } = await supabase
      .from('credit_bills')
      .insert({
        credit_account_id: accData.id,
        billing_month: cycle.billing_month,
        due_date: cycle.due_date,
        amount: installment,
        status: 'OPEN',
      })
      .select()
      .single();

    if (billErr) throw billErr;

    await supabase.from('audit_logs').insert({
      action: 'CREATE_CREDIT_ACCOUNT',
      actor_id: params.actorId,
      target_id: accData.id,
      reason: localAudit.reason,
    });

    return {
      account: {
        ...(accData as CreditAccountEntity),
        loan_amount: Number(accData.loan_amount),
        tenor_months: Number(accData.tenor_months),
        monthly_installment: Number(accData.monthly_installment),
        due_day: safeDueDay,
      },
      bill: {
        ...(billData as CreditBillEntity),
        amount: Number(billData.amount),
      },
      audit: { ...localAudit, target_id: accData.id },
      synced: true,
    };
  } catch {
    return { account: localAccount, bill: localBill, audit: localAudit, synced: false };
  }
}

export async function payCreditBillAdapter(params: {
  account: CreditAccountEntity;
  bill: CreditBillEntity;
  actorId: string;
}): Promise<ActionResult<{ bill: CreditBillEntity; audit: AuditLogEntity; todayIso: string }>> {
  const { todayIso } = await fetchServerDateJakarta();
  const nowIso = new Date().toISOString();

  // First try authoritative server RPC if installed
  try {
    const { data, error } = await supabase.rpc('pay_credit_bill', {
      p_bill_id: params.bill.id,
      p_actor_id: params.actorId,
    });

    if (!error && data && typeof data === 'object' && 'status' in data) {
      const rpcRes = data as { status: 200 | 403 | 422; ok: boolean; message: string };
      if (!rpcRes.ok) {
        return { status: rpcRes.status, ok: false, message: rpcRes.message };
      }
      return {
        status: 200,
        ok: true,
        message: rpcRes.message,
        data: {
          bill: { ...params.bill, status: 'PAID', paid_at: nowIso },
          audit: {
            id: makeId('audit'),
            action: 'PAY_BILL',
            actor_id: params.actorId,
            target_id: params.bill.id,
            reason: `Pembayaran tagihan siklus ${params.bill.billing_month}`,
            created_at: nowIso,
          },
          todayIso,
        },
      };
    }
  } catch {
    // Fallback to pure domain validation + direct update
  }

  const domainRes = applyPayCreditBill({
    account: params.account,
    bill: params.bill,
    todayIso,
    nowIso,
  });

  if (!domainRes.ok || !domainRes.data) {
    return { status: domainRes.status, ok: false, message: domainRes.message };
  }

  try {
    await supabase
      .from('credit_bills')
      .update({ status: 'PAID', paid_at: nowIso })
      .eq('id', params.bill.id);
    await supabase.from('audit_logs').insert({
      action: 'PAY_BILL',
      actor_id: params.actorId,
      target_id: params.bill.id,
      reason: domainRes.data.audit.reason,
    });
  } catch {
    // Local fallback remains active
  }

  return {
    status: 200,
    ok: true,
    message: domainRes.message,
    data: { ...domainRes.data, todayIso },
  };
}

export async function toggleMonitoringAdapter(params: {
  actorRole: 'nasabah' | 'admin' | null;
  actorId: string;
  account: CreditAccountEntity;
  isMonitored: boolean;
  reason?: string;
}): Promise<ActionResult<{ account: CreditAccountEntity; audit: AuditLogEntity }>> {
  const nowIso = new Date().toISOString();

  try {
    const { data, error } = await supabase.rpc('admin_toggle_credit_monitoring', {
      p_account_id: params.account.id,
      p_is_monitored: params.isMonitored,
      p_actor_id: params.actorId,
      p_actor_role: params.actorRole || 'nasabah',
      p_reason: params.reason || null,
    });

    if (!error && data && typeof data === 'object' && 'status' in data) {
      const rpcRes = data as { status: 200 | 403 | 422; ok: boolean; message: string };
      if (!rpcRes.ok) {
        return { status: rpcRes.status, ok: false, message: rpcRes.message };
      }
      return {
        status: 200,
        ok: true,
        message: rpcRes.message,
        data: {
          account: { ...params.account, is_monitored: params.isMonitored },
          audit: {
            id: makeId('audit'),
            action: 'TOGGLE_MONITORING',
            actor_id: params.actorId,
            target_id: params.account.id,
            reason:
              params.reason?.trim() ||
              (params.isMonitored ? 'Aktifkan pantauan rutin' : 'Nonaktifkan pantauan rutin'),
            created_at: nowIso,
          },
        },
      };
    }
  } catch {
    // Fallback below
  }

  const domainRes = applyToggleMonitoring({
    actorRole: params.actorRole,
    actorId: params.actorId,
    account: params.account,
    isMonitored: params.isMonitored,
    nowIso,
    reason: params.reason,
  });

  if (!domainRes.ok || !domainRes.data) {
    return domainRes;
  }

  try {
    await supabase
      .from('credit_accounts')
      .update({ is_monitored: params.isMonitored })
      .eq('id', params.account.id);
    await supabase.from('audit_logs').insert({
      action: 'TOGGLE_MONITORING',
      actor_id: params.actorId,
      target_id: params.account.id,
      reason: domainRes.data.audit.reason,
    });
  } catch {
    // Local fallback remains active
  }

  return domainRes;
}

export async function blockCreditAccountAdapter(params: {
  actorRole: 'nasabah' | 'admin' | null;
  actorId: string;
  account: CreditAccountEntity;
  bills: CreditBillEntity[];
  reason: string;
}): Promise<ActionResult<{ account: CreditAccountEntity; audit: AuditLogEntity }>> {
  const { todayIso } = await fetchServerDateJakarta();
  const nowIso = new Date().toISOString();

  try {
    const { data, error } = await supabase.rpc('admin_block_credit_account', {
      p_account_id: params.account.id,
      p_actor_id: params.actorId,
      p_actor_role: params.actorRole || 'nasabah',
      p_reason: params.reason,
    });

    if (!error && data && typeof data === 'object' && 'status' in data) {
      const rpcRes = data as { status: 200 | 403 | 422; ok: boolean; message: string };
      if (!rpcRes.ok) {
        return { status: rpcRes.status, ok: false, message: rpcRes.message };
      }
      return {
        status: 200,
        ok: true,
        message: rpcRes.message,
        data: {
          account: {
            ...params.account,
            account_status: 'BLOCKED',
            blocked_at: nowIso,
            blocked_by: params.actorId,
            block_reason: params.reason.trim(),
          },
          audit: {
            id: makeId('audit'),
            action: 'BLOCK_ACCOUNT',
            actor_id: params.actorId,
            target_id: params.account.id,
            reason: params.reason.trim(),
            created_at: nowIso,
          },
        },
      };
    }
  } catch {
    // Fallback below
  }

  const domainRes = applyManualBlockAccount({
    actorRole: params.actorRole,
    actorId: params.actorId,
    account: params.account,
    bills: params.bills,
    reason: params.reason,
    todayIso,
    nowIso,
  });

  if (!domainRes.ok || !domainRes.data) {
    return domainRes;
  }

  try {
    await supabase
      .from('credit_accounts')
      .update({
        account_status: 'BLOCKED',
        blocked_at: nowIso,
        blocked_by: params.actorId,
        block_reason: params.reason.trim(),
      })
      .eq('id', params.account.id);
    await supabase.from('audit_logs').insert({
      action: 'BLOCK_ACCOUNT',
      actor_id: params.actorId,
      target_id: params.account.id,
      reason: params.reason.trim(),
    });
  } catch {
    // Local fallback remains active
  }

  return domainRes;
}

export { ALLOWED_DUE_DAYS };

