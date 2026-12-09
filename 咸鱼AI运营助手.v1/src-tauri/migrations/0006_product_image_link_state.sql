ALTER TABLE product_image_items ADD COLUMN is_linked INTEGER NOT NULL DEFAULT 1
  CHECK (is_linked IN (0, 1));

CREATE INDEX idx_product_image_items_linked_order
  ON product_image_items(product_id, is_linked, is_selected DESC, sort_order);
