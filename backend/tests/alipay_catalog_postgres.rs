use serde_json::{json, Value};
use uuid::Uuid;
use xianyu_commercial_backend::{
    alipay_catalog::AlipayCatalogApproval, db::Db, error::BackendError,
};

fn offer(sku: &str, provider_sku: &str, kind: &str, amount: i64, days: i32) -> Value {
    let (billing_mode, quota_unit, quota_amount, period) = match kind {
        "monthly_membership" => ("ONE_TIME_DURATION", None, None, Some("MONTH")),
        "annual_membership" => ("ONE_TIME_DURATION", None, None, Some("YEAR")),
        _ => ("QUANTITY", Some("POINT"), Some(120), None),
    };
    json!({"skuVersion":sku,"kind":kind,"amountMinor":amount,"currency":"CNY","credits":100,"bonusCredits":20,"validityDays":days,
        "alipay":{"outProductId":"fixture-product","skuId":provider_sku,"capabilityStatus":"ENABLED","price": format!("{}.{:02}", amount/100, amount%100),
        "billingMode":billing_mode,"quotaUnit":quota_unit,"quotaAmount":quota_amount,"durationPeriod":period}})
}

fn parse(offers: &[Value]) -> AlipayCatalogApproval {
    serde_json::from_value(json!({"merchantId":"fixture-merchant","appId":"fixture-app","approvalReference":"fixture-review","offers":offers})).unwrap()
}

#[tokio::test]
#[ignore = "requires marked local PostgreSQL test database"]
async fn launch_catalog_is_exact_and_sandbox_cannot_order_it() {
    assert_eq!(std::env::var("APP_ENV").as_deref(), Ok("test"));
    let url = std::env::var("TEST_DATABASE_URL").expect("isolated test configuration");
    let db = Db::connect(&url).await.unwrap();
    db.migrate().await.unwrap();
    db.migrate().await.unwrap();
    let catalog = db.launch_catalog().await.unwrap();
    assert_eq!(catalog["version"], "zhishuverse-credits-v1");
    let products = catalog["products"].as_array().unwrap();
    assert_eq!(products.len(), 5);
    let tag = Uuid::new_v4().simple().to_string();
    let user = db.register(&format!("launch-catalog-{tag}@example.test"), "isolated-catalog-check").await.unwrap();
    let values = [("ZV-C100",990,100),("ZV-C500",4500,500),("ZV-C1000",8500,1000),
        ("ZV-C3000",23900,3000),("ZV-C10000",69900,10000)];
    let offers: Vec<_> = products.iter().zip(values).map(|(p,(sku,minor,credits))| {
        assert_eq!(p["sku"],sku);
        assert_eq!(p["skuVersion"],format!("{sku}-v1"));
        assert_eq!(p["kind"],"credit_pack");
        assert_eq!(p["amountMinor"],minor);
        assert_eq!(p["currency"],"CNY");
        assert_eq!(p["credits"],credits);
        assert_eq!(p["bonusCredits"],0);
        assert!(p["validityDays"].is_null());
        json!({"skuVersion":p["skuVersion"],"kind":"credit_pack","amountMinor":minor,"currency":"CNY",
           "credits":credits,"bonusCredits":0,"validityDays":null,
           "alipay":{"outProductId":"fixture-launch","skuId":sku,"capabilityStatus":"ENABLED",
              "price":format!("{}.{:02}",minor/100,minor%100),"billingMode":"QUANTITY","quotaUnit":"POINT","quotaAmount":credits}})
    }).collect();
    let mut bad = offers.clone();
    bad[4]["alipay"]["price"] = json!("699.01");
    assert!(db.review_alipay_catalog(&parse(&bad),true).await.is_err());
    assert_eq!(db.review_alipay_catalog(&parse(&offers),false).await.unwrap(),5);
    assert_eq!(db.review_alipay_catalog(&parse(&offers),true).await.unwrap(),5);
    assert_eq!(db.review_alipay_catalog(&parse(&offers),true).await.unwrap(),5);
    for product in products {
        assert!(matches!(
            db.create_order(user.id, product["skuVersion"].as_str().unwrap(), &tag).await,
            Err(BackendError::NotFound)
        ));
    }
    assert!(db.orders(user.id,0).await.unwrap().is_empty());
    assert_eq!(db.balance(user.id).await.unwrap().available,0);
}

