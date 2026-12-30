use crate::{
    error::AppError,
    models::{Asset, DashboardSummary, ModelSettings, ModelSettingsInput, Product, ProductInput},
};
use rusqlite::{params, Connection};
use uuid::Uuid;

pub struct ProductRepository<'a> {
    connection: &'a Connection,
}

impl<'a> ProductRepository<'a> {
    pub fn new(connection: &'a Connection) -> Self {
        Self { connection }
    }

    pub fn list(&self) -> Result<Vec<Product>, AppError> {
        let mut statement = self.connection.prepare(
            r#"SELECT id, sku, category, title, description, price, status, service_type,
                      publish_status, published_at, published_url, created_at, updated_at
               FROM products
               ORDER BY updated_at DESC"#,
        )?;
        let products = statement
            .query_map([], map_product)?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(products)
    }

    pub fn get(&self, id: &str) -> Result<Product, AppError> {
        self.connection
            .query_row(
                r#"SELECT id, sku, category, title, description, price, status, service_type,
                          publish_status, published_at, published_url, created_at, updated_at
                   FROM products
                   WHERE id = ?1"#,
                [id],
                map_product,
            )
            .map_err(|error| match error {
                rusqlite::Error::QueryReturnedNoRows => {
                    AppError::new("NOT_FOUND", "errors.productNotFound", None)
                }
                other => other.into(),
            })
    }

    pub fn save(&self, input: ProductInput) -> Result<Product, AppError> {
        input.validate()?;
        let id = input.id.unwrap_or_else(|| Uuid::new_v4().to_string());
        self.connection
            .execute(
                r#"INSERT INTO products
                     (id, sku, category, title, description, price, status, service_type,
                      created_at, updated_at)
                   VALUES
                     (?1, ?2, ?3, ?4, ?5, ?6, ?7, (
                       SELECT service_type FROM products WHERE id = ?1
                     ),
                      strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
                      strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
                   ON CONFLICT(id) DO UPDATE SET
                     sku = excluded.sku,
                     category = excluded.category,
                     title = excluded.title,
                     description = excluded.description,
                     price = excluded.price,
                     status = excluded.status,
                     service_type = COALESCE(excluded.service_type, products.service_type),
                     updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')"#,
                params![
                    id,
                    input.sku.trim(),
                    input.category.trim(),
                    input.title.trim(),
                    input.description.trim(),
                    input.price,
                    input.status
                ],
            )
            .map_err(map_constraint_error)?;
        self.get(&id)
    }
}

fn map_product(row: &rusqlite::Row<'_>) -> rusqlite::Result<Product> {
    Ok(Product {
        id: row.get(0)?,
        sku: row.get(1)?,
        category: row.get(2)?,
        title: row.get(3)?,
        description: row.get(4)?,
        price: row.get(5)?,
        status: row.get(6)?,
        service_type: row.get(7)?,
        publish_status: row.get(8)?,
        published_at: row.get(9)?,
        published_url: row.get(10)?,
        created_at: row.get(11)?,
        updated_at: row.get(12)?,
    })
}

fn map_constraint_error(error: rusqlite::Error) -> AppError {
    if let rusqlite::Error::SqliteFailure(_, Some(message)) = &error {
        if message.contains("products.sku") {
            return AppError::new("SKU_CONFLICT", "errors.skuAlreadyExists", None);
        }
    }
    error.into()
}

pub struct SettingsRepository<'a> {
    connection: &'a Connection,
}

impl<'a> SettingsRepository<'a> {
    pub fn new(connection: &'a Connection) -> Self {
        Self { connection }
    }

    pub fn get(&self, key: &str) -> Result<Option<String>, AppError> {
        match self.connection.query_row(
            "SELECT value FROM app_settings WHERE key = ?1",
            [key],
            |row| row.get(0),
        ) {
            Ok(value) => Ok(Some(value)),
            Err(rusqlite::Error::QueryReturnedNoRows) => Ok(None),
            Err(error) => Err(error.into()),
        }
    }

