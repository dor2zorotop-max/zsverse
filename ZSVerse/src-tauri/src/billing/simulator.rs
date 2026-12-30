//! Compiled ONLY with cfg(test). No network, files, payment gateway or production activation flag.
use super::{adapter::*, domain::*, ledger::*};
use std::sync::{
    atomic::{AtomicUsize, Ordering},
    Arc, Mutex,
};

struct MockProvider {
    calls: AtomicUsize,
    outcome: Outcome,
}
#[async_trait::async_trait]
impl ProviderAdapter for MockProvider {
    async fn submit_once(&self, input: ProviderSubmission) -> Result<ProviderReply> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        Ok(ProviderReply {
            outcome: self.outcome.clone(),
            audit: input.call,
            text: Some("TEST_ONLY_RESULT".into()),
            images: vec![],
        })
    }
    async fn reconcile(&self, _: &str) -> Result<Evidence<ProviderCall>> {
        Ok(Evidence::Unknown)
    }
}
fn rule(id: &str, charge: u64) -> PriceRule {
    PriceRule {
        id: id.into(),
        operation: Operation::ImageGeneration,
        reserve: 20,
        success_charge: charge,
        valid_from: "TEST_ONLY".into(),
    }
}
fn review(id: &str, task: &str) -> Review {
    Review {
        id: id.into(),
        task_id: task.into(),
        actor_id: "test-operator".into(),
        approver_id: "test-approver".into(),
        evidence_id: "TEST_NOT_MONEY".into(),
        reason_code: "test-adjustment".into(),
    }
}
fn fixture(credits: i64) -> BillingBook {
    let mut b = BillingBook::default();
    b.add_account("a").unwrap();
    b.add_account("b").unwrap();
    b.add_rule(rule("rule-v1", 12)).unwrap();
    b.adjust("a", credits, review("seed", "")).unwrap();
    b
}
fn req(key: &str) -> CreateTaskRequest {
    CreateTaskRequest {
        idempotency_key: key.into(),
        operation: Operation::ImageGeneration,
        payload_sha256: "a".repeat(64),
    }
}
fn create(b: &mut BillingBook, key: &str) -> String {
    b.create("a", req(key), "rule-v1").unwrap()
}
fn call(task: &str, operation: Operation) -> ProviderCall {
    ProviderCall {
        id: "test-call".into(),
        task_id: task.into(),
        provider: "TEST_ONLY_PROVIDER".into(),
        endpoint_id: "no-network".into(),
        operation,
        requested: RequestedParameters {
            model: "TEST_ONLY_MODEL".into(),
            quality: if operation == Operation::ImageGeneration {
                Some("high".into())
            } else {
                None
            },
            size: Some("1152x1536".into()),
            aspect: Some("3:4".into()),
            count: 1,
        },
        submitted_at: "TEST_ONLY".into(),
        completed_at: None,
        upstream_request_id: Evidence::Unknown,
        http_status: Evidence::Unknown,
        usage: TokenUsage {
            input: Evidence::Unknown,
            output: Evidence::Unknown,
            cached_input: Evidence::Unknown,
        },
        cost: Evidence::Unknown,
        executed_model: Evidence::Unknown,
        executed_quality: Evidence::Unknown,
        safe_error_code: None,
    }
}
#[test]
fn success_reserves_settles_and_replays_exactly_once() {
    let mut b = fixture(100);
    let id = create(&mut b, "k1");
    assert_eq!(id, create(&mut b, "k1"));
    b.reserve("a", &id).unwrap();
    b.reserve("a", &id).unwrap();
    assert_eq!(
        b.balance("a").unwrap(),
        Balance {
            available: 80,
            frozen: 20,
            consumed: 0
        }
    );
    assert!(b.submit("a", &id).unwrap());
    assert!(!b.submit("a", &id).unwrap());
    b.observe("a", &id, Outcome::Success).unwrap();
    b.settle("a", &id).unwrap();
    b.settle("a", &id).unwrap();
    b.reserve("a", &id).unwrap();
    b.observe("a", &id, Outcome::Success).unwrap();
    assert_eq!(b.entries().len(), 3);
    assert_eq!(
        b.balance("a").unwrap(),
        Balance {
            available: 88,
            frozen: 0,
            consumed: 12
        }
    );
    assert_eq!(b.task("a", &id).unwrap().status, TaskStatus::Settled);
    assert!(b.refund("a", &id).is_err());
}
#[test]
fn definite_failure_refunds_once_but_http_error_without_charge_evidence_does_not() {
    let mut b = fixture(100);
    let id = create(&mut b, "fail");
    b.reserve("a", &id).unwrap();
    b.submit("a", &id).unwrap();
    b.observe(
        "a",
        &id,
        Outcome::FailureNoCharge {
            evidence_id: "provider-bill-line".into(),
        },
    )
    .unwrap();
    b.refund("a", &id).unwrap();
    b.refund("a", &id).unwrap();
    assert_eq!(
        b.balance("a").unwrap(),
        Balance {
            available: 100,
            frozen: 0,
            consumed: 0
        }
    );
    let other = create(&mut b, "unknown-charge");
    b.reserve("a", &other).unwrap();
    b.submit("a", &other).unwrap();
    b.observe("a", &other, Outcome::FailureChargeUnknown)
        .unwrap();
    assert!(b.refund("a", &other).is_err());
    assert_eq!(b.balance("a").unwrap().frozen, 20);
}
#[test]
fn timeout_and_unknown_hold_credits_no_retry_until_review() {
    for outcome in [
        Outcome::Timeout,
        Outcome::Unknown,
        Outcome::FailureChargeUnknown,
    ] {
        let mut b = fixture(100);
        let id = create(&mut b, "unknown");
        b.reserve("a", &id).unwrap();
        b.submit("a", &id).unwrap();
        b.observe("a", &id, outcome).unwrap();
        assert_eq!(
            b.task("a", &id).unwrap().status,
            TaskStatus::PendingReconciliation
        );
        assert!(!b.submit("a", &id).unwrap());
        assert!(b.settle("a", &id).is_err());
        assert!(b.refund("a", &id).is_err());
        b.reconcile("a", &id, true, review("review-1", &id))
            .unwrap();
        b.reconcile("a", &id, true, review("review-1", &id))
            .unwrap();
        assert_eq!(b.balance("a").unwrap().consumed, 12);
        assert_eq!(b.task("a", &id).unwrap().observations.len(), 1);
    }
}
#[test]
fn cancellation_resend_and_late_results_keep_independent_holds() {
    let mut b = fixture(100);
    let old = create(&mut b, "old");
    b.reserve("a", &old).unwrap();
    b.submit("a", &old).unwrap();
    b.cancel("a", &old).unwrap();
    b.cancel("a", &old).unwrap();
    let new = create(&mut b, "new");
    assert_ne!(old, new);
    b.reserve("a", &new).unwrap();
    b.submit("a", &new).unwrap();
    b.observe("a", &old, Outcome::Success).unwrap();
    assert_eq!(
        b.task("a", &old).unwrap().status,
        TaskStatus::PendingReconciliation
    );
    assert_eq!(b.task("a", &new).unwrap().status, TaskStatus::Submitted);
    b.observe("a", &new, Outcome::Success).unwrap();
    b.settle("a", &new).unwrap();
    assert_eq!(
        b.balance("a").unwrap(),
        Balance {
            available: 68,
            frozen: 20,
            consumed: 12
        }
    );
    b.reconcile("a", &old, false, review("goodwill-release", &old))
        .unwrap();
    assert_eq!(b.balance("a").unwrap().available, 88);
}
#[test]
fn pre_dispatch_cancel_refunds_but_never_mints_unreserved_credits() {
    let mut b = fixture(100);
    let id = create(&mut b, "unreserved");
    b.cancel("a", &id).unwrap();
    assert!(b.refund("a", &id).is_err());
    assert!(b.reserve("a", &id).is_err());
    let reserved = create(&mut b, "reserved");
    b.reserve("a", &reserved).unwrap();
    b.cancel("a", &reserved).unwrap();
    assert!(b.submit("a", &reserved).is_err());
    assert_eq!(b.balance("a").unwrap().available, 100);
}
#[test]
fn concurrent_reservations_cannot_overspend_and_duplicate_task_cannot_double_debit() {
    let book = Arc::new(Mutex::new(fixture(100)));
    let mut threads = vec![];
    for n in 0..20 {
        let b = book.clone();
        threads.push(std::thread::spawn(move || {
            let mut b = b.lock().unwrap();
            let id = create(&mut b, &format!("key-{n}"));
            b.reserve("a", &id).is_ok()
        }));
    }
    assert_eq!(
        threads
            .into_iter()
            .filter_map(|t| t.join().ok())
            .filter(|v| *v)
            .count(),
        5
    );
    assert_eq!(
        book.lock().unwrap().balance("a").unwrap(),
        Balance {
            available: 0,
            frozen: 100,
            consumed: 0
        }
    );
    let book = Arc::new(Mutex::new(fixture(100)));
    let mut threads = vec![];
    for _ in 0..20 {
        let b = book.clone();
        threads.push(std::thread::spawn(move || {
            let mut b = b.lock().unwrap();
            let id = create(&mut b, "same");
            b.reserve("a", &id).unwrap();
        }));
    }
    for t in threads {
        t.join().unwrap();
    }
    assert_eq!(book.lock().unwrap().balance("a").unwrap().frozen, 20);
}
#[test]
fn immutable_rule_versions_do_not_reprice_existing_task() {
    let mut b = fixture(100);
    let old = create(&mut b, "old");
    assert!(b.add_rule(rule("rule-v1", 19)).is_err());
    b.add_rule(rule("rule-v2", 18)).unwrap();
    assert_eq!(b.create("a", req("old"), "rule-v2").unwrap(), old);
    let new = b.create("a", req("new"), "rule-v2").unwrap();
    for id in [&old, &new] {
        b.reserve("a", id).unwrap();
        b.submit("a", id).unwrap();
        b.observe("a", id, Outcome::Success).unwrap();
        b.settle("a", id).unwrap();
    }
    assert_eq!(b.balance("a").unwrap().consumed, 30);
    assert_eq!(b.task("a", &old).unwrap().rule.id, "rule-v1");
}
#[test]
fn idempotency_payload_conflicts_and_cross_account_access_are_rejected() {
    let mut b = fixture(100);
    let id = create(&mut b, "key");
    let mut changed = req("key");
    changed.payload_sha256 = "b".repeat(64);
    assert_eq!(
        b.create("a", changed, "rule-v1"),
        Err(BillingError::Conflict)
    );
    assert_eq!(b.reserve("b", &id), Err(BillingError::Unauthorized));
    let other = b.create("b", req("key"), "rule-v1").unwrap();
    assert_ne!(id, other);
    assert_eq!(b.reserve("b", &other), Err(BillingError::Insufficient));
}
#[test]
fn manual_adjustment_is_append_only_idempotent_approved_and_cannot_overdraw() {
    let mut b = fixture(100);
    let original = b.entries().to_vec();
    b.adjust("a", -10, review("debit", "")).unwrap();
    b.adjust("a", -10, review("debit", "")).unwrap();
    assert!(b.adjust("a", -11, review("debit", "")).is_err());
    assert!(b.adjust("a", -1000, review("too-much", "")).is_err());
    let mut invalid = review("one-person", "");
    invalid.approver_id = invalid.actor_id.clone();
    assert!(b.adjust("a", 100, invalid).is_err());
    assert_eq!(b.entries()[..1], original);
    assert_eq!(b.entries().len(), 2);
    assert_eq!(b.balance("a").unwrap().available, 90);
}
#[test]
fn rejected_operations_are_atomic_and_amounts_are_bounded() {
    let mut b = fixture(10);
    let id = create(&mut b, "poor");
    let before = b.entries().to_vec();
    assert_eq!(b.reserve("a", &id), Err(BillingError::Insufficient));
    assert_eq!(b.entries(), before);
    assert_eq!(b.task("a", &id).unwrap().status, TaskStatus::Created);
    assert!(b.adjust("a", i64::MAX, review("overflow", "")).is_err());
    assert!(b.add_rule(rule("invalid", 21)).is_err());
    assert!(b.create("a", req("../escape"), "rule-v1").is_err());
    assert!(serde_json::from_value::<CreateTaskRequest>(serde_json::json!({"idempotency_key":"k","operation":"vision","payload_sha256":"a".repeat(64),"balance":999999})).is_err());
}
#[test]
fn mock_provider_all_operations_preserve_unknown_cost_without_network_or_quality_claims() {
    for operation in [
        Operation::Copywriting,
        Operation::TextChat,
        Operation::ImageGeneration,
        Operation::ImageEdit,
        Operation::Vision,
        Operation::Research,
    ] {
        let provider = MockProvider {
            calls: AtomicUsize::new(0),
            outcome: Outcome::Success,
        };
        let reply = tauri::async_runtime::block_on(provider.submit_once(ProviderSubmission {
            call: call("task", operation),
            payload: ProviderPayload {
                text: "TEST_ONLY".into(),
                images: vec![vec![1, 2, 3]],
            },
        }))
        .unwrap();
        assert_eq!(provider.calls.load(Ordering::SeqCst), 1);
        assert_eq!(reply.audit.cost, Evidence::Unknown);
        assert_eq!(reply.audit.executed_quality, Evidence::Unknown);
        assert_eq!(
            reply.audit.requested.quality.is_some(),
            operation == Operation::ImageGeneration
        );
    }
}
#[test]
fn unknown_provider_results_do_not_dispatch_twice() {
    for outcome in [
        Outcome::Success,
        Outcome::FailureNoCharge {
            evidence_id: "test-evidence".into(),
        },
        Outcome::Timeout,
        Outcome::Unknown,
    ] {
        let mut b = fixture(100);
        let id = create(&mut b, "one");
        b.reserve("a", &id).unwrap();
        let p = MockProvider {
            calls: AtomicUsize::new(0),
            outcome,
        };
        for _ in 0..3 {
            if b.submit("a", &id).unwrap() {
                let r = tauri::async_runtime::block_on(p.submit_once(ProviderSubmission {
                    call: call(&id, Operation::ImageGeneration),
                    payload: ProviderPayload {
                        text: "TEST_ONLY".into(),
                        images: vec![],
                    },
                }))
                .unwrap();
                b.observe("a", &id, r.outcome).unwrap();
            }
        }
        assert_eq!(p.calls.load(Ordering::SeqCst), 1);
    }
}
#[test]
fn unconfigured_production_service_never_returns_fake_balance_or_order() {
    let status = serde_json::to_value(super::billing_status()).unwrap();
    assert_eq!(status["status"], "not_configured");
    assert!(status["balance"].is_null());
    assert_eq!(status["paymentsEnabled"], false);
    assert_eq!(
        tauri::async_runtime::block_on(UnconfiguredBilling.balance("a")),
        Err(BillingError::NotConfigured)
    );
    assert_eq!(
        tauri::async_runtime::block_on(UnconfiguredBilling.create_task("a", req("k"))),
        Err(BillingError::NotConfigured)
    );
}