#[tokio::test]
#[ignore = "requires marked local PostgreSQL test database"]
async fn operator_catalog_mapping_is_atomic_exact_and_idempotent() {
    assert_eq!(std::env::var("APP_ENV").as_deref(), Ok("test"));
    let url = std::env::var("TEST_DATABASE_URL").expect("isolated test configuration");
    let db = Db::connect(&url).await.unwrap();
    db.migrate().await.unwrap();
    let (conn, task) = tokio_postgres::connect(&url, tokio_postgres::NoTls)
        .await
        .unwrap();
    tokio::spawn(task);
    let tag = Uuid::new_v4().simple().to_string();
    let pack = format!("fixture-pack-{tag}");
    let month = format!("fixture-month-{tag}");
    let year = format!("fixture-year-{tag}");
    let provider_id = &tag[..22];
    let offers = [
        offer(&pack, provider_id, "credit_pack", 1234, 90),
        offer(
            &month,
            &format!("m{provider_id}"),
            "monthly_membership",
            2345,
            30,
        ),
        offer(
            &year,
            &format!("y{provider_id}"),
            "annual_membership",
            3456,
            365,
        ),
    ];
    for (sku, kind, amount, days, metadata) in [
        (&pack, "credit_pack", 1234_i64, 90_i32, json!({})),
        (
            &month,
            "subscription",
            2345,
            30,
            json!({"membershipCycle":"MONTH"}),
        ),
        (
            &year,
            "subscription",
            3456,
            365,
            json!({"membershipCycle":"YEAR"}),
        ),
    ] {
        conn.execute("INSERT INTO billing_products(id,kind,sku_version,name,amount_minor,currency,credits,bonus_credits,validity_days,active,metadata_json) VALUES($1,$2,$3,'isolated SKU mapping fixture',$4,'CNY',100,20,$5,false,$6)", &[&Uuid::new_v4(),&kind,&sku,&amount,&days,&metadata]).await.unwrap();
    }
    let ids = vec![pack.clone(), month.clone(), year.clone()];
    let mapping_count = || async {
        conn.query_one(
            "SELECT count(*) FROM alipay_sku_mappings WHERE sku_version=ANY($1)",
            &[&ids],
        )
        .await
        .unwrap()
        .get::<_, i64>(0)
    };
    let mut wrong = offers.clone();
    wrong[2]["amountMinor"] = json!(4567);
    wrong[2]["alipay"]["price"] = json!("45.67");
    assert!(matches!(
        db.review_alipay_catalog(&parse(&wrong), true).await,
        Err(BackendError::Conflict(_))
    ));
    assert_eq!(mapping_count().await, 0);
    assert_eq!(
        db.review_alipay_catalog(&parse(&offers), false)
            .await
            .unwrap(),
        3
    );
    assert_eq!(mapping_count().await, 0);
    assert_eq!(
        db.review_alipay_catalog(&parse(&offers), true)
            .await
            .unwrap(),
        3
    );
    assert_eq!(
        db.review_alipay_catalog(&parse(&offers), true)
            .await
            .unwrap(),
        3
    );
    assert_eq!(mapping_count().await, 3);
    let mut wrong = offers.clone();
    wrong[0]["alipay"]["quotaAmount"] = json!(121);
    assert!(matches!(
        db.review_alipay_catalog(&parse(&wrong), true).await,
        Err(BackendError::Invalid(_))
    ));
    let mut wrong = offers.clone();
    wrong[1]["alipay"]["durationPeriod"] = json!("YEAR");
    assert!(matches!(
        db.review_alipay_catalog(&parse(&wrong), true).await,
        Err(BackendError::Invalid(_))
    ));
    let mut wrong = offers.clone();
    wrong[0]["alipay"]["capabilityStatus"] = json!("DISABLED");
    assert!(matches!(
        db.review_alipay_catalog(&parse(&wrong), true).await,
        Err(BackendError::Invalid(_))
    ));
    let mut wrong = offers.clone();
    wrong[0]["alipay"]["price"] = json!("12.35");
    assert!(matches!(
        db.review_alipay_catalog(&parse(&wrong), true).await,
        Err(BackendError::Invalid(_))
    ));
    let mut wrong = offers.clone();
    wrong[0]["alipay"]["skuId"] = json!(format!("x{provider_id}"));
    assert!(matches!(
        db.review_alipay_catalog(&parse(&wrong), true).await,
        Err(BackendError::Conflict(_))
    ));
    let mut wrong = offers.clone();
    wrong[1]["alipay"]["skuId"] = json!(provider_id);
    assert!(matches!(
        db.review_alipay_catalog(&parse(&wrong[1..]), true).await,
        Err(BackendError::Conflict(_))
    ));
    assert_eq!(mapping_count().await, 3);
    assert_eq!(
        conn.query_one(
            "SELECT count(*) FROM billing_products WHERE active AND sku_version=ANY($1)",
            &[&ids]
        )
        .await
        .unwrap()
        .get::<_, i64>(0),
        0
    );
    assert_eq!(
        conn.query_one(
            "SELECT count(*) FROM recharge_orders WHERE sku_version=ANY($1)",
            &[&ids]
        )
        .await
        .unwrap()
        .get::<_, i64>(0),
        0
    );
}
