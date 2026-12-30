//! Pure in-memory reference aggregate for a future SERVER transaction boundary.
//! Not exposed through Tauri, not a durable store, and not authority for customer balances.
use super::{adapter::Outcome, domain::*};
use std::collections::BTreeMap;

const MAX_AMOUNT: u64 = 9_000_000_000_000_000;
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, serde::Serialize)]
pub struct Balance {
    pub available: u64,
    pub frozen: u64,
    pub consumed: u64,
}
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct LedgerEntry {
    pub sequence: u64,
    pub account_id: String,
    pub operation_key: String,
    pub task_id: Option<String>,
    pub rule_version: Option<String>,
    pub audit_ref: String,
    pub available_delta: i64,
    pub frozen_delta: i64,
    pub consumed_delta: i64,
}
#[derive(Debug, Clone)]
pub struct Task {
    pub id: String,
    pub account_id: String,
    pub payload_sha256: String,
    pub operation: Operation,
    pub rule: PriceRule,
    pub status: TaskStatus,
    pub transitions: Vec<TaskStatus>,
    pub observations: Vec<Outcome>,
    pub reviews: Vec<Review>,
}
#[derive(Clone, Default)]
pub struct BillingBook {
    accounts: BTreeMap<String, (AccountStatus, Balance)>,
    rules: BTreeMap<String, PriceRule>,
    tasks: BTreeMap<String, Task>,
    keys: BTreeMap<(String, String), String>,
    entries: Vec<LedgerEntry>,
}
impl BillingBook {
    /// Reference atomic transaction: copy-on-write. A real backend must lock rows and commit all
    /// ledger/task/outbox records in ONE relational transaction, with database uniqueness constraints.
    fn atomic<T>(&mut self, f: impl FnOnce(&mut Self) -> Result<T>) -> Result<T> {
        let mut next = self.clone();
        let result = f(&mut next)?;
        *self = next;
        Ok(result)
    }
    pub fn add_account(&mut self, id: &str) -> Result<()> {
        if !valid_id(id) {
            return Err(BillingError::Invalid);
        }
        if self.accounts.contains_key(id) {
            return Err(BillingError::Conflict);
        }
        self.accounts
            .insert(id.into(), (AccountStatus::Active, Balance::default()));
        Ok(())
    }
    pub fn add_rule(&mut self, rule: PriceRule) -> Result<()> {
        if !valid_id(&rule.id)
            || rule.reserve == 0
            || rule.reserve > MAX_AMOUNT
            || rule.success_charge > rule.reserve
            || rule.valid_from.is_empty()
        {
            return Err(BillingError::Invalid);
        }
        if let Some(old) = self.rules.get(&rule.id) {
            return if old == &rule {
                Ok(())
            } else {
                Err(BillingError::Conflict)
            };
        }
        self.rules.insert(rule.id.clone(), rule);
        Ok(())
    }
    pub fn balance(&self, account: &str) -> Result<Balance> {
        self.accounts
            .get(account)
            .map(|a| a.1)
            .ok_or(BillingError::NotFound)
    }
    pub fn entries(&self) -> &[LedgerEntry] {
        &self.entries
    }
    pub fn task(&self, account: &str, task: &str) -> Result<&Task> {
        let t = self.tasks.get(task).ok_or(BillingError::NotFound)?;
        if t.account_id != account {
            return Err(BillingError::Unauthorized);
        }
        Ok(t)
    }
    fn post(&mut self, mut entry: LedgerEntry) -> Result<()> {
        if let Some(old) = self
            .entries
            .iter()
            .find(|e| e.account_id == entry.account_id && e.operation_key == entry.operation_key)
        {
            entry.sequence = old.sequence;
            return if *old == entry {
                Ok(())
            } else {
                Err(BillingError::Conflict)
            };
        }
        let (_, b) = self
            .accounts
            .get_mut(&entry.account_id)
            .ok_or(BillingError::NotFound)?;
        fn delta(v: u64, d: i64) -> Result<u64> {
            let n = i128::from(v) + i128::from(d);
            if n < 0 {
                return Err(BillingError::Insufficient);
            }
            if n > i128::from(MAX_AMOUNT) {
                return Err(BillingError::Overflow);
            }
            Ok(n as u64)
        }
        let next = Balance {
            available: delta(b.available, entry.available_delta)?,
            frozen: delta(b.frozen, entry.frozen_delta)?,
            consumed: delta(b.consumed, entry.consumed_delta)?,
        };
        *b = next;
        entry.sequence = self.entries.len() as u64 + 1;
        self.entries.push(entry);
        Ok(())
    }
    /// Server-admin-only compensating entry, with two distinct reviewers and immutable evidence.
    /// There is deliberately no client IPC exposing this method or an arbitrary balance setter.
    pub fn adjust(&mut self, account: &str, delta: i64, review: Review) -> Result<()> {
        validate_review(&review)?;
        if delta == 0 || delta.unsigned_abs() > MAX_AMOUNT {
            return Err(BillingError::Invalid);
        }
        let audit_ref = serde_json::to_string(&review).map_err(|_| BillingError::Invalid)?;
        self.atomic(|s| {
            s.post(LedgerEntry {
                sequence: 0,
                account_id: account.into(),
                operation_key: format!("adjust:{}", review.id),
                task_id: None,
                rule_version: None,
                audit_ref,
                available_delta: delta,
                frozen_delta: 0,
                consumed_delta: 0,
            })
        })
    }
    /// rule_id is selected by the authenticated SERVER, not a field in CreateTaskRequest.
    pub fn create(
        &mut self,
        account: &str,
        req: CreateTaskRequest,
        rule_id: &str,
    ) -> Result<String> {
        if !valid_id(&req.idempotency_key) || !valid_digest(&req.payload_sha256) {
            return Err(BillingError::Invalid);
        }
        if self.accounts.get(account).ok_or(BillingError::NotFound)?.0 != AccountStatus::Active {
            return Err(BillingError::Unauthorized);
        }
        let key = (account.to_owned(), req.idempotency_key);
        if let Some(id) = self.keys.get(&key) {
            let old = self.task(account, id)?;
            return if old.payload_sha256 == req.payload_sha256 && old.operation == req.operation {
                Ok(id.clone())
            } else {
                Err(BillingError::Conflict)
            };
        }
        let rule = self
            .rules
            .get(rule_id)
            .ok_or(BillingError::NotFound)?
            .clone();
        if rule.operation != req.operation {
            return Err(BillingError::Invalid);
        }
        let id = uuid::Uuid::new_v4().to_string();
        self.tasks.insert(
            id.clone(),
            Task {
                id: id.clone(),
                account_id: account.into(),
                payload_sha256: req.payload_sha256,
                operation: req.operation,
                rule,
                status: TaskStatus::Created,
                transitions: vec![TaskStatus::Created],
                observations: vec![],
                reviews: vec![],
            },
        );
        self.keys.insert(key, id.clone());
        Ok(id)
    }
    fn transition(&mut self, id: &str, status: TaskStatus) {
        let t = self.tasks.get_mut(id).expect("validated task");
        t.status = status;
        t.transitions.push(status);
    }
    fn posting(t: &Task, op: &str, a: i64, f: i64, c: i64) -> LedgerEntry {
        LedgerEntry {
            sequence: 0,
            account_id: t.account_id.clone(),
            operation_key: format!("task:{}:{op}", t.id),
            task_id: Some(t.id.clone()),
            rule_version: Some(t.rule.id.clone()),
            audit_ref: t.payload_sha256.clone(),
            available_delta: a,
            frozen_delta: f,
            consumed_delta: c,
        }
    }
    pub fn reserve(&mut self, account: &str, id: &str) -> Result<()> {
        self.atomic(|s| {
            let t = s.task(account, id)?.clone();
            if t.status != TaskStatus::Created {
                return if s
                    .entries
                    .iter()
                    .any(|e| e.operation_key == format!("task:{id}:reserve"))
                {
                    Ok(())
                } else {
                    Err(BillingError::InvalidTransition)
                };
            }
            s.post(Self::posting(
                &t,
                "reserve",
                -(t.rule.reserve as i64),
                t.rule.reserve as i64,
                0,
            ))?;
            s.transition(id, TaskStatus::Reserved);
            Ok(())
        })
    }
    /// True only on the first transition; callers must not dispatch when false.
    pub fn submit(&mut self, account: &str, id: &str) -> Result<bool> {
        let t = self.task(account, id)?;
        if t.transitions.contains(&TaskStatus::Submitted) {
            return Ok(false);
        }
        if t.status != TaskStatus::Reserved {
            return Err(BillingError::InvalidTransition);
        }
        self.transition(id, TaskStatus::Submitted);
        Ok(true)
    }
    pub fn observe(&mut self, account: &str, id: &str, outcome: Outcome) -> Result<()> {
        let t = self.task(account, id)?;
        if t.observations.last() == Some(&outcome) {
            return Ok(());
        }
        if !matches!(
            t.status,
            TaskStatus::Submitted | TaskStatus::CancelRequested
        ) {
            return Err(BillingError::InvalidTransition);
        }
        if let Outcome::FailureNoCharge { evidence_id } = &outcome {
            if !valid_id(evidence_id) {
                return Err(BillingError::Invalid);
            }
        }
        let status = match (&outcome, t.status) {
            (Outcome::FailureNoCharge { .. }, _) => TaskStatus::Failed,
            (Outcome::Success, TaskStatus::Submitted) => TaskStatus::Succeeded,
            _ => TaskStatus::PendingReconciliation,
        };
        self.tasks.get_mut(id).unwrap().observations.push(outcome);
        self.transition(id, status);
        Ok(())
    }
    pub fn settle(&mut self, account: &str, id: &str) -> Result<()> {
        self.atomic(|s| {
            let t = s.task(account, id)?.clone();
            if t.status == TaskStatus::Settled {
                return Ok(());
            }
            if t.status != TaskStatus::Succeeded {
                return Err(BillingError::InvalidTransition);
            }
            s.post(Self::posting(
                &t,
                "settle",
                (t.rule.reserve - t.rule.success_charge) as i64,
                -(t.rule.reserve as i64),
                t.rule.success_charge as i64,
            ))?;
            s.transition(id, TaskStatus::Settled);
            Ok(())
        })
    }
    pub fn refund(&mut self, account: &str, id: &str) -> Result<()> {
        self.atomic(|s| {
            let t = s.task(account, id)?.clone();
            if t.status == TaskStatus::Refunded {
                return Ok(());
            }
            if t.status != TaskStatus::Failed || !t.transitions.contains(&TaskStatus::Reserved) {
                return Err(BillingError::InvalidTransition);
            }
            s.post(Self::posting(
                &t,
                "release",
                t.rule.reserve as i64,
                -(t.rule.reserve as i64),
                0,
            ))?;
            s.transition(id, TaskStatus::Refunded);
            Ok(())
        })
    }
    pub fn cancel(&mut self, account: &str, id: &str) -> Result<()> {
        self.atomic(|s| {
            match s.task(account, id)?.status {
                TaskStatus::Created => {
                    s.transition(id, TaskStatus::Failed);
                }
                TaskStatus::Reserved => {
                    s.transition(id, TaskStatus::CancelRequested);
                    s.transition(id, TaskStatus::Failed);
                    s.refund(account, id)?;
                }
                TaskStatus::Submitted => s.transition(id, TaskStatus::CancelRequested),
                TaskStatus::CancelRequested
                | TaskStatus::PendingReconciliation
                | TaskStatus::Failed
                | TaskStatus::Settled
                | TaskStatus::Refunded => {}
                TaskStatus::Succeeded => {
                    s.transition(id, TaskStatus::PendingReconciliation);
                }
            }
            Ok(())
        })
    }
    /// Staff adjudication never dispatches again. A supplied decision retains all earlier observations.
    pub fn reconcile(
        &mut self,
        account: &str,
        id: &str,
        success: bool,
        review: Review,
    ) -> Result<()> {
        validate_review(&review)?;
        if review.task_id != id {
            return Err(BillingError::Invalid);
        }
        let t = self.task(account, id)?;
        if let Some(old) = t.reviews.iter().find(|r| r.id == review.id) {
            return if old == &review
                && ((success && t.status == TaskStatus::Settled)
                    || (!success && t.status == TaskStatus::Refunded))
            {
                Ok(())
            } else {
                Err(BillingError::Conflict)
            };
        }
        if !matches!(
            t.status,
            TaskStatus::PendingReconciliation | TaskStatus::CancelRequested
        ) {
            return Err(BillingError::InvalidTransition);
        }
        self.atomic(|s| {
            s.tasks.get_mut(id).unwrap().reviews.push(review);
            s.transition(
                id,
                if success {
                    TaskStatus::Succeeded
                } else {
                    TaskStatus::Failed
                },
            );
            if success {
                s.settle(account, id)
            } else {
                s.refund(account, id)
            }
        })
    }
}
fn validate_review(r: &Review) -> Result<()> {
    if [
        &r.id,
        &r.actor_id,
        &r.approver_id,
        &r.evidence_id,
        &r.reason_code,
    ]
    .iter()
    .any(|v| !valid_id(v))
        || r.actor_id == r.approver_id
    {
        return Err(BillingError::Invalid);
    }
    Ok(())
}