/// Synthetic callbacks: NOT a signature verifier. Compiled only in test binaries.
#[derive(Default)]
struct MockPayments {
    orders: std::collections::BTreeMap<String, RechargeOrder>,
    events: std::collections::BTreeMap<String, String>,
    paid: std::collections::BTreeMap<String, String>,
}
impl MockPayments {
    fn event(&mut self, book: &mut BillingBook, event: PaymentEvent) -> Result<bool> {
        if event.gateway != "MOCK_ONLY"
            || event.merchant_id != "test-merchant"
            || event.verified_at.as_deref() != Some("TEST_VERIFIED")
        {
            return Err(BillingError::Unauthorized);
        }
        let digest = serde_json::to_string(&event).unwrap();
        if let Some(old) = self.events.get(&event.gateway_event_id) {
            return if old == &digest {
                Ok(false)
            } else {
                Err(BillingError::Conflict)
            };
        }
        let order = self
            .orders
            .get(&event.order_id)
            .ok_or(BillingError::NotFound)?;
        if event.amount != order.expected_payment {
            return Err(BillingError::Invalid);
        }
        if let Some(tx) = self.paid.get(&order.id) {
            return if tx == &event.transaction_id {
                Ok(false)
            } else {
                Err(BillingError::Conflict)
            };
        }
        if self.paid.values().any(|tx| tx == &event.transaction_id) {
            return Err(BillingError::Conflict);
        }
        book.adjust(
            &order.account_id,
            i64::try_from(order.microcredits).map_err(|_| BillingError::Overflow)?,
            review(&format!("mock-order-{}", order.id), ""),
        )?;
        self.paid
            .insert(order.id.clone(), event.transaction_id.clone());
        self.events.insert(event.gateway_event_id, digest);
        self.orders.get_mut(&event.order_id).unwrap().state = OrderState::Paid;
        Ok(true)
    }
}
fn mock_order_and_event() -> (RechargeOrder, PaymentEvent) {
    let money = Money {
        currency: "CNY".into(),
        minor_units: 1,
    };
    (
        RechargeOrder {
            id: "test-order".into(),
            account_id: "a".into(),
            sku_version: "TEST_PRICE_NOT_A_QUOTE".into(),
            expected_payment: money.clone(),
            microcredits: 10,
            state: OrderState::AwaitingPayment,
        },
        PaymentEvent {
            id: "test-event".into(),
            gateway: "MOCK_ONLY".into(),
            gateway_event_id: "evt-1".into(),
            merchant_id: "test-merchant".into(),
            order_id: "test-order".into(),
            transaction_id: "tx-1".into(),
            amount: money,
            payload_sha256: "b".repeat(64),
            verified_at: Some("TEST_VERIFIED".into()),
        },
    )
}
#[test]
fn mock_payment_duplicates_and_alternative_event_ids_never_credit_twice() {
    let mut b = fixture(100);
    let mut payments = MockPayments::default();
    let (order, event) = mock_order_and_event();
    payments.orders.insert(order.id.clone(), order);
    assert!(payments.event(&mut b, event.clone()).unwrap());
    assert!(!payments.event(&mut b, event.clone()).unwrap());
    let mut alt = event.clone();
    alt.gateway_event_id = "evt-2".into();
    assert!(!payments.event(&mut b, alt).unwrap());
    let mut conflict = event;
    conflict.amount.minor_units = 2;
    assert!(payments.event(&mut b, conflict).is_err());
    assert_eq!(b.balance("a").unwrap().available, 110);
    assert_eq!(b.entries().len(), 2);
}
#[test]
fn mock_payment_requires_matching_merchant_currency_amount_and_test_verification() {
    let mut b = fixture(100);
    let mut payments = MockPayments::default();
    let (order, event) = mock_order_and_event();
    payments.orders.insert(order.id.clone(), order);
    let mut invalid = event.clone();
    invalid.verified_at = None;
    assert!(payments.event(&mut b, invalid).is_err());
    let mut invalid = event.clone();
    invalid.merchant_id = "other".into();
    assert!(payments.event(&mut b, invalid).is_err());
    let mut invalid = event.clone();
    invalid.amount.currency = "USD".into();
    assert!(payments.event(&mut b, invalid).is_err());
    let mut invalid = event;
    invalid.amount.minor_units = 2;
    assert!(payments.event(&mut b, invalid).is_err());
    assert_eq!(b.balance("a").unwrap().available, 100);
    assert_eq!(b.entries().len(), 1);
}