    pub fn set(&self, key: &str, value: &str) -> Result<(), AppError> {
        self.connection.execute(
            r#"INSERT INTO app_settings (key, value, created_at, updated_at)
               VALUES
                 (?1, ?2,
                  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
                  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
               ON CONFLICT(key) DO UPDATE SET
                 value = excluded.value,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')"#,
            (key, value),
        )?;
        Ok(())
    }

    pub fn default_research_channel_id(&self) -> Result<Option<String>, AppError> {
        self.get("default_research_channel_id")
    }

    pub fn set_default_research_channel_id(&self, id: Option<&str>) -> Result<(), AppError> {
        match id {
            Some(id) if !id.trim().is_empty() => self.set("default_research_channel_id", id.trim()),
            _ => self
                .connection
                .execute(
                    "DELETE FROM app_settings WHERE key = 'default_research_channel_id'",
                    [],
                )
                .map(|_| ())
                .map_err(Into::into),
        }
    }

    pub fn template_storage_path(&self) -> Result<Option<String>, AppError> {
        self.get("template_storage_path")
    }

    pub fn set_template_storage_path(&self, path: &str) -> Result<(), AppError> {
        self.set("template_storage_path", path.trim())
    }

    pub fn models(&self) -> Result<ModelSettings, AppError> {
        Ok(ModelSettings {
            operations_model: self
                .get("operations_model")?
                .unwrap_or_else(|| "gpt-5.6-terra".to_owned()),
            advanced_model: self
                .get("advanced_model")?
                .unwrap_or_else(|| "gpt-5.6-sol".to_owned()),
            image_model: self
                .get("image_model")?
                .unwrap_or_else(|| "gpt-image-2".to_owned()),
        })
    }

    pub fn set_models(&self, input: &ModelSettingsInput) -> Result<ModelSettings, AppError> {
        for value in [
            &input.operations_model,
            &input.advanced_model,
            &input.image_model,
        ] {
            if value.trim().is_empty() || value.len() > 128 {
                return Err(AppError::invalid_input(
                    "Model IDs must be 1-128 characters",
                ));
            }
        }
        self.set("operations_model", input.operations_model.trim())?;
        self.set("advanced_model", input.advanced_model.trim())?;
        self.set("image_model", input.image_model.trim())?;
        self.models()
    }
}

pub fn list_assets(connection: &Connection) -> Result<Vec<Asset>, AppError> {
    let mut statement = connection.prepare(
        r#"SELECT asset.id, asset.product_id, product.sku, product.title,
                  asset.local_path, asset.original_name, asset.asset_type,
                  asset.mime_type, asset.origin, asset.size_bytes, asset.created_at,
                  json_extract(asset.metadata_json, '$.provider'),
                  json_extract(asset.metadata_json, '$.model'),
                  json_extract(asset.metadata_json, '$.productImageRole'),
                  json_extract(asset.metadata_json, '$.actualSize'),
                  COALESCE(json_extract(asset.metadata_json, '$.finalSize'),
                           json_extract(asset.metadata_json, '$.outputSize')),
                  json_extract(asset.metadata_json, '$.rawPath'),
                  COALESCE(json_extract(asset.metadata_json, '$.finalPath'), asset.local_path),
                  COALESCE(json_extract(asset.metadata_json, '$.postprocessed'), 0)
           FROM assets asset
           LEFT JOIN products product ON product.id = asset.product_id
           ORDER BY asset.created_at DESC"#,
    )?;
    let assets = statement
        .query_map([], |row| {
            Ok(Asset {
                id: row.get(0)?,
                product_id: row.get(1)?,
                product_sku: row.get(2)?,
                product_title: row.get(3)?,
                local_path: row.get(4)?,
                original_name: row.get(5)?,
                asset_type: row.get(6)?,
                mime_type: row.get(7)?,
                origin: row.get(8)?,
                size_bytes: row.get(9)?,
                created_at: row.get(10)?,
                provider: row.get(11)?,
                model: row.get(12)?,
                product_image_role: row.get(13)?,
                actual_size: row.get(14)?,
                final_size: row.get(15)?,
                raw_path: row.get(16)?,
                final_path: row.get(17)?,
                post_processed: row.get::<_, i64>(18)? == 1,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(assets)
}

pub fn dashboard_summary(connection: &Connection) -> Result<DashboardSummary, AppError> {
    let pending = connection.query_row(
        "SELECT COUNT(*) FROM publish_jobs WHERE workflow_status NOT IN ('published_confirmed', 'cancelled')",
        [],
        |row| row.get(0),
    )?;
    let published = connection.query_row(
        "SELECT COUNT(*) FROM publish_history WHERE date(published_at) = date('now')",
        [],
        |row| row.get(0),
    )?;
    let ai_assets = connection.query_row(
        "SELECT COUNT(*) FROM ai_generations WHERE date(created_at) = date('now') AND status = 'completed'",
        [],
        |row| row.get(0),
    )?;
    Ok(DashboardSummary {
        planned: pending + published,
        plan_target: 10,
        pending,
        published,
        ai_assets,
    })
}
