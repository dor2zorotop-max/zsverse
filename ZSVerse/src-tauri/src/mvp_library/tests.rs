use super::*;

#[test]
#[ignore = "explicit v1.3 validation of a Backup API copy of the existing isolated acceptance DB only"]
fn v13_existing_acceptance_backup_migration_preserves_all_user_data() {
    use rusqlite::OpenFlags;
    let root = std::path::PathBuf::from(r"D:\咸鱼AI运营助手数据\temp\v1.1-acceptance");
    let original = root.join("database/xianyu-ai.db");
    assert!(original.is_file());
    let source = Connection::open_with_flags(&original, OpenFlags::SQLITE_OPEN_READ_ONLY).unwrap();
    fn snapshot(db: &Connection, table: &str) -> Vec<Vec<rusqlite::types::Value>> {
        let mut s = db
            .prepare(&format!("SELECT * FROM {table} ORDER BY rowid"))
            .unwrap();
        let columns = s.column_count();
        s.query_map([], |row| (0..columns).map(|i| row.get(i)).collect())
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap()
    }
    let tables = [
        "mvp_drafts",
        "mvp_discovery_selections",
        "mvp_discovery_runs",
        "provider_channels",
        "app_settings",
    ];
    let before = tables
        .iter()
        .map(|t| snapshot(&source, t))
        .collect::<Vec<_>>();
    let version = crate::database::schema_version(&source).unwrap();
    let backup_dir = root.join("backups");
    fs::create_dir_all(&backup_dir).unwrap();
    let backup = backup_dir.join(format!("pre-v13-{}.db", Uuid::new_v4()));
    source.backup("main", &backup, None).unwrap();
    let test_dir = root.join("tests");
    fs::create_dir_all(&test_dir).unwrap();
    let copy = test_dir.join(format!("v13-migration-{}.db", Uuid::new_v4()));
    fs::copy(&backup, &copy).unwrap();
    let migrated = crate::database::open_database(&copy).unwrap();
    for (i, table) in tables.iter().enumerate() {
        assert!(
            snapshot(&migrated, table) == before[i],
            "migration changed {table}"
        );
        assert!(
            snapshot(&source, table) == before[i],
            "source changed {table}"
        );
    }
    assert_eq!(crate::database::schema_version(&source).unwrap(), version);
    assert_eq!(crate::database::schema_version(&migrated).unwrap(), 26);
    assert_eq!(
        migrated
            .query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0))
            .unwrap(),
        "ok"
    );
    assert!(!migrated
        .prepare("PRAGMA foreign_key_check")
        .unwrap()
        .exists([])
        .unwrap());
    println!("isolated source schema={version}; migrated copy schema=26; drafts={}; saved topics={}; integrity=ok; foreign_key_check=[]; backup={}",before[0].len(),before[1].len(),backup.display());
}
pub(super) fn template() -> Template {
    Template {
        updated_at: None,
        id: String::new(),
        name: "需求准备模板".into(),
        platform: "xiaohongshu".into(),
        category: "开发".into(),
        title: "需求说明".into(),
        body: "先列出参与角色和需要交付的功能清单".into(),
        tags: "#APP定制".into(),
        image_suggestion: "清单插图".into(),
    }
}
#[test]
fn templates_and_managed_images_survive_restart_and_deletions_preserve_drafts_and_sources() {
    let root = crate::database::test_data_root().join(format!("v13-library-{}", Uuid::new_v4()));
    let paths = AppPaths::new(&root);
    paths.create_all().unwrap();
    let db = crate::database::open_database(&paths.database()).unwrap();
    let mut t = save(&db, template()).unwrap();
    t.body = "用户修改后的模板正文".into();
    save(&db, t.clone()).unwrap();
    let first = to_draft(&db, &t.id).unwrap();
    let second = to_draft(&db, &t.id).unwrap();
    assert_ne!(first.id, second.id);
    assert_eq!(first.body, t.body);
    assert_eq!(first.tags, t.tags);
    let source = root.join("imports/user-original.png");
    image::RgbImage::new(2, 2).save(&source).unwrap();
    let imported = import(&db, &paths, source.to_str().unwrap()).unwrap();
    let id = imported[0].id.clone();
    assert_eq!(
        import(&db, &paths, source.to_str().unwrap()).unwrap().len(),
        1
    );
    let managed = managed_path(&db, &paths, &id).unwrap();
    fs::write(&managed, b"damaged").unwrap();
    import(&db, &paths, source.to_str().unwrap()).unwrap();
    assert!(preview(&db, &paths, &id, true).is_ok());
    fs::remove_file(&managed).unwrap();
    let repaired = import(&db, &paths, source.to_str().unwrap()).unwrap();
    assert_eq!(repaired.len(), 1);
    assert_eq!(repaired[0].id, id);
    assert!(!repaired[0].missing);
    link(&db, &id, &first.id, true).unwrap();
    link(&db, &id, &second.id, true).unwrap();
    assert!(preview(&db, &paths, &id, true)
        .unwrap()
        .starts_with("data:image/png;base64,"));
    drop(db);
    let db = crate::database::open_database(&paths.database()).unwrap();
    assert_eq!(templates(&db).unwrap()[0].body, t.body);
    assert_eq!(images(&db).unwrap()[0].draft_ids.len(), 2);
    assert!(preview(&db, &paths, &id, false).is_ok());
    link(&db, &id, &first.id, false).unwrap();
    assert!(source.is_file());
    assert!(managed_path(&db, &paths, &id).unwrap().is_file());
    assert!(remove_image(&db, &paths, &id, false).is_err());
    crate::templates::delete(&db, &t.id).unwrap();
    assert_eq!(mvp::list(&db).unwrap().len(), 2);
    remove_image(&db, &paths, &id, true).unwrap();
    assert!(source.is_file());
    assert!(images(&db).unwrap().is_empty());
    assert_eq!(mvp::list(&db).unwrap().len(), 2);
    mvp::delete(&db, &first.id).unwrap();
    assert_eq!(mvp::list(&db).unwrap()[0].id, second.id);
    assert!(!db
        .prepare("PRAGMA foreign_key_check")
        .unwrap()
        .exists([])
        .unwrap());
    assert_eq!(
        db.query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0))
            .unwrap(),
        "ok"
    );
    drop(db);
    fs::remove_dir_all(root).unwrap();
}
#[test]
fn damaged_missing_oversized_and_duplicate_images_are_handled_without_removing_user_files() {
    let root = crate::database::test_data_root().join(format!("v13-images-{}", Uuid::new_v4()));
    let paths = AppPaths::new(&root);
    paths.create_all().unwrap();
    let db = crate::database::open_database(&paths.database()).unwrap();
    for ext in ["png", "jpg", "webp"] {
        let src = root.join(format!("imports/example.{ext}"));
        image::RgbImage::new(3, 3).save(&src).unwrap();
        let all = import(&db, &paths, src.to_str().unwrap()).unwrap();
        assert!(!all.is_empty());
    }
    let invalid = root.join("imports/invalid.png");
    fs::write(&invalid, b"not a valid image").unwrap();
    assert!(import(&db, &paths, invalid.to_str().unwrap()).is_err());
    let too_large = root.join("imports/large.png");
    fs::File::create(&too_large)
        .unwrap()
        .set_len(10 * 1024 * 1024 + 1)
        .unwrap();
    assert_eq!(
        validate_image(&too_large).unwrap_err().code,
        "IMAGE_SIZE_LIMIT"
    );
    let id = images(&db).unwrap()[0].id.clone();
    let managed = managed_path(&db, &paths, &id).unwrap();
    fs::write(&managed, b"damaged").unwrap();
    assert!(preview(&db, &paths, &id, true).is_err());
    fs::remove_file(&managed).unwrap();
    assert!(
        images(&db)
            .unwrap()
            .iter()
            .find(|i| i.id == id)
            .unwrap()
            .missing
    );
    remove_image(&db, &paths, &id, true).unwrap();
    assert!(invalid.exists());
    drop(db);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn template_timestamp_comes_from_storage_and_survives_reopen() {
    let root = crate::database::test_data_root().join(format!("v14-template-{}", Uuid::new_v4()));
    fs::create_dir_all(&root).unwrap();
    let path = root.join("template.db");
    let db = crate::database::open_database(&path).unwrap();
    let mut input = template();
    input.updated_at = Some("fabricated-client-date".into());
    let saved = super::save(&db, input).unwrap();
    assert!(saved.updated_at.as_deref().unwrap().ends_with('Z'));
    drop(db);
    let reopened = crate::database::open_database(&path).unwrap();
    assert_eq!(
        super::templates(&reopened).unwrap()[0].updated_at,
        saved.updated_at
    );
}
