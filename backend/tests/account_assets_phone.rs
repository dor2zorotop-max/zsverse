use axum::{body::Body, extract::ConnectInfo, http::Request, Extension};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use hmac::{Hmac, Mac};
use http_body_util::BodyExt;
use serde_json::{json, Value};
use sha2::Sha256;
use std::{io::Cursor, sync::Arc};
use tower::ServiceExt;
use uuid::Uuid;
use xianyu_commercial_backend::{config::Config, db::Db, provider::MockProvider, router, AppState};

async fn http(
    app: &axum::Router, method: &str, path: &str, token: &str, data: Value,
) -> (u16, Value) {
    let response = app.clone().oneshot(
        Request::builder().method(method).uri(path)
            .header("authorization",format!("Bearer {token}"))
            .header("content-type","application/json")
            .body(Body::from(data.to_string())).unwrap(),
    ).await.unwrap();
    let status=response.status().as_u16();
    let parsed=serde_json::from_slice(&response.into_body().collect().await.unwrap().to_bytes())
        .unwrap_or(Value::Null);
    (status,parsed)
}

#[tokio::test]
#[ignore = "requires dedicated marked PostgreSQL"]
async fn avatar_and_phone_changes_stay_scoped_and_reject_replay() {
    assert_eq!(std::env::var("APP_ENV").as_deref(),Ok("test"));
    let url=std::env::var("TEST_DATABASE_URL").unwrap();
    let db=Db::connect(&url).await.unwrap();
    db.migrate().await.unwrap();
    let (sql,connection)=tokio_postgres::connect(&url,tokio_postgres::NoTls).await.unwrap();
    tokio::spawn(connection);
    let cfg=Config {
        environment:"test".into(),host:"127.0.0.1".into(),port:0,
        database_url:url,session_ttl_hours:1,mock_provider_enabled:true,
        mock_commerce_enabled:false,allow_test_auth:false,
    };
    let provider=Arc::new(MockProvider::from_config(&cfg).unwrap());
    let app=router(AppState{db:db.clone(),config:cfg.clone(),provider:provider.clone()});
    let password="isolated-test-only-password";
    let actor=db.register(&format!("actor-{}@example.test",Uuid::new_v4()),password).await.unwrap();
    let other=db.register(&format!("other-{}@example.test",Uuid::new_v4()),password).await.unwrap();
    let a=db.login(&actor.email,password,&cfg).await.unwrap().token;
    let b=db.login(&other.email,password,&cfg).await.unwrap().token;
    let mut png=Cursor::new(Vec::new());
    image::RgbaImage::from_pixel(48,48,image::Rgba([12,80,130,255]))
        .write_to(&mut png,image::ImageFormat::Png).unwrap();
    let data=json!({"png":STANDARD.encode(png.into_inner())});
    assert_eq!(http(&app,"PUT","/v1/account/avatar","",data.clone()).await.0,401);
    assert_eq!(http(&app,"PUT","/v1/account/avatar",&a,json!({"png":"Invalid"})).await.0,400);
    let (status,avatar)=http(&app,"PUT","/v1/account/avatar",&a,data).await;
    assert_eq!(status,200);
    assert!(avatar["png"].as_str().is_some_and(|value| !value.is_empty()));
    assert_eq!(http(&app,"GET","/v1/account/avatar",&a,Value::Null).await.1,avatar);
    assert_eq!(http(&app,"GET","/v1/account/avatar",&b,Value::Null).await.1,json!({"png":null}));
    assert_eq!(http(&app,"PUT","/v1/account/avatar",&a,json!({"png":null})).await.1,json!({"png":null}));

    // Only use fixture challenges in PostgreSQL. The isolated environment refuses SMS sends.
    let key=[7u8;32];
    std::env::set_var("ZSVERSE_SMS_ENABLED","true");
    std::env::set_var("ZSVERSE_SMS_CODE_KEY",STANDARD.encode(key));
    for name in ["SECRET_ID","SECRET_KEY","SDK_APP_ID","SIGN_NAME","TEMPLATE_ID"] {
        std::env::set_var(format!("ZSVERSE_SMS_TENCENT_{name}"),"isolated-fixture");
    }
    let digits=Uuid::new_v4().as_u128()%100_000_000;
    let phone=format!("+86159{digits:08}");
    assert_eq!(http(&app,"GET","/v1/auth/phone/status","",Value::Null).await.1,
        json!({"enabled":false,"code":"sms_disabled"}));
    let unavailable=http(&app,"POST","/v1/auth/phone/start","",json!({"phone":phone})).await;
    assert_eq!(unavailable.0,503);
    assert_eq!(unavailable.1["code"],"sms_disabled");

    // Login starts for unbound numbers return before sending, including with staging flags.
    let mut limit_config=cfg.clone();
    limit_config.environment="staging".into();
    let address=std::net::Ipv6Addr::from(Uuid::new_v4().as_u128());
    let limits=router(AppState{db:db.clone(),config:limit_config,provider})
        .layer(Extension(ConnectInfo(std::net::SocketAddr::new(address.into(),32000))));
    let challenge_path="/v1/auth/phone/start";
    let mut number_limited=false;
    for _ in 0..3 {
        let (status,_)=http(&limits,"POST",challenge_path,"",json!({"phone":phone})).await;
        assert!([400,429].contains(&status));
        number_limited|=status==429;
    }
    assert!(number_limited);
    let mut ip_limited=false;
    for prefix in 130..138 {
        let phone=format!("+86{prefix}{digits:08}");
        let (status,_)=http(&limits,"POST",challenge_path,"",json!({"phone":phone})).await;
        assert!([400,429].contains(&status));
        ip_limited|=status==429;
    }
    assert!(ip_limited);
    let code="746028";
    let fixture=|id:Uuid| {
        let mut mac=Hmac::<Sha256>::new_from_slice(&key).unwrap();
        mac.update(id.as_bytes());
        mac.update(code.as_bytes());
        mac.finalize().into_bytes().to_vec()
    };
    let bind=Uuid::new_v4();
    sql.execute(
        "INSERT INTO phone_verification_attempts(id,intent,user_id,phone,code_mac,expires_at,delivered)
         VALUES($1,'bind',$2,$3,$4,now()+interval '5 minutes',true)",
        &[&bind,&actor.id,&phone,&fixture(bind)],
    ).await.unwrap();
    let proof=json!({"challengeId":bind,"code":code,"currentPassword":password});
    assert_eq!(http(&app,"POST","/v1/account/phone/finish",&b,proof.clone()).await.0,401);
    assert_eq!(http(&app,"POST","/v1/account/phone/finish",&a,
        json!({"challengeId":bind,"code":code,"currentPassword":"incorrect-password"})).await.0,401);
    let (status,bound)=http(&app,"POST","/v1/account/phone/finish",&a,proof.clone()).await;
    assert_eq!(status,200);
    assert!(bound["phone"].as_str().unwrap().contains("****"));
    assert_eq!(http(&app,"POST","/v1/account/phone/finish",&a,proof).await.0,401);
    let login=Uuid::new_v4();
    sql.execute(
        "INSERT INTO phone_verification_attempts(id,intent,user_id,phone,code_mac,expires_at,delivered)
         VALUES($1,'login',$2,$3,$4,now()+interval '5 minutes',true)",
        &[&login,&actor.id,&phone,&fixture(login)],
    ).await.unwrap();
    let proof=json!({"challengeId":login,"code":code,"rememberMe":true});
    let (status,response)=http(&app,"POST","/v1/auth/phone/finish","",proof.clone()).await;
    assert_eq!(status,200);
    assert_eq!(response["user"]["id"],actor.id.to_string());
    assert_eq!(response["remembered"],true);
    assert_eq!(http(&app,"POST","/v1/auth/phone/finish","",proof).await.0,401);

    let reset=Uuid::new_v4();
    sql.execute(
        "INSERT INTO phone_verification_attempts(id,intent,user_id,phone,code_mac,expires_at,delivered)
         VALUES($1,'reset',$2,$3,$4,now()+interval '5 minutes',true)",
        &[&reset,&actor.id,&phone,&fixture(reset)],
    ).await.unwrap();
    let replacement="isolated-reset-password";
    let proof=json!({"challengeId":reset,"code":code,"password":replacement});
    assert_eq!(http(&app,"POST","/v1/auth/phone/reset/finish","",proof.clone()).await.0,200);
    assert_eq!(http(&app,"GET","/v1/me",&a,Value::Null).await.0,401);
    let new_session=db.login(&actor.email,replacement,&cfg).await.unwrap();
    assert_eq!(new_session.user.id,actor.id);
    assert_eq!(http(&app,"POST","/v1/auth/phone/reset/finish","",proof).await.0,401);

    let registration=Uuid::new_v4();
    let registration_phone=format!("+86158{digits:08}");
    sql.execute(
        "INSERT INTO phone_verification_attempts(id,intent,phone,code_mac,expires_at,delivered)
         VALUES($1,'register',$2,$3,now()+interval '5 minutes',true)",
        &[&registration,&registration_phone,&fixture(registration)],
    ).await.unwrap();
    let email=format!("phone-register-{}@example.test",Uuid::new_v4());
    let proof=json!({"challengeId":registration,"code":code,"email":email,"password":password});
    let (status,registered)=http(&app,"POST","/v1/auth/phone/register/finish","",proof.clone()).await;
    assert_eq!(status,200);
    let registered_id=Uuid::parse_str(registered["user"]["id"].as_str().unwrap()).unwrap();
    assert_eq!(db.login(&email,password,&cfg).await.unwrap().user.id,registered_id);
    assert_eq!(http(&app,"POST","/v1/auth/phone/register/finish","",proof).await.0,401);

    let duplicate=Uuid::new_v4();
    sql.execute(
        "INSERT INTO phone_verification_attempts(id,intent,user_id,phone,code_mac,expires_at,delivered)
         VALUES($1,'bind',$2,$3,$4,now()+interval '5 minutes',true)",
        &[&duplicate,&other.id,&phone,&fixture(duplicate)],
    ).await.unwrap();
    let proof=json!({"challengeId":duplicate,"code":code,"currentPassword":password});
    assert_eq!(http(&app,"POST","/v1/account/phone/finish",&b,proof).await.0,409);

    let expired=Uuid::new_v4();
    let limited=Uuid::new_v4();
    for (id,offset) in [(expired,-1i32),(limited,300)] {
        sql.execute(
            "INSERT INTO phone_verification_attempts(id,intent,user_id,phone,code_mac,expires_at,delivered)
             VALUES($1,'login',$2,$3,$4,now()+make_interval(secs => $5::int),true)",
            &[&id,&actor.id,&phone,&fixture(id),&offset],
        ).await.unwrap();
    }
    assert_eq!(http(&app,"POST","/v1/auth/phone/finish","",json!({"challengeId":expired,"code":code})).await.0,401);
    for _ in 0..5 {
        assert_eq!(http(&app,"POST","/v1/auth/phone/finish","",json!({"challengeId":limited,"code":"000000"})).await.0,401);
    }
    assert_eq!(http(&app,"POST","/v1/auth/phone/finish","",json!({"challengeId":limited,"code":code})).await.0,401);
    let attempts:i16=sql.query_one("SELECT attempts FROM phone_verification_attempts WHERE id=$1",&[&limited]).await.unwrap().get(0);
    assert_eq!(attempts,5);

    let token=&new_session.token;
    assert_eq!(http(&app,"POST","/v1/account/phone/unbind",token,json!({"currentPassword":password})).await.0,401);
    assert_eq!(http(&app,"POST","/v1/account/phone/unbind",token,json!({"currentPassword":replacement})).await.1,json!({"phone":null}));
    assert_eq!(http(&app,"GET","/v1/account/phone",token,Value::Null).await.1,json!({"phone":null}));
    assert_eq!(http(&app,"GET","/v1/me",token,Value::Null).await.1["id"],actor.id.to_string());
}
